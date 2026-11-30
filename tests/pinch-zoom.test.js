/**
 * v0.17 双指缩放测试
 *
 * 覆盖：缩放范围夹紧、设计/世界/屏幕坐标往返、锚点缩放不跑位、
 *       相机边界随缩放变化、双指捏合与张开、双指平移、与单指手势互斥。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';
import { isoParams, gridToScreen } from '../src/utils/iso.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createMockCtx() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

function makeRenderer() {
  return new RenderSystem(createMockCtx(), 400, 720);
}

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  // v0.26 开局只有 4 块；缩放命中测试沿用 9 块场景以覆盖第二行地块
  state._appendTiles(9 - state.tiles.length);
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _recipeRects: {},
    _modalClose: null, _welcomeBtn: null, _orderPreviewRect: null,
    _toastRect: null, _tileCenters: {}, fx: [], time: 0, _pressed: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();

  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try {
    input.bind(canvas);
  } finally {
    if (!hadWindow) delete globalThis.window;
  }
  const fire = (type, extra = {}) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: 0, clientY: 0, button: 0, cancelable: true, preventDefault() {}, ...extra });
    }
  };
  /**
   * 派发触点集合：points = [{x,y}, ...] 为事件当时所有触点；
   * changed = 可选，模拟真机 touchend 中 lifted 手指单独放在 changedTouches。
   */
  const touch = (type, points, changed = points) => {
    const touches = points.map(p => ({ clientX: p.x, clientY: p.y }));
    const changedTouches = changed.map(p => ({ clientX: p.x, clientY: p.y }));
    fire(type, { touches, changedTouches });
  };
  return { state, renderer, ui, input, redraw, fire, touch };
}

// ============ 渲染层缩放与坐标换算 ============

test('缩放范围夹紧到 0.6~2.0，zoom=1 与旧平移公式一致', () => {
  const r = makeRenderer();
  r.setCamera(120, 60);
  assert.equal(r.zoom, 1);

  const w = r.designToWorld(150, 260);
  assert.deepEqual(w, { x: 270, y: 320 }, 'zoom=1 时应退化为 设计坐标 + camera');

  assert.equal(r.setZoom(9), RenderSystem.ZOOM_MAX);
  assert.equal(r.setZoom(0.01), RenderSystem.ZOOM_MIN);
  assert.equal(r.zoom, RenderSystem.ZOOM_MIN);
});

test('设计坐标 ↔ 世界坐标在多种缩放下往返一致', () => {
  const r = makeRenderer();
  r.setCamera(220, 140);
  for (const z of [1, 0.6, 1.5, 2]) {
    r.setZoom(z, { x: 200, y: 360 });
    for (const p of [{ x: 0, y: 0 }, { x: 200, y: 360 }, { x: 399, y: 719 }]) {
      const w = r.designToWorld(p.x, p.y);
      const back = r.worldToDesign(w.x, w.y);
      assert.ok(Math.abs(back.x - p.x) < 1e-6, `zoom=${z} X 往返应一致`);
      assert.ok(Math.abs(back.y - p.y) < 1e-6, `zoom=${z} Y 往返应一致`);
    }
  }
});

test('锚点缩放：双指中点下的世界坐标不跑位', () => {
  const r = makeRenderer();
  r.setCamera(300, 200);
  const anchor = { x: 120, y: 280 };
  const before = r.designToWorld(anchor.x, anchor.y);
  r.setZoom(1.6, anchor);
  const after = r.designToWorld(anchor.x, anchor.y);
  assert.ok(Math.abs(after.x - before.x) < 2, '锚点世界 X 应保持不变（相机取整容差 2px）');
  assert.ok(Math.abs(after.y - before.y) < 2, '锚点世界 Y 应保持不变');
});

test('相机边界随缩放收紧/放宽，拖动不会把画面拉出世界', () => {
  const r = makeRenderer();
  const world = r.world;
  r.setZoom(2, { x: 200, y: 360 });
  r.setCamera(999999, 999999);
  assert.ok(r.camera.x <= world.minX + world.width - 400 / r.zoom + 1, '放大后右边界按可见宽度计算');
  assert.ok(r.camera.y <= world.minY + world.height - r.viewH / r.zoom + 1, '放大后下边界按可见高度计算');

  r.setZoom(0.6, { x: 200, y: 360 });
  r.setCamera(-999999, -999999);
  assert.equal(r.camera.x, world.minX, '左边界仍为世界起点');
  assert.equal(r.camera.y, world.minY, '上边界仍为世界起点');
});

// ============ 输入层双指手势 ============

test('双指张开放大场景，松手不派发点击', () => {
  const h = makeHarness();
  let taps = 0;
  h.input._dispatch = () => { taps++; };

  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  h.touch('touchmove', [{ x: 120, y: 400 }, { x: 280, y: 400 }]);
  assert.equal(h.renderer.zoom, 2, '间距翻倍应放大到上限 2.0');
  h.touch('touchend', []);
  assert.equal(taps, 0, '双指结束不得误派发点击');
  assert.equal(h.ui._pressed, null, '双指后按压反馈应清空');
});

test('双指捏合缩小场景并可再次张开，重新锚定不跳变', () => {
  const h = makeHarness();
  h.renderer.setZoom(1.8, { x: 200, y: 360 });

  h.touch('touchstart', [{ x: 100, y: 400 }, { x: 300, y: 400 }]);
  h.touch('touchmove', [{ x: 150, y: 400 }, { x: 250, y: 400 }]);
  assert.ok(h.renderer.zoom < 1.8, '捏合应缩小');

  // 三指变两指：重新锚定后继续张开，不应跳回初始比例
  const before = h.renderer.zoom;
  h.touch('touchmove', [{ x: 180, y: 400 }, { x: 220, y: 400 }]);
  h.touch('touchmove', [{ x: 100, y: 400 }, { x: 300, y: 400 }]);
  assert.ok(h.renderer.zoom > before, '重新锚定后仍能继续缩放');
  h.touch('touchend', []);
});

test('双指中点位移会带动场景平移，且缩放后落点命中仍然正确', () => {
  const h = makeHarness();
  const cam0 = { ...h.renderer.camera };
  h.touch('touchstart', [{ x: 150, y: 400 }, { x: 250, y: 400 }]);
  h.touch('touchmove', [{ x: 190, y: 430 }, { x: 290, y: 430 }]);
  h.touch('touchend', []);

  assert.ok(h.renderer.camera.x !== cam0.x || h.renderer.camera.y !== cam0.y, '中点位移应带动相机');

  // 缩放后地块中心的设计坐标，经输入层逆变换仍应命中同一块地
  // v0.27：开局 4 块按田字形摆放，index 3 落在等距格 (1,1)，直接读实体坐标
  const target = h.state.tiles[3];
  const design = h.renderer.worldToDesign(target.cx, target.cy);
  assert.equal(h.input._tileIndexAt(design.x, design.y), 3,
    '缩放+平移后地块命中不应偏移');
});

test('双指开始时取消放置模式，结束后单指仍可正常平移', () => {
  const h = makeHarness();
  h.ui.placement = { shopId: 'bush', wx: 200, wy: 300, valid: true };
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  assert.equal(h.ui.placement, null, '双指应取消未完成放置，避免误落点');
  h.touch('touchend', []);

  const cam0 = { ...h.renderer.camera };
  h.touch('touchstart', [{ x: 300, y: 500 }]);
  h.touch('touchmove', [{ x: 260, y: 470 }]);
  h.touch('touchend', []);
  assert.notDeepEqual(h.renderer.camera, cam0, '双指结束后单指仍可平移');
});

// ============ v0.49：真机事件序列（两指分别按下 / 逐指抬起）============

test('真机序列：第二指单独 touchstart 即进入双指，放置模式立刻取消', () => {
  const h = makeHarness();
  h.ui.placement = { shopId: 'bush', wx: 200, wy: 300, valid: true };
  h.touch('touchstart', [{ x: 160, y: 400 }]);
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  assert.equal(h.ui.placement, null, '第二指落下就应中断放置，不必等 touchmove');
  h.touch('touchmove', [{ x: 120, y: 400 }, { x: 280, y: 400 }]);
  assert.equal(h.renderer.zoom, 2, '随后捏合仍应放大到上限');
});

test('真机序列：双指逐指抬起不派发幽灵点击', async () => {
  const h = makeHarness();
  let taps = 0;
  h.input._dispatch = () => { taps++; };
  h.touch('touchstart', [{ x: 160, y: 400 }]);
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  h.touch('touchmove', [{ x: 120, y: 400 }, { x: 280, y: 400 }]);
  h.touch('touchend', [{ x: 280, y: 400 }], [{ x: 160, y: 400 }]); // 先抬一指
  await new Promise(r => setTimeout(r, 180)); // 两指抬起间隔超过事件源去重窗口
  h.touch('touchmove', [{ x: 290, y: 410 }]); // 剩余一指继续移动
  h.touch('touchend', [], [{ x: 290, y: 410 }]); // 最后一指抬起
  assert.equal(taps, 0, '双指尾指抬手不得被当成新点击');
});

test('双指起手会取消未完成的围栏拖拽操作', () => {
  const h = makeHarness();
  h.input._actionDrag.pending = true;
  h.input._actionDrag.active = true;
  h.input._actionDrag.actionId = 'feed';
  h.ui._dragAction = { actionId: 'feed' };
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  assert.equal(h.input._actionDrag.active, false, '双指应中止逐只操作拖拽');
  assert.equal(h.input._actionDrag.pending, false);
  assert.equal(h.ui._dragAction, null, '渲染层高亮也应清掉');
});

test('缩放时显示倍率提示，短暂淡出后自动消失', () => {
  const h = makeHarness();
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  h.touch('touchmove', [{ x: 120, y: 400 }, { x: 280, y: 400 }]);
  assert.ok(h.ui._zoomBadge, '缩放后应有倍率提示');
  assert.equal(h.ui._zoomBadge.text, '200%');
  assert.ok(h.ui._zoomBadge.until > h.ui.time, '提示应在时间内可见');
  h.ui.time = h.ui._zoomBadge.until + 0.01;
  h.redraw();
  assert.equal(h.ui._zoomBadgeVisible, false, '过期提示不应再被绘制');
});

test('touchcancel 同样收尾双指，不留卡住的手势状态', () => {
  const h = makeHarness();
  let taps = 0;
  h.input._dispatch = () => { taps++; };
  h.touch('touchstart', [{ x: 160, y: 400 }, { x: 240, y: 400 }]);
  h.touch('touchmove', [{ x: 140, y: 400 }, { x: 260, y: 400 }]);
  h.touch('touchcancel', []);
  // 取消后新的一指应被当作全新手势
  h.touch('touchstart', [{ x: 300, y: 500 }]);
  h.touch('touchmove', [{ x: 270, y: 480 }]);
  h.touch('touchend', []);
  assert.equal(taps, 0, '拖动不应派发点击');
  assert.ok(h.renderer.zoom > 1, '取消前的缩放结果保留');
});
