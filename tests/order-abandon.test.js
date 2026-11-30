/**
 * 订单放弃与空池定时刷新（v0.10）自动化测试
 *
 * 运行：node --test tests/order-abandon.test.js
 * 覆盖：放弃不扣资源/不给奖励、不补位、仅池空启动倒计时、
 *       到期整批刷新、升级立即刷新、存档与离线到期、UI 放弃热区与倒计时文案。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

// ============ Node 环境 polyfill ============
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 记录 fillText 文本的 mock 上下文，便于断言面板文案 */
function createTextCtx(texts) {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop === 'fillText' || prop === 'strokeText') return (t) => texts.push(String(t));
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

function makeGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  // v0.63：订单通用口径在 Demo 完成后验证；Demo 期间的锁定由独立专项覆盖
  g.demo.completed = true;
  g._orderCursor = 0;
  g._refreshOrders();
  return g;
}

/** 将逻辑时间快进 sec 秒（保留原 now 绑定） */
function fastForward(g, sec) {
  const realNow = g.now;
  g.now = () => realNow.call(g) + sec;
}

function makeUi(panel = 'orders') {
  return {
    panel, selectedTile: null, toast: null, time: 0, fx: [],
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _orderAbandonRects: {},
    _recipeRects: {}, _modalClose: null, _modalRect: null, _welcomeBtn: null,
    _orderPreviewRect: null, _toastRect: null, _systemButtonRects: {},
    _placedBuildingRects: {}, _shopItemRects: {}, _shopCategoryRects: {},
    shopCategory: 'breeding',
  };
}

// ============ 逻辑层 ============
test('放弃订单：不扣道具、不给奖励、不推进 Demo，仅从活跃列表移除', () => {
  const g = makeGame();
  const id = g.player.activeOrders[0];
  const gold = g.player.gold, exp = g.player.totalExp;
  const wheat = g.player.getGood('wheat');
  const step = g.getDemoView().step;

  const r = g.abandonOrder(id);
  assert.equal(r.ok, true);
  assert.ok(!g.player.activeOrders.includes(id), '订单应被放弃');
  assert.equal(g.player.gold, gold, '放弃不应给金币');
  assert.equal(g.player.totalExp, exp, '放弃不应给经验');
  assert.equal(g.player.getGood('wheat'), wheat, '放弃不应扣道具');
  assert.equal(g.getDemoView().step, step, '放弃不应推进 Demo 步骤');
  assert.equal(r.ok && g.abandonOrder(id).ok, false, '重复放弃应失败');
});

test('尚有订单时：放弃或交付都不补位，也不启动刷新倒计时', () => {
  const g = makeGame();
  assert.equal(g.player.activeOrders.length, 3, '1 级初始应有 o0/o1/o2 三张订单');
  g.abandonOrder('o0');
  assert.equal(g.player.activeOrders.length, 2, '不补位');
  assert.equal(g.orderRefreshAt, 0, '池未空不启动倒计时');
  assert.equal(g.getOrderRefreshView().refreshing, false);

  g.player.addGood('wheat', 10);
  assert.equal(g.completeOrder('o1').ok, true);
  assert.equal(g.player.activeOrders.length, 1, '交付后不补位');
  assert.equal(g.orderRefreshAt, 0, '尚有 o2 时不启动倒计时');
  assert.equal(g.abandonOrder('o2').ok, true);
  assert.equal(g.player.activeOrders.length, 0, '最后一张放弃后池空');
  assert.ok(g.orderRefreshAt > 0, '池空才启动倒计时');
});

test('空池倒计时：倒计时内不刷新，到期后整批刷新并取消等待', () => {
  const g = makeGame();
  const total = getGameConfig().economy.orderRefreshSeconds;
  for (const id of [...g.player.activeOrders]) g.abandonOrder(id);

  const view = g.getOrderRefreshView();
  assert.equal(view.refreshing, true);
  assert.equal(view.total, total);
  assert.equal(view.remaining, total, '刚清空应为完整倒计时');

  fastForward(g, 5);
  assert.equal(g.tick(), false, '倒计时内不应刷新');
  assert.equal(g.player.activeOrders.length, 0);

  fastForward(g, total); // 累计已越过刷新点
  assert.equal(g.tick(), true, '到期应刷新');
  assert.equal(g.player.activeOrders.length, 2, 'Demo 订单被放弃后，整批刷新只补当前等级 2 张常规订单');
  assert.equal(g.orderRefreshAt, 0, '刷新后应取消倒计时');
  assert.equal(g.getOrderRefreshView().refreshing, false);
});

test('刷新按游标轮转批次；升级会立即整批刷新并取消空池倒计时', () => {
  const g = makeGame();
  g.player.totalExp = 500;
  g._lastLevel = 5;
  g._refreshOrders();
  const firstBatch = [...g.player.activeOrders];
  assert.equal(firstBatch.length, 3, 'Demo 初始订单 + 常规 2 张，面板保持 3 槽');

  for (const id of [...g.player.activeOrders]) g.abandonOrder(id);
  assert.equal(g.tick(), false);
  fastForward(g, 60);
  assert.equal(g.tick(), true);
  const secondBatch = [...g.player.activeOrders];
  assert.equal(secondBatch.length, 3, 'Demo 订单被放弃后不再回填');
  assert.notDeepEqual(secondBatch, firstBatch, '整批刷新应轮转到不同组合');

  // 空池倒计时中升级 → 立即刷新，不等倒计时（500 已是 5 级，需把游标退回 4 级模拟升级）
  for (const id of [...g.player.activeOrders]) g.abandonOrder(id);
  assert.ok(g.orderRefreshAt > 0);
  g._lastLevel = 4;
  g.player.addGood('wheat', 10);
  g._notify();
  assert.equal(g.player.activeOrders.length, 3, '升级应立即整批刷新（Demo 订单已放弃）');
  assert.equal(g.orderRefreshAt, 0, '升级刷新应取消倒计时');
});

test('tick 秒级节流：同一秒内重复调用不会重复通知', () => {
  const g = makeGame();
  let notified = 0;
  g.onChange(() => { notified++; });
  assert.equal(g.tick(), false);
  const after = notified;
  assert.equal(g.tick(), false);
  assert.equal(notified, after, '同一秒内不应重复通知');
});

test('存档：空池倒计时随存档持久化，离线到期后读档立即刷新', () => {
  const g = makeGame();
  for (const id of [...g.player.activeOrders]) g.abandonOrder(id);
  const refreshAt = g.orderRefreshAt;
  g.save();

  const key = 'happyfarm_save_v1';
  const restored = new GameState();
  restored.init();
  assert.equal(restored.orderRefreshAt, refreshAt, '倒计时终点应写入存档');
  assert.equal(restored.player.activeOrders.length, 0, '空池状态应恢复');

  // 模拟离线期间倒计时已过
  const raw = JSON.parse(localStorage.getItem(key));
  raw.demo.orderRefreshAt = Math.floor(Date.now() / 1000) - 10;
  localStorage.setItem(key, JSON.stringify(raw));
  const afterOffline = new GameState();
  afterOffline.init();
  assert.equal(afterOffline.player.activeOrders.length, 2, '读档时应补刷新出订单');
  assert.equal(afterOffline.orderRefreshAt, 0);
});

// ============ UI 层 ============
test('订单面板：每张卡片有放弃热区（≥44px），点击即放弃', () => {
  const g = makeGame();
  const texts = [];
  const ctx = createTextCtx(texts);
  const ui = makeUi('orders');
  const renderer = new RenderSystem(ctx, 400, 720);
  const input = new InputSystem(g, renderer, ui);
  renderer.render(g, ui);

  const ids = Object.keys(ui._orderAbandonRects);
  assert.equal(ids.length, g.player.activeOrders.length, '每张订单卡片都应有放弃按钮');
  for (const rect of Object.values(ui._orderAbandonRects)) {
    assert.ok(rect.w >= 44 && rect.h >= 44, '放弃按钮热区应不小于 44px');
  }
  // 放弃热区与交付热区不得重叠
  for (const id of ids) {
    const a = ui._orderAbandonRects[id], d = ui._orderRects[id];
    if (!d) continue;
    assert.ok(a.x >= d.x + d.w, '放弃按钮应在交付按钮右侧且不重叠');
  }

  const target = ids[0];
  const rect = ui._orderAbandonRects[target];
  input.handleTap(rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.ok(!g.player.activeOrders.includes(target), '点击放弃应移出订单');
  assert.match(ui.toast?.text || '', /已放弃/, '应给出放弃反馈');
});

test('面板与场景提示：空池显示秒数倒计时，订单板徽标同步', () => {
  const g = makeGame();
  for (const id of [...g.player.activeOrders]) g.abandonOrder(id);
  const texts = [];
  const ctx = createTextCtx(texts);
  const ui = makeUi('orders');
  const renderer = new RenderSystem(ctx, 400, 720);
  renderer.render(g, ui);

  assert.ok(texts.some(t => /新订单 \d+s 后送达/.test(t)), '空池面板应显示倒计时文案');
  assert.ok(texts.some(t => /全部完成或放弃后 \d+s 刷新订单/.test(t)), '面板应说明刷新规则');

  ui.panel = null;
  texts.length = 0;
  renderer.render(g, ui);
  assert.ok(texts.some(t => /^\d+s$/.test(t)), '场景订单板徽标应显示刷新秒数');
});
