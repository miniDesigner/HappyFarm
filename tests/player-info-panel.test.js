/**
 * v0.39 住房 → 玩家信息面板专项测试
 *
 * 覆盖：轻点住房打开面板、面板热区注册、设置开关切换与存档往返、
 *       关闭按钮/遮罩关闭、长按住房仍不可重摆、v0.51 振动反馈完全移除。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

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
    _modalClose: null, _modalRect: null, _playerSettingRects: {},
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
  const fire = (type, x, y) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
    }
  };
  const tap = (x, y) => { fire('touchstart', x, y); fire('touchend', x, y); };
  return { state, renderer, ui, input, redraw, fire, tap };
}

function houseDesignPoint() {
  const h = getGameConfig().layout.sceneProps.house;
  return { x: h.cx, y: h.cy }; // 测试环境 zoom=1、camera=0，设计坐标即世界坐标
}

test('轻点住房打开玩家信息面板，面板内点击不穿透', () => {
  const h = makeHarness();
  const p = houseDesignPoint();
  h.tap(p.x, p.y);
  assert.equal(h.ui.panel, 'player', '住房是玩家信息入口');
  h.redraw();
  // v0.51：面板收紧后住房点可能落在模态外，改用模态内无热区处验证「不穿透」
  const mr = h.ui._modalRect;
  h.tap(mr.x + mr.w / 2, mr.y + 120);
  assert.equal(h.ui.panel, 'player', '面板内点击不穿透关闭');
  const close = h.ui._modalClose;
  h.tap(close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, null, '用关闭按钮收起面板');
});

test('面板绘制注册模态矩形、关闭按钮与设置热区', () => {
  const h = makeHarness();
  h.ui.panel = 'player';
  h.redraw();
  assert.ok(h.ui._modalRect, '模态矩形应注册');
  assert.ok(h.ui._modalClose, '关闭按钮应注册');
  assert.ok(h.ui._playerSettingRects.panHint, '操作提示开关应注册');
  assert.ok(!h.ui._playerSettingRects.vibration, 'v0.51 起不再注册振动开关');
});

test('点击设置开关切换状态、写 toast 并立即存档', () => {
  const h = makeHarness();
  h.ui.panel = 'player';
  h.redraw();
  const rect = h.ui._playerSettingRects.panHint;
  assert.equal(h.state.settings.panHint, true, '默认开启');
  h.tap(rect.x + 8, rect.y + 8);
  assert.equal(h.state.settings.panHint, false, '点击后关闭');
  assert.match(String(h.ui.toast?.text || ''), /关闭/, '给出设置反馈');

  const reloaded = new GameState(); // 不清档，直接读回刚保存的设置
  reloaded.init();
  assert.equal(reloaded.settings.panHint, false, '设置随存档往返保留');
});

test('关闭按钮与模态外遮罩都能关闭玩家面板', () => {
  const h = makeHarness();
  h.ui.panel = 'player';
  h.redraw();
  const close = h.ui._modalClose;
  h.tap(close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, null, '关闭按钮生效');

  h.ui.panel = 'player';
  h.redraw();
  h.tap(5, 5); // 模态矩形外的遮罩
  assert.equal(h.ui.panel, null, '点遮罩也能关闭');
});

test('长按住房不会进入重摆（v0.35 固定建筑约束保持）', () => {
  const h = makeHarness();
  const p = houseDesignPoint();
  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    h.fire('touchstart', p.x, p.y);
    fake += 2600;
    h.fire('touchmove', p.x + 20, p.y + 20);
    assert.ok(!h.ui._longPress, '住房起手不写长按进度');
    assert.ok(!h.ui._reposition, '住房仍不可拿起');
  } finally {
    Date.now = realNow;
  }
});

test('v0.51：振动反馈完全移除，设置项与方法都不再存在', () => {
  const h = makeHarness();
  const calls = [];
  const hadWx = typeof globalThis.wx !== 'undefined';
  const prevWx = globalThis.wx;
  globalThis.wx = { vibrateShort: (opts) => calls.push(opts) };
  try {
    assert.equal(typeof h.input._vibrate, 'undefined', '_vibrate 方法已删除');
    assert.ok(!('vibration' in h.state.settings), 'settings 不再含 vibration');
    assert.equal(h.state.setSetting('vibration', false).ok, false, '旧设置项一律拒绝');
    assert.equal(calls.length, 0, '不会调用 wx.vibrateShort');
  } finally {
    if (hadWx) globalThis.wx = prevWx; else delete globalThis.wx;
  }
});

test('操作提示关闭后主渲染不再调用拖动提示绘制', () => {
  const h = makeHarness();
  let calls = 0;
  const original = h.renderer._drawPanHint.bind(h.renderer);
  h.renderer._drawPanHint = (...args) => { calls += 1; return original(...args); };
  h.redraw();
  assert.equal(calls, 1, '默认开启时会绘制拖动提示');
  h.state.setSetting('panHint', false);
  h.redraw();
  assert.equal(calls, 1, '关闭后不再绘制拖动提示');
});
