/**
 * v0.24 微信真机长按重摆回归
 *
 * 覆盖：
 *  1. 微信小游戏环境下走 wx.onTouch* 全局 API 绑定（真机可靠路径）
 *  2. touchstart 无条件阻止默认行为（防止系统长按菜单 → touchcancel 打断定时器）
 *  3. 两套绑定源二选一，浏览器 canvas DOM 事件不受影响
 *  4. 长按时被 touchcancel 打断后不再误拿起（真机系统手势冲突场景）
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createMockCtx() {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

function makeHarness({ wxTouch = false, canvasDom = true } = {}) {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();

  const canvasListeners = {};
  const canvas = {
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  // 真机/开发者工具 wx.createCanvas() 无 DOM 事件方法；浏览器预览才有
  if (canvasDom) {
    canvas.addEventListener = (type, cb) => { (canvasListeners[type] ||= []).push(cb); };
  }

  const wxListeners = {};
  let hadWx = false, savedWx;
  if (wxTouch) {
    hadWx = typeof globalThis.wx !== 'undefined';
    savedWx = globalThis.wx;
    globalThis.wx = {
      onTouchStart(cb) { (wxListeners.touchstart ||= []).push(cb); },
      onTouchMove(cb) { (wxListeners.touchmove ||= []).push(cb); },
      onTouchEnd(cb) { (wxListeners.touchend ||= []).push(cb); },
      onTouchCancel(cb) { (wxListeners.touchcancel ||= []).push(cb); },
    };
  }

  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }

  // 恢复 wx 全局对象，避免污染其它测试
  if (wxTouch) {
    if (hadWx) globalThis.wx = savedWx;
    else delete globalThis.wx;
  }

  let preventedCount = 0;
  const evt = (type, x, y) => ({
    clientX: x, clientY: y, button: 0, cancelable: true,
    preventDefault() { preventedCount++; },
    touches: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }],
    changedTouches: [{ clientX: x, clientY: y }],
  });
  const fireFrom = (source, type, x, y) => {
    for (const cb of (source[type] || [])) cb(evt(type, x, y));
  };
  const fire = (type, x, y) => fireFrom(wxTouch ? wxListeners : canvasListeners, type, x, y);
  return {
    state, renderer, ui, input, redraw, fire, fireFrom, evt,
    canvasListeners, wxListeners,
    get preventedCount() { return preventedCount; },
    cleanup() { if (wxTouch && !hadWx) delete globalThis.wx; },
  };
}

test('wx 环境：全局 API 与 canvas DOM 双绑定，同源手势只处理一次', () => {
  const h = makeHarness({ wxTouch: true });
  assert.ok(h.wxListeners.touchstart?.length, 'wx.onTouchStart 已注册');
  assert.ok(h.wxListeners.touchmove?.length, 'wx.onTouchMove 已注册');
  assert.ok(h.wxListeners.touchend?.length, 'wx.onTouchEnd 已注册');
  assert.ok(h.wxListeners.touchcancel?.length, 'wx.onTouchCancel 已注册');
  assert.ok(h.canvasListeners.touchstart?.length, 'canvas DOM 触摸也绑定（兜底路径）');
  assert.ok(h.canvasListeners.touchend?.length, 'canvas DOM touchend 也绑定');
  h.cleanup();
});

test('v0.89 真机 canvas 无 addEventListener：window 存在也不抛错，wx 触摸照常绑定', () => {
  const h = makeHarness({ wxTouch: true, canvasDom: false });
  assert.equal(Object.keys(h.canvasListeners).length, 0, '真机 canvas 不应触碰 DOM 事件方法');
  assert.ok(h.wxListeners.touchstart?.length, 'wx 触摸必须照常绑定，输入链路不能断');
  h.fire('touchstart', 100, 100);
  assert.ok(h.preventedCount >= 1, 'wx 路径仍能正常处理触摸');
  h.fire('touchend', 100, 100);
  h.cleanup();
});

test('wx 环境：touchstart 阻止默认行为，防止系统长按菜单打断重摆', () => {
  const h = makeHarness({ wxTouch: true });
  h.fire('touchstart', 100, 100);
  assert.ok(h.preventedCount >= 1, 'touchstart 必须调用 preventDefault');
  h.fire('touchend', 100, 100);
  h.cleanup();
});

test('wx 环境：真实定时器路径长按 2 秒拿起商店建筑并拖到新位置', async () => {
  const h = makeHarness({ wxTouch: true });
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.renderer.worldToDesign(180, 420);

  h.fire('touchstart', p.x, p.y);
  await new Promise(r => setTimeout(r, 2600)); // v0.36：预备期 500ms + 2 秒进度条
  assert.equal(h.ui._reposition?.key, 'p:1', '2 秒后拿起建筑');
  assert.match(h.ui.toast?.text || '', /已拿起/, '有拿起反馈');

  const target = h.renderer.worldToDesign(280, 520);
  h.fire('touchmove', target.x, target.y);
  h.fire('touchend', target.x, target.y);
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [280, 520]);
  h.cleanup();
});

test('v0.28 双源重复派发：wx + DOM 同时起手与移动只处理一次，长按仍能拿起', async () => {
  const h = makeHarness({ wxTouch: true });
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.renderer.worldToDesign(180, 420);

  // 同一手势两套源几乎同时派发 start（开发者工具常见问题）
  h.fireFrom(h.wxListeners, 'touchstart', p.x, p.y);
  h.fireFrom(h.canvasListeners, 'touchstart', p.x, p.y);
  await new Promise(r => setTimeout(r, 2600)); // v0.36：预备期 500ms + 2 秒进度条
  assert.equal(h.ui._reposition?.key, 'p:1', '重复 start 未打断长按定时器');

  // 同源移动 + 另一套源的 move 都被锁定过滤，不会重复提交
  const t = h.renderer.worldToDesign(280, 520);
  h.fireFrom(h.wxListeners, 'touchmove', t.x, t.y);
  h.fireFrom(h.canvasListeners, 'touchmove', t.x, t.y);
  h.fireFrom(h.wxListeners, 'touchend', t.x, t.y);
  h.fireFrom(h.canvasListeners, 'touchend', t.x, t.y);
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [280, 520]);
  assert.equal(h.state.placedBuildings.length, 1, '不会重复购买/生成建筑');
  h.cleanup();
});

test('v0.28 DOM 兜底路径：只派发 canvas 触摸事件时也能长按重摆', async () => {
  const h = makeHarness({ wxTouch: false });
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.renderer.worldToDesign(180, 420);

  h.fire('touchstart', p.x, p.y);
  await new Promise(r => setTimeout(r, 2600)); // v0.36：预备期 500ms + 2 秒进度条
  assert.equal(h.ui._reposition?.key, 'p:1', 'DOM 兜底路径长按拿起');
  const t = h.renderer.worldToDesign(280, 520);
  h.fire('touchmove', t.x, t.y);
  h.fire('touchend', t.x, t.y);
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [280, 520]);
});

test('真机中断：长按未到时被 touchcancel，不残留拿起状态', () => {
  const h = makeHarness({ wxTouch: true });
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.renderer.worldToDesign(180, 420);

  h.fire('touchstart', p.x, p.y);
  h.fire('touchcancel', p.x, p.y);
  assert.equal(h.ui._reposition, null, 'touchcancel 后不残留重摆预览');
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [180, 420], '位置不变');
  h.cleanup();
});

test('v0.37：长按释放后重复的 touchend 不再弹出建筑操作菜单', () => {
  const h = makeHarness({ wxTouch: true });
  const p = h.renderer.worldToDesign(80, 9); // 粮仓，轻点会打开 granary 面板
  h.redraw();

  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    h.fire('touchstart', p.x, p.y);
    fake += 2600; // 预备期 500ms + 2 秒进度
    h.fire('touchmove', p.x, p.y); // 时间兜底拿起，位移不越阈值
    assert.equal(h.ui._reposition?.key, 's:granary', '长按已拿起粮仓');

    h.fire('touchend', p.x, p.y);
    assert.equal(h.ui.panel, null, '第一次松手不弹菜单');
    h.fire('touchend', p.x, p.y); // wx + DOM 双源重复派发
    assert.equal(h.ui.panel, null, '重复 touchend 不再被兜底分支当成点击');
  } finally {
    Date.now = realNow;
  }
  h.cleanup();
});

test('v0.37：正常轻点建筑仍能打开操作菜单（抑制窗口不误吞）', () => {
  const h = makeHarness({ wxTouch: true });
  const p = h.renderer.worldToDesign(80, 9);
  h.redraw();

  h.fire('touchstart', p.x, p.y);
  h.fire('touchend', p.x, p.y);
  assert.equal(h.ui.panel, 'granary', '轻点仍走正常点击链路打开粮仓面板');
  h.cleanup();
});

test('v0.37：孤立的 touchend（无起手状态）仍保留点击兼容能力', () => {
  const h = makeHarness({ wxTouch: true });
  const p = h.renderer.worldToDesign(80, 9);
  h.redraw();

  h.fire('touchend', p.x, p.y); // 首次孤立 end，lastEndAt 为 0，不应被抑制
  assert.equal(h.ui.panel, 'granary', '兼容路径未被完全封死');
  h.cleanup();
});
