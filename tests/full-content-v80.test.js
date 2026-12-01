/**
 * v0.80 数值设计全量内容落地专项测试
 *
 * 覆盖：120 订单 / 5 动物 / 8 出售渠道 / 繁华度 / 120 成就 / 4 组图鉴 / 3 级自动化
 * 运行：node --test tests/full-content-v80.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import {
  getCrops, getRecipes, getOrders, getLevels, getAnimals, getShopItems, getGoods,
  getSaleChannels, getAchievements, getCodexGroups, getAutomationLevels, getGameConfig,
} from '../src/data/ConfigLoader.js';
import Analytics from '../src/services/AnalyticsService.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};
function freshGame() { SaveSystem.clear(); return new GameState().init(); }
function makeCtx() {
  const base = {
    save() {}, restore() {}, setTransform() {}, scale() {},
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
  };
  return new Proxy(base, { get(t, p) { return p in t ? t[p] : () => {}; }, set(t, p, v) { t[p] = v; return true; } });
}
function harness() {
  const state = freshGame();
  const renderer = new RenderSystem(makeCtx(), 400, 720);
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
  return { state, renderer, ui, input, redraw };
}
const tap = (h, rect) => h.input.handleTap(rect.x + 10, rect.y + 10);

// ============ 配置规模 ============

test('v0.80：内容规模对齐设计——10 作物 / 35 配方 / 120 订单 / 5 动物 / 60 级', () => {
  assert.equal(Object.keys(getCrops()).length, 10);
  assert.equal(Object.keys(getRecipes()).length, 35);
  assert.equal(getLevels().length, 60);
  assert.equal(Object.keys(getAnimals()).length, 5);
  assert.deepEqual(Object.keys(getAnimals()), ['chicken', 'cow', 'sheep', 'bee', 'silkworm']);
  const orders = getOrders();
  assert.equal(orders.length, 120);
  assert.equal(new Set(orders.map(o => o.id)).size, 120, '订单 ID 必须唯一');
  assert.equal(orders.at(-1).id, 'o119');
  assert.ok(orders.every(o => o.unlockLevel >= 1 && o.unlockLevel <= 60));
  assert.ok(orders.every(o => Object.keys(o.require).every(id => getGoods()[id])), '订单需求必须都是已登记道具');
  assert.equal(getOrders()[0].demoInitial, true, 'Demo 初始订单口径不变');
  assert.equal(getShopItems().bee.effect, 'animal');
  assert.equal(getShopItems().apiary.shelterFor, 'bee');
  assert.equal(getShopItems().silkwormHouse.shelterFor, 'silkworm');
  assert.ok(getShopItems().auctionHouse && getShopItems().landmark, '固定价高级设施与地标已落地');
});

test('v0.80：8 渠道 / 120 成就 / 4 组图鉴 / 3 级自动化，规模与分类自洽', () => {
  assert.equal(getSaleChannels().length, 8);
  assert.deepEqual(getSaleChannels().map(c => c.id),
    ['orders', 'stall', 'peddler', 'market', 'autoShelf', 'contract', 'auction', 'industrialPark']);
  const ach = getAchievements();
  assert.equal(ach.length, 120);
  assert.equal(new Set(ach.map(a => a.id)).size, 120);
  const counts = {};
  for (const a of ach) counts[a.category] = (counts[a.category] || 0) + 1;
  assert.deepEqual(counts, { craft: 40, collect: 25, business: 25, prosperity: 20, social: 10 });
  assert.deepEqual(getCodexGroups().map(g => g.items.length), [10, 35, 11, 21]);
  assert.equal(getAutomationLevels().length, 3);
  assert.deepEqual(getAutomationLevels().map(a => a.unlockLevel), [15, 25, 40]);
});

// ============ 出售渠道 ============

test('v0.80：渠道等级/建筑/限额三重灰显，出售按固定参考价×渠道倍率结算', () => {
  const g = freshGame();
  let views = g.getBusinessViews();
  assert.equal(views.find(v => v.id === 'orders').available, true);
  assert.match(views.find(v => v.id === 'peddler').reason, /6 级/);
  assert.match(views.find(v => v.id === 'auction').reason, /35 级/);

  g.player.totalExp = 40000; // 40 级：等级门槛全开，但建筑门槛仍在
  views = g.getBusinessViews();
  assert.match(views.find(v => v.id === 'peddler').reason, /商贸站/);
  assert.match(views.find(v => v.id === 'auction').reason, /拍卖行/);

  g.player.addGood('wheat', 5);
  const before = g.player.gold;
  const r = g.sellToChannel('orders', 'wheat', 2);
  assert.equal(r.ok, true);
  assert.equal(r.gold, 6, '小麦参考价 3 × 订单倍率 1.0 × 2');
  assert.equal(g.player.gold, before + 6);
  assert.equal(g.player.getGood('wheat'), 3);
  assert.equal(g.business.stats['channel:orders'], 1);
  assert.equal(g.business.daily.counts.orders, 1);
  assert.equal(g.business.stats.goldEarned, 6);

  // 每日 10 次上限（已用 1 次，再卖 9 次用满）
  g.player.addGood('wheat', 20);
  for (let i = 0; i < 9; i++) assert.equal(g.sellToChannel('orders', 'wheat', 1).ok, true);
  assert.equal(g.getBusinessViews().find(v => v.id === 'orders').available, false);
  assert.match(g.sellToChannel('orders', 'wheat', 1).msg, /今日次数已用完/);
});

test('v0.80：拍卖/产业园只收顶级品，建筑落地后解锁且倍率生效', () => {
  const g = freshGame();
  g.player.totalExp = 50000;
  g.player.gold = 10000;
  assert.equal(g.placeBuilding('auctionHouse', 220, 300).ok, true);
  assert.equal(g.getBusinessViews().find(v => v.id === 'auction').available, true);
  g.player.addGood('wheat', 3);
  assert.match(g.sellToChannel('auction', 'wheat', 1).msg, /只收顶级加工品/);
  g.player.addGood('latte', 1);
  const before = g.player.gold;
  const r = g.sellToChannel('auction', 'latte', 1);
  assert.equal(r.ok, true);
  assert.equal(r.gold, Math.round(1680 * 1.75), '顶级品拿铁按 1.75 倍成交');
  assert.equal(g.player.gold, before + r.gold);
});

// ============ 繁华度 ============

test('v0.80：繁华度公式=建筑×2+装饰×1+设施×3+自动化×5+渠道×4', () => {
  const g = freshGame();
  const base = g.getProsperityView();
  assert.equal(base.parts.length, 5);
  assert.equal(base.total, base.parts.reduce((s, p) => s + p.score, 0));
  assert.equal(base.automation, 0);

  g.player.gold = 20000;
  g.player.totalExp = 50000; // 50 级，渠道按等级全开
  assert.equal(g.placeBuilding('flowerbed', 220, 300).ok, true);
  const after = g.getProsperityView();
  assert.equal(after.buildings, base.buildings + 1);
  assert.equal(after.decorations, base.decorations + 1);
  assert.equal(after.total, after.parts.reduce((s, p) => s + p.score, 0));
  assert.equal(after.parts.find(p => p.id === 'decoration').score, after.decorations * 1);
  assert.equal(after.parts.find(p => p.id === 'channel').score, after.channels * 4);
  assert.ok(after.channels >= 6);
});

// ============ 成就 / 图鉴 / 自动化 ============

test('v0.80：成就按统计进度领取，奖励只发一次并写入统计', () => {
  const g = freshGame();
  const target = getAchievements().find(a => a.stat === 'craft:flour');
  let view = g.getAchievementViews().find(a => a.id === target.id);
  assert.equal(view.progress, 0);
  assert.equal(view.claimable, false);
  assert.match(g.claimAchievement(target.id).msg, /尚未达成/);

  g.bumpStat('craft:flour', 1);
  view = g.getAchievementViews().find(a => a.id === target.id);
  assert.equal(view.progress, 1);
  assert.equal(view.claimable, true);
  const before = g.player.gold;
  const r = g.claimAchievement(target.id);
  assert.equal(r.ok, true);
  assert.equal(g.player.gold, before + target.reward.gold);
  assert.equal(g.getAchievementViews().find(a => a.id === target.id).claimed, true);
  assert.match(g.claimAchievement(target.id).msg, /已领取/);
});

test('v0.80：图鉴发现全组后可领奖；自动化购买计入繁华度并持久化', () => {
  const g = freshGame();
  const crops = getCodexGroups().find(x => x.id === 'crop');
  for (const id of crops.items) g.discoverGood(id);
  assert.equal(g.business.stats['codexGroup:crop'], 1);
  const cropView = g.getCodexViews().find(x => x.id === 'crop');
  assert.equal(cropView.found, 10);
  assert.equal(cropView.complete, true);
  const goldBefore = g.player.gold;
  assert.equal(g.claimCodexGroup('crop').ok, true);
  assert.equal(g.player.gold, goldBefore + cropView.rewardGold);
  assert.equal(g.claimCodexGroup('crop').ok, false);

  g.player.totalExp = 10000; // 15 级
  g.player.gold = 10000;
  const beforeProsperity = g.getProsperityView().total;
  const beforeGold = g.player.gold;
  assert.equal(g.upgradeAutomation('autoWater').ok, true);
  assert.equal(g.player.gold, beforeGold - 1500);
  assert.equal(g.getProsperityView().total, beforeProsperity + 5);
  assert.equal(g.getAutomationViews().find(a => a.id === 'autoWater').owned, true);

  const craftAch = getAchievements().find(a => a.stat === 'craft:flour');
  g.bumpStat('craft:flour', 1);
  assert.equal(g.claimAchievement(craftAch.id).ok, true);

  g.save();
  const restored = new GameState().init();
  assert.equal(restored.getAutomationViews().find(a => a.id === 'autoWater').owned, true);
  assert.equal(restored.getAchievementViews().find(a => a.stat === 'craft:flour').claimed, true);
  assert.equal(restored.getCodexViews().find(x => x.id === 'crop').claimed, true);
  assert.equal(restored.business.stats['channel:orders'] || 0, 0);
});

test('v0.80：新增埋点进入白名单并可被本地队列记录', () => {
  Analytics.reset();
  for (const event of ['channel_sell', 'achievement_claim', 'codex_claim', 'automation_upgrade']) {
    assert.equal(Analytics.track(event, { note: 'v80' }), true, `${event} 应在白名单中`);
  }
  assert.deepEqual(Analytics.drain().map(e => e.event),
    ['channel_sell', 'achievement_claim', 'codex_claim', 'automation_upgrade']);
  Analytics.reset();
});

// ============ UI 路由 ============

test('v0.80：左下角经营按钮 → 五标签面板 → 出售弹窗 → 快捷出售全链路', () => {
  Analytics.reset();
  const h = harness();
  const btn = h.ui._systemButtonRects.business;
  assert.ok(btn, '经营按钮热区应注册');
  const btnCfg = getGameConfig().layout.systemButtons.business;
  assert.deepEqual([btnCfg.id, btnCfg.x, btnCfg.w, btnCfg.h], ['business', 240, 68, 72]);

  tap(h, btn);
  h.redraw();
  assert.equal(h.ui.panel, 'business');
  assert.equal(h.ui.businessTab, 'channels');
  assert.equal(Object.keys(h.ui._businessRects).filter(k => k.startsWith('tab:')).length, 5);

  tap(h, h.ui._businessRects['tab:achievements']);
  h.redraw();
  assert.equal(h.ui.businessTab, 'achievements');
  const inModal = (rects) => Object.values(rects).every(r =>
    r.x >= h.ui._modalRect.x && r.x + r.w <= h.ui._modalRect.x + h.ui._modalRect.w
    && r.y >= h.ui._modalRect.y && r.y + r.h <= h.ui._modalRect.y + h.ui._modalRect.h);
  assert.equal(inModal(h.ui._businessRects), true, '所有热区必须落在经营弹窗内');
  assert.ok(Object.keys(h.ui._businessRects).some(k => k.startsWith('cat:')));

  tap(h, h.ui._businessRects['tab:codex']);
  h.redraw();
  assert.equal(h.ui.businessTab, 'codex');
  assert.equal(Object.keys(h.ui._businessRects).filter(k => k.startsWith('codex:')).length, 4);

  tap(h, h.ui._businessRects['tab:automation']);
  h.redraw();
  assert.equal(h.ui.businessTab, 'automation');
  assert.equal(Object.keys(h.ui._businessRects).filter(k => k.startsWith('auto:')).length, 0, '1 级时自动化全灰显');

  tap(h, h.ui._businessRects['tab:channels']);
  h.redraw();
  tap(h, h.ui._businessRects['sell:orders']);
  assert.equal(h.ui.panel, 'businessSell');
  h.state.player.addGood('wheat', 3);
  h.redraw();
  const goldBefore = h.state.player.gold;
  assert.ok(h.ui._businessSellRects.wheat, '库存小麦应出现在出售列表');
  tap(h, h.ui._businessSellRects.wheat);
  assert.equal(h.state.player.gold, goldBefore + 3);
  Analytics.reset();
});
