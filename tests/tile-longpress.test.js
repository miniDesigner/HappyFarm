/**
 * v0.41 地块长按预备期 + 进度期松手抑制点击专项测试
 *
 * 修复两个问题：
 *  1. 地块此前被显式排除在 500ms 静默预备期之外，轻点就有抓取图标和进度环。
 *  2. 进度条出现后松手，手势仍是 pan/harvest，end() 派发点击弹出了农田面板。
 *
 * 运行：node --test tests/tile-longpress.test.js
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

/** 记录 arc 调用，用来确认预备期内确实没有画进度环 */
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
    tilePoint: (i = 0) => {
      const t = state.tiles[i];
      return renderer.worldToDesign(t.cx, t.cy);
    },
  };
}

/** 让预备期定时器立即触发，以便单独观察进度期状态 */
function withInstantGuard() {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === GUARD_MS) { fn(...args); return 0; }
    return real(fn, ms, ...args);
  };
  return () => { globalThis.setTimeout = real; };
}

/** 假时钟：靠 touchmove 的时间兜底推进拿起，不用真等 2.5 秒 */
function withFakeClock() {
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  return {
    advance(ms) { fake += ms; },
    done() { Date.now = realNow; },
  };
}

test('地块起手进入静默预备期：无进度状态、无进度环、无重摆预览', () => {
  const h = makeHarness();
  const p = h.tilePoint();
  h.fire('touchstart', p.x, p.y);

  assert.equal(h.ui._longPress, null, '预备期内不写长按进度数据');
  h.rec.arcs.length = 0;
  h.renderer._drawLongPressProgress(h.rec.ctx, h.ui);
  assert.equal(h.rec.arcs.length, 0, '预备期内不画进度环/抓取图标');
  assert.equal(h.ui._reposition, null, '预备期内不进入重摆预览');
  h.fire('touchend', p.x, p.y);
});

test('预备期内松手仍是纯点击：正常弹面板，位置不变', () => {
  const h = makeHarness();
  const p = h.tilePoint();
  const before = [h.state.tiles[0].cx, h.state.tiles[0].cy];

  h.fire('touchstart', p.x, p.y);
  h.fire('touchend', p.x, p.y); // 远未跨过预备期

  assert.equal(h.ui._longPress, null, '轻点不触发进度反馈');
  assert.equal(h.ui._reposition, null, '轻点不拿起地块');
  assert.ok(h.ui.panel, '轻点仍按点击语义弹出面板');
  assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], before, '地块位置不变');
});

test('预备期结束才写地块进度，时长仍是完整 2 秒', () => {
  const h = makeHarness();
  const restore = withInstantGuard();
  try {
    const p = h.tilePoint();
    h.fire('touchstart', p.x, p.y);
    const lp = h.ui._longPress;
    assert.ok(lp, '预备期结束后出现进度');
    assert.equal(lp.key, 't:0');
    assert.equal(lp.duration, PRESS_MS, '预备期没有塞进进度条时长');
    h.fire('touchend', p.x, p.y);
  } finally {
    restore();
  }
});

test('v0.41 核心：进度条出现后松手，不再弹出点击界面', () => {
  const h = makeHarness();
  const restore = withInstantGuard();
  try {
    const p = h.tilePoint();
    const before = [h.state.tiles[0].cx, h.state.tiles[0].cy];
    h.fire('touchstart', p.x, p.y);
    assert.ok(h.ui._longPress, '已进入进度反馈期');
    h.fire('touchend', p.x, p.y);

    assert.equal(h.ui.panel, null, '进过进度条的手势松手不弹农田面板');
    assert.equal(h.ui._reposition, null, '未走满 2 秒不会拿起');
    assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], before, '地块没有被移动');
  } finally {
    restore();
  }
});

test('地块拿起后松手不弹面板，重摆仍可提交', () => {
  const h = makeHarness();
  const clock = withFakeClock();
  try {
    const p = h.tilePoint();
    const target = h.renderer.worldToDesign(180, 420);
    h.fire('touchstart', p.x, p.y);
    clock.advance(GUARD_MS + PRESS_MS + 100);
    h.fire('touchmove', target.x, target.y);
    assert.equal(h.ui._reposition?.key, 't:0', '预备期 + 2 秒后拿起地块');
    h.fire('touchend', target.x, target.y);
    assert.equal(h.ui.panel, null, '拿起后松手不弹面板');
    assert.equal(h.ui._reposition, null);
    assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], [180, 420], '重摆落点已提交');
  } finally {
    clock.done();
  }
});

test('建筑同样受益：进度期松手不弹建筑操作菜单', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const restore = withInstantGuard();
  try {
    const p = h.renderer.worldToDesign(180, 420);
    h.fire('touchstart', p.x, p.y);
    assert.ok(h.ui._longPress, '建筑已进入进度反馈期');
    h.fire('touchend', p.x, p.y);
    assert.equal(h.ui.panel, null, '进度期松手不弹建筑面板');
  } finally {
    restore();
  }
});
