/**
 * v0.36 建筑长按「静默预备期」专项测试
 *
 * 交互分层：
 *   按下 → [0, 500ms) 静默预备期：不画抓取图标、不画进度环（纯点击无任何长按视觉）
 *        → [500ms, 2500ms) 2 秒进度条：从 12 点顺时针走一圈
 *        → 2500ms 拿起，进入重摆预览
 *   v0.41：种植地块同样套用预备期，起手静默、预备期后才进进度；吸附行为不变。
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

const GUARD_MS = getPlacementConfig().longPressGuardMs;
const PRESS_MS = getPlacementConfig().longPressMs;

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 记录 arc 调用，用于确认预备期确实没有绘制进度环 */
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
  return {
    state, renderer, ui, input, rec, redraw, fire,
    designAt: (wx, wy) => renderer.worldToDesign(wx, wy),
  };
}

/** 假时钟：不真的等 2.5 秒；move 的时间兜底负责触发拿起 */
function withFakeClock() {
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  return {
    advance(ms) { fake += ms; },
    done() { Date.now = realNow; },
  };
}

/** 预备期定时器立即触发，用来单独观察「预备期结束」那一刻的状态 */
function withInstantGuard() {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === GUARD_MS) { fn(...args); return 0; }
    return real(fn, ms, ...args);
  };
  return () => { globalThis.setTimeout = real; };
}

test('配置：建筑预备期 500ms + 2 秒进度条', () => {
  assert.equal(GUARD_MS, 500);
  assert.equal(PRESS_MS, 2000);
});

test('建筑起手进入静默预备期：无进度状态、无抓取图标、无进度环', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.designAt(180, 420);

  h.fire('touchstart', p.x, p.y);
  assert.equal(h.ui._longPress, null, '预备期内不写长按进度数据');
  h.rec.arcs.length = 0;
  h.renderer._drawLongPressProgress(h.rec.ctx, h.ui);
  assert.equal(h.rec.arcs.length, 0, '预备期内不画圆环底槽/进度弧/抓取图标');
  assert.equal(h.ui._reposition, null, '预备期内不进入重摆预览');

  h.fire('touchend', p.x, p.y);
});

test('预备期内松手 = 纯点击：没有长按视觉，建筑位置不变', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const p = h.designAt(180, 420);

  h.fire('touchstart', p.x, p.y);
  h.fire('touchend', p.x, p.y); // 未跨过 500ms 预备期

  assert.equal(h.ui._longPress, null, '轻点不触发进度反馈');
  assert.equal(h.ui._reposition, null, '轻点不拿起建筑');
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [180, 420],
    '轻点不改变建筑位置');
});

test('预备期结束才写入进度数据，进度时长仍为 2 秒', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const restore = withInstantGuard();
  try {
    const p = h.designAt(180, 420);
    h.fire('touchstart', p.x, p.y);
    const lp = h.ui._longPress;
    assert.ok(lp, '预备期结束才出现进度状态');
    assert.equal(lp.key, 'p:1');
    assert.equal(lp.wx, 180);
    assert.equal(lp.wy, 420);
    assert.equal(lp.duration, 2000, '进度条本身仍是 2 秒，没把预备期塞进去');
    h.fire('touchend', p.x, p.y);
  } finally {
    restore();
  }
});

test('建筑与地块都须跨过预备期 + 2 秒才拿起', () => {
  const h = makeHarness();
  const clock = withFakeClock();
  try {
    // 建筑：2400ms（预备期 + 1900ms）还不够，2600ms 才拿起
    h.state.placeBuilding('bush', 180, 420);
    h.redraw();
    const p = h.designAt(180, 420);
    h.fire('touchstart', p.x, p.y);
    clock.advance(GUARD_MS + PRESS_MS - 100);
    h.fire('touchmove', p.x, p.y); // 位移不越阈值，保持静止长按
    assert.equal(h.ui._reposition, null, '差 100ms 未到门槛，不拿起');
    clock.advance(200);
    h.fire('touchmove', p.x, p.y);
    assert.equal(h.ui._reposition?.key, 'p:1', '预备期 + 2 秒后拿起建筑');
    h.fire('touchend', p.x, p.y);

    // v0.41：地块不再豁免预备期，起手静默，2400ms 仍不够，2600ms 才拿起
    const t = h.designAt(110, 220);
    h.fire('touchstart', t.x, t.y);
    assert.equal(h.ui._longPress, null, '地块起手也在静默预备期，不写进度');
    clock.advance(GUARD_MS + PRESS_MS - 100);
    h.fire('touchmove', t.x, t.y);
    assert.equal(h.ui._reposition, null, '地块差 100ms 未到门槛，不拿起');
    clock.advance(200);
    h.fire('touchmove', t.x, t.y);
    assert.equal(h.ui._reposition?.key, 't:0', '预备期 + 2 秒后拿起地块');
    h.fire('touchend', t.x, t.y);
  } finally {
    clock.done();
  }
});

test('预备期内 touchcancel 清掉尚未触发的预备期定时器', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let guardId = null;
  let cleared = false;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = realSetTimeout(fn, ms, ...args);
    if (ms === GUARD_MS) guardId = id;
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (id === guardId) cleared = true;
    return realClearTimeout(id);
  };
  try {
    const p = h.designAt(180, 420);
    h.fire('touchstart', p.x, p.y);
    assert.ok(guardId !== null, '起手注册了预备期定时器');
    h.fire('touchcancel', p.x, p.y);
    assert.equal(cleared, true, 'touchcancel 清掉预备期定时器');
    assert.equal(h.ui._longPress, null, '不残留长按进度');
    assert.equal(h.ui._reposition, null, '不残留重摆预览');
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});
