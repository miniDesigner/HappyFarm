/**
 * v0.31 长按进度反馈 + 地块重摆吸附专项测试
 *
 * 覆盖：
 *  1. 起手写入 ui._longPress（key / 世界坐标 / 起手时刻 / 时长）
 *  2. 对象顶部绘制向上抓取图标 + 圆形进度条，进度随时间推进
 *  3. 移动/抬手/拿起后进度反馈立即消失
 *  4. 所有种植地块（含开局原始耕地）重摆吸附田格，预览与松手落点一致
 *  5. 普通建筑不吸附，保持精确落点
 *
 * 运行：node --test tests/*.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { resetSceneShow } from '../src/utils/sceneArt.js';
import { getPlacementConfig } from '../src/data/ConfigLoader.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 记录 arc 调用，用于断言圆环底槽与前景进度弧 */
function createRecordingCtx() {
  const arcs = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'arc') return (...args) => { arcs.push(args); };
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return { ctx, arcs };
}

function makeHarness() {
  resetSceneShow();
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const rec = createRecordingCtx();
  const renderer = new RenderSystem(rec.ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null, _longPress: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }
  const redraw = () => renderer.render(state, ui);
  redraw();

  const evt = (type, x, y) => ({
    clientX: x, clientY: y, button: 0, cancelable: true,
    preventDefault() {},
    touches: type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y }],
    changedTouches: [{ clientX: x, clientY: y }],
  });
  const fire = (type, x, y) => {
    for (const cb of (listeners[type] || [])) cb(evt(type, x, y));
  };
  const designAt = (wx, wy) => renderer.worldToDesign(wx, wy);
  return { state, renderer, ui, input, redraw, fire, designAt, rec };
}

/**
 * v0.36：让建筑预备期定时器立即触发，便于单独验证预备期之后的 2 秒进度表现。
 * 只拦截预备期时长；2 秒拿起定时器保持真实注册（测试靠 move 时间兜底快进）。
 */
function withInstantGuard() {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === getPlacementConfig().longPressGuardMs) { fn(...args); return 0; }
    return real(fn, ms, ...args);
  };
  return () => { globalThis.setTimeout = real; };
}

/** 用假时钟推进长按，不真的等 2 秒；move 的时间兜底负责触发拿起 */
function withFakeClock() {
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  return {
    advance(ms) { fake += ms; },
    done() { Date.now = realNow; },
  };
}

test('越过预备期后写入长按进度数据，主渲染在对象顶部绘制进度环', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const restore = withInstantGuard();
  const clock = withFakeClock();
  try {
    const p = h.designAt(180, 420);
    h.fire('touchstart', p.x, p.y);

    const lp = h.ui._longPress;
    assert.ok(lp, '预备期结束后应写入长按进度状态');
    assert.equal(lp.key, 'p:1');
    assert.equal(lp.wx, 180);
    assert.equal(lp.wy, 420);
    assert.equal(lp.duration, 2000);

    // 半程：底槽整圈 + 前景弧半圈
    clock.advance(1000);
    h.rec.arcs.length = 0;
    h.renderer._drawLongPressProgress(h.rec.ctx, h.ui);
    assert.equal(h.rec.arcs.length, 2, '应绘制底槽与前景两段圆弧');
    const [, , , startAngle, endAngle] = h.rec.arcs[1];
    assert.ok(Math.abs(startAngle + Math.PI / 2) < 1e-6, '进度弧从 12 点方向起');
    assert.ok(Math.abs(endAngle - (Math.PI / 2)) < 0.05, '半程时前景弧走半圈');

    // 满程：前景弧闭合
    clock.advance(1100);
    h.rec.arcs.length = 0;
    h.renderer._drawLongPressProgress(h.rec.ctx, h.ui);
    assert.ok(Math.abs(h.rec.arcs[1][4] - Math.PI * 1.5) < 1e-6, '满程时圆弧闭合到整圈');
  } finally {
    clock.done();
    restore();
  }
});

test('进度反馈挂在主渲染链路；移动或抬手后立即消失', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const restore = withInstantGuard();
  const p = h.designAt(180, 420);

  try {
    h.fire('touchstart', p.x, p.y);
    assert.ok(h.ui._longPress, '预备期后有进度');
    // 主渲染链路：对比有无进度状态时的 arc 数量，应多出底槽 + 前景弧两条
    h.ui._longPress.startAt -= 1000;
    h.rec.arcs.length = 0;
    h.redraw();
    const withProgress = h.rec.arcs.length;
    h.ui._longPress = null;
    h.rec.arcs.length = 0;
    h.redraw();
    assert.equal(withProgress - h.rec.arcs.length, 2, '主渲染链路确实画了进度环');

    // 位移越过阈值 → 不再是静止长按（重新起手后再移动）
    h.fire('touchstart', p.x, p.y);
    h.fire('touchmove', p.x + 20, p.y + 20);
    assert.equal(h.ui._longPress, null, '拖动后进度环收起');
    h.fire('touchend', p.x + 20, p.y + 20);

    // 再次起手后抬手 → 进度清除
    h.fire('touchstart', p.x, p.y);
    assert.ok(h.ui._longPress);
    h.fire('touchend', p.x, p.y);
    assert.equal(h.ui._longPress, null, '抬手后进度环清除');
  } finally {
    restore();
  }
});

test('v0.31：原始种植地块重摆吸附田格，预览与松手落点同源', () => {
  const h = makeHarness();
  const clock = withFakeClock();
  try {
    const p = h.designAt(110, 220); // 开局地块 0
    h.fire('touchstart', p.x, p.y);
    assert.equal(h.ui._longPress, null, 'v0.41：地块起手也先走静默预备期');
    clock.advance(getPlacementConfig().longPressGuardMs + 2100); // 预备期 + 2 秒进度

    const target = h.designAt(40, 180);
    h.fire('touchmove', target.x, target.y);
    assert.equal(h.ui._reposition?.key, 't:0');
    assert.equal(h.ui._reposition.kind, 'tile');
    assert.equal(h.ui._reposition.snapped, true, '预览已吸附田格');
    assert.equal(h.ui._longPress, null, '拿起后进度反馈让位给重摆预览');
    const snapped = { x: h.ui._reposition.wx, y: h.ui._reposition.wy };

    h.fire('touchend', target.x, target.y);
    assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], [snapped.x, snapped.y],
      '松手落点与预览完全一致');
    assert.match(h.ui.toast?.text || '', /已对齐田格/);
  } finally {
    clock.done();
  }
});

test('普通建筑重摆不吸附，仍按手指落点精确摆放', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const clock = withFakeClock();
  try {
    const p = h.designAt(180, 420);
    h.fire('touchstart', p.x, p.y);
    clock.advance(getPlacementConfig().longPressGuardMs + 2100); // v0.36：预备期 + 2 秒进度
    const target = h.designAt(40, 180);
    h.fire('touchmove', target.x, target.y);
    assert.equal(h.ui._reposition.snapped, false, '普通建筑不吸附田格');
    h.fire('touchend', target.x, target.y);
    assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [40, 180]);
  } finally {
    clock.done();
  }
});
