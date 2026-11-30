/**
 * v0.63 订单锁定专项（v0.69 解锁点提前到 Demo 鸡蛋订单交付后）
 *
 * 覆盖：交付前唯一订单、升级/倒计时不刷新、禁止放弃、面板灰显、旧档收敛，
 *       交付 Demo 鸡蛋订单后（Demo 仍剩社交三步）恢复正常轮转/刷新/放弃。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';

const DESIGN_W = 400, DESIGN_H = 720;
const SAVE_KEY = 'happyfarm_save_v1';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function makeCtx() {
  const texts = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop === 'fillText') return (t) => texts.push(String(t));
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return { ctx, texts };
}

function freshGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  return g;
}

function makeHarness() {
  const { ctx, texts } = makeCtx();
  const state = freshGame();
  const renderer = new RenderSystem(ctx, DESIGN_W, DESIGN_H);
  const ui = {
    panel: null, selectedTile: null, selectedHabitat: null, toast: null, fx: [], time: 0,
    shopCategory: 'production', placement: null, _reposition: null,
    _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => { texts.length = 0; renderer.render(state, ui); };
  redraw();
  return { state, renderer, ui, input, texts, redraw };
}

test('v0.63/v0.69：Demo 鸡蛋订单交付前，订单板只有初始鸡蛋订单 o0', () => {
  const g = freshGame();
  assert.equal(g.isDemoOrderLocked(), true);
  assert.deepEqual(g.player.activeOrders, ['o0']);
  const views = g.getOrderViews();
  assert.equal(views.length, 1);
  assert.deepEqual(views[0].require, { egg: 2 });
  assert.equal(g.orderRefreshAt, 0);
});

test('v0.63/v0.69：鸡蛋订单交付前，升级与手动刷新都不会变更订单', () => {
  const g = freshGame();
  g.player.addExp(500);
  g._lastLevel = g.player.level;
  g._refreshOrders();
  assert.deepEqual(g.player.activeOrders, ['o0'], '升级补单被锁定');
  assert.equal(g.orderRefreshAt, 0);
});

test('v0.63/v0.69：鸡蛋订单交付前，空池倒计时到期也不刷新', () => {
  const g = freshGame();
  g.orderRefreshAt = g.now() - 1;
  assert.equal(g._checkOrderRefresh(), false);
  assert.deepEqual(g.player.activeOrders, ['o0']);
  assert.equal(g.tick(), false);
  assert.deepEqual(g.player.activeOrders, ['o0']);
});

test('v0.63/v0.69：鸡蛋订单交付前放弃被拒绝且订单仍在板上', () => {
  const g = freshGame();
  const r = g.abandonOrder('o0');
  assert.equal(r.ok, false);
  assert.match(r.msg, /Demo 鸡蛋订单交付前/);
  assert.deepEqual(g.player.activeOrders, ['o0']);
});

test('v0.63/v0.69：鸡蛋订单交付前，面板放弃按钮灰显且显示锁定文案', () => {
  const h = makeHarness();
  h.ui.panel = 'orders';
  h.redraw();
  assert.ok(h.texts.some(t => t.includes('交付 Demo 鸡蛋订单前')));
  assert.deepEqual(Object.keys(h.ui._orderAbandonRects), []);
  const before = [...h.state.player.activeOrders];
  h.input.handleTap(300, 200);
  assert.deepEqual(h.state.player.activeOrders, before, '灰显位置点击不放弃订单');
});

test('v0.63/v0.69：旧档多订单且鸡蛋订单未交付时读档收敛为唯一 o0', () => {
  const g = freshGame();
  SaveSystem.save(g);
  const payload = JSON.parse(localStorage.getItem(SAVE_KEY));
  payload.player.activeOrders = ['o1', 'o2', 'o6'];
  payload.demo.completed = false;
  localStorage.setItem(SAVE_KEY, JSON.stringify(payload));

  const restored = new GameState();
  restored.init();
  assert.deepEqual(restored.player.activeOrders, ['o0']);
  assert.equal(restored.orderRefreshAt, 0);
});

test('v0.69：交付 Demo 鸡蛋订单后即解锁，社交三步期间订单正常化', () => {
  const h = makeHarness();
  const g = h.state;
  g.demo.step = 11; // 直接站到 Demo 的交付鸡蛋订单步骤
  assert.equal(g.isDemoOrderLocked(), true, '交付前仍锁定');
  g.player.addGood('egg', 2);
  assert.equal(g.completeOrder('o0').ok, true);

  assert.equal(g.demo.completed, false, 'Demo 还没走完摩若三步');
  assert.equal(g.getDemoView().step, 12, 'STEP11 已完成');
  assert.equal(g.isDemoOrderLocked(), false, '鸡蛋订单交付即解锁，不再等 Demo 通关');
  assert.equal(g.player.activeOrders.length, 3, 'STEP11 奖励升级触发常规三单刷新');
  assert.ok(!g.player.activeOrders.includes('o0'), 'o0 不再强制留在板上');
  assert.equal(g.abandonOrder(g.player.activeOrders[0]).ok, true, '解锁后可放弃');

  h.ui.panel = 'orders';
  h.redraw();
  assert.equal(Object.keys(h.ui._orderAbandonRects).length, 2);
  assert.ok(!h.texts.some(t => t.includes('交付 Demo 鸡蛋订单前')), '锁定文案消失');

  // 不触发升级时走常规空池倒计时，验证解锁后不再回填 o0
  const g2 = freshGame();
  g2.demo.step = 11;
  g2.player.totalExp = 5000;
  g2._lastLevel = g2.player.level;
  g2.player.addGood('egg', 2);
  assert.equal(g2.completeOrder('o0').ok, true);
  assert.equal(g2.isDemoOrderLocked(), false);
  assert.deepEqual(g2.player.activeOrders, [], '交付后不回填 o0');
  assert.ok(g2.orderRefreshAt > g2.now(), '启动常规刷新倒计时');
  g2.orderRefreshAt = g2.now() - 1;
  assert.equal(g2._checkOrderRefresh(), true);
  assert.equal(g2.player.activeOrders.length, 3, '到期后恢复常规三单轮转');
  assert.ok(!g2.player.activeOrders.includes('o0'));
});
