/**
 * v0.38 地块「靠近其他地块才吸附」专项测试
 *
 * 覆盖：自身不算吸附锚点、范围从 3 格收紧到 2 格、远处自由落点可提交、
 *       靠近其他地块才吸附、完整手势中预览与提交同源。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getPlacementConfig } from '../src/data/ConfigLoader.js';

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

function freshGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  return g;
}

function makeHarness() {
  const state = freshGame();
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
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }
  return {
    state, renderer, ui, input, redraw,
    fire: (type, x, y) => {
      for (const cb of listeners[type] || []) {
        cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
      }
    },
  };
}

/** 地块长按「静默预备期 + 2 秒」后拿起（v0.41 起与建筑统一） */
function pickTile(h, index) {
  h.redraw();
  const rect = h.ui._movableRects[`t:${index}`];
  assert.ok(rect, `地块 ${index} 应有热区`);
  h.fire('touchstart', rect.x + rect.w / 2, rect.y + rect.h / 2);
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  fake += 2600; // v0.41：预备期 500ms + 2 秒进度
  return () => { Date.now = realNow; };
}

test('吸附范围收紧到紧邻其他地块的 2 格', () => {
  assert.equal(getPlacementConfig().tileSnapMaxSteps, 2);
});

test('重摆时自身不算「其他地块」：仅剩自身时任何位置都不吸附', () => {
  const g = freshGame();
  const self = g.tiles[0];
  g.tiles = [self]; // 构造只剩自身的场景，旧逻辑会以自身为锚点吸附到邻格
  const probe = g.snapPlotPosition(self.cx + 54, self.cy + 28, { key: 't:0' });
  assert.equal(probe.snapped, false, '自身不能当吸附锚点');
  assert.deepEqual([probe.x, probe.y], [self.cx + 54, self.cy + 28], '按手指落点自由放置');
});

test('远离其他地块：不吸附，按手指落点自由放置', () => {
  const g = freshGame();
  // (180,420) 距 t:0 原位 3 格内，旧逻辑会吸到 (164,360)；新逻辑只看其他地块 → 自由
  const snap = g.snapPlotPosition(180, 420, { key: 't:0' });
  assert.equal(snap.snapped, false);
  assert.deepEqual([snap.x, snap.y], [180, 420]);
  assert.equal(g.canMoveTo('t:0', 180, 420), true, '自由落点本身合法，可提交');
});

test('靠近其他地块：吸附到紧邻空田格', () => {
  const g = freshGame();
  const snap = g.snapPlotPosition(300, 300, { key: 't:0' });
  assert.equal(snap.snapped, true);
  assert.deepEqual([snap.x, snap.y], [272, 304]);
  assert.equal(snap.anchor, 1, '以其他地块 t:1 为吸附源');
  assert.equal(g.canMoveTo('t:0', snap.x, snap.y), true);
});

test('完整手势：拖远 → 预览与提交都落在手指位置，不弹「已对齐」提示', () => {
  const h = makeHarness();
  const restore = pickTile(h, 0);
  try {
    h.fire('touchmove', 180, 420);
    assert.equal(h.ui._reposition.snapped, false, '预览为自由落点');
    assert.deepEqual([h.ui._reposition.wx, h.ui._reposition.wy], [180, 420]);
    h.fire('touchend', 180, 420);
  } finally {
    restore();
  }
  assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], [180, 420]);
  assert.equal(String(h.ui.toast?.text || '').includes('对齐'), false, '自由放置不提示已对齐');
});

test('完整手势：靠近其他地块 → 预览与提交同为吸附坐标', () => {
  const h = makeHarness();
  const restore = pickTile(h, 0);
  try {
    h.fire('touchmove', 300, 300);
    assert.equal(h.ui._reposition.snapped, true);
    assert.deepEqual([h.ui._reposition.wx, h.ui._reposition.wy], [272, 304]);
    h.fire('touchend', 300, 300);
  } finally {
    restore();
  }
  assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], [272, 304]);
  assert.equal(String(h.ui.toast?.text || '').includes('对齐'), true, '吸附落点提示已对齐');
});
