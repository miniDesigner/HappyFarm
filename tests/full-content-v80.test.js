/**
 * v0.80 数值设计全量内容落地 + v0.82 功能建筑化专项测试
 *
 * 覆盖：120 订单 / 5 动物 / 8 渠道 / 繁华度 / 120 成就 / 4 组图鉴 / 10 栋功能建筑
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
  getSaleChannels, getAchievements, getCodexGroups, getGameConfig,
  getFeatureBuildings, getFeatureBuilding, getChannelBuilding,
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
/** 功能建筑热区是世界坐标，先逆变换到设计坐标再模拟点击 */
const tapWorld = (h, rect) => {
  const p = h.renderer.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.input.handleTap(p.x, p.y);
};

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

test('v0.82：8 渠道 / 120 成就 / 4 组图鉴 / 10 栋功能建筑，规模与分类自洽', () => {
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
  // v0.82：功能建筑化——邮报亭 + 6 渠道建筑 + 繁华/成就/图鉴各一栋
  const fbs = getFeatureBuildings();
  assert.equal(fbs.length, 10);
  assert.equal(new Set(fbs.map(b => b.id)).size, 10);
  assert.deepEqual(fbs.filter(b => b.kind === 'channel').map(b => b.channelId),
    ['peddler', 'market', 'contract', 'auction', 'autoShelf', 'industrialPark']);
  assert.deepEqual(fbs.filter(b => b.kind !== 'channel').map(b => b.kind),
    ['newspaper', 'prosperity', 'achievement', 'codex']);
  assert.equal(getFeatureBuilding('fbPost').name, '邮报亭');
  assert.equal(getChannelBuilding('auction').id, 'fbAuction');
  assert.equal(getChannelBuilding('orders'), null, '订单板已是场景建筑，不重复建楼');
  assert.ok(ach.every(a => a.stat !== 'automationTotal'), '自动化成就已移除');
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

test('v0.82：繁华度公式=建筑×2+装饰×1+设施×3+渠道×4（无自动化项）', () => {
  const g = freshGame();
  const base = g.getProsperityView();
  assert.equal(base.parts.length, 4);
  assert.equal(base.total, base.parts.reduce((s, p) => s + p.score, 0));
  assert.equal(base.automation, undefined, '繁华度不再暴露自动化字段');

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

test('v0.80：图鉴发现全组后可领奖，成就与存档状态往返一致', () => {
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

  const craftAch = getAchievements().find(a => a.stat === 'craft:flour');
  g.bumpStat('craft:flour', 1);
  assert.equal(g.claimAchievement(craftAch.id).ok, true);

  g.save();
  const restored = new GameState().init();
  assert.equal(restored.getAchievementViews().find(a => a.stat === 'craft:flour').claimed, true);
  assert.equal(restored.getCodexViews().find(x => x.id === 'crop').claimed, true);
  assert.equal(restored.business.stats['channel:orders'] || 0, 0);
});

test('v0.80：新增埋点进入白名单并可被本地队列记录', () => {
  Analytics.reset();
  for (const event of ['channel_sell', 'achievement_claim', 'codex_claim']) {
    assert.equal(Analytics.track(event, { note: 'v80' }), true, `${event} 应在白名单中`);
  }
  assert.equal(Analytics.track('automation_upgrade', {}), false, '自动化埋点已随玩法移除');
  assert.deepEqual(Analytics.drain().map(e => e.event),
    ['channel_sell', 'achievement_claim', 'codex_claim']);
  Analytics.reset();
});

// ============ UI 路由 ============

test('v0.82：系统按钮仅商店/好友；10 栋功能建筑解锁态与点击路由全链路', () => {
  Analytics.reset();
  const h = harness();
  assert.deepEqual(Object.keys(h.ui._systemButtonRects).sort(), ['friends', 'shop']);
  assert.deepEqual(Object.keys(getGameConfig().layout.systemButtons).sort(), ['friends', 'shop']);

  const fbs = h.ui._featureBuildingRects;
  assert.equal(Object.keys(fbs).length, 10, '10 栋功能建筑均注册热区');
  assert.equal(fbs.fbPost.unlocked, true, '邮报亭 1 级解锁');
  assert.equal(fbs.fbProsperity.unlocked, true);
  assert.equal(fbs.fbAchievement.unlocked, true);
  assert.equal(fbs.fbCodex.unlocked, true);
  assert.equal(fbs.fbPeddler.unlocked, false, '商贩车需 6 级');
  assert.match(fbs.fbPeddler.reason, /6 级/);

  // v0.83：未解锁建筑照常开面板，面板内容区改为锁定态（🔒 + N 级解锁），不再只弹 toast
  tapWorld(h, fbs.fbPeddler);
  assert.equal(h.ui.panel, 'businessSell', '未解锁渠道建筑也打开对应面板');
  assert.equal(h.ui.businessSellChannel, 'peddler');
  assert.equal(h.ui.featureLocked?.id, 'fbPeddler');
  assert.equal(h.ui.featureLocked?.unlockLevel, 6);
  assert.equal(h.ui.featureLocked?.name, '商贩车');
  assert.match(h.ui.featureLocked?.reason || '', /6 级/);
  assert.equal(h.ui.toast, null, '不再只弹 toast 拦截');
  h.redraw();
  assert.equal(Object.keys(h.ui._businessSellRects).length, 0, '锁定态下不注册任何出售热区');
  h.input._closeTopPanel();
  assert.equal(h.ui.panel, null);
  assert.equal(h.ui.featureLocked, null, '关闭面板清除锁定态');

  // 三栋功能馆各自直开对应面板，且标签栏已移除
  const inModal = (rects) => Object.values(rects).every(r =>
    r.x >= h.ui._modalRect.x && r.x + r.w <= h.ui._modalRect.x + h.ui._modalRect.w
    && r.y >= h.ui._modalRect.y && r.y + r.h <= h.ui._modalRect.y + h.ui._modalRect.h);
  tapWorld(h, fbs.fbProsperity);
  assert.equal(h.ui.panel, 'business');
  assert.equal(h.ui.businessTab, 'prosperity');
  h.redraw();
  assert.equal(Object.keys(h.ui._businessRects).filter(k => k.startsWith('tab:')).length, 0, '标签栏已移除');
  assert.equal(inModal(h.ui._businessRects), true, '所有热区必须落在弹窗内');

  h.ui.panel = null;
  tapWorld(h, fbs.fbAchievement);
  assert.equal(h.ui.businessTab, 'achievements');
  h.redraw();
  assert.ok(Object.keys(h.ui._businessRects).some(k => k.startsWith('cat:')));

  h.ui.panel = null;
  tapWorld(h, fbs.fbCodex);
  assert.equal(h.ui.businessTab, 'codex');
  h.redraw();
  assert.equal(Object.keys(h.ui._businessRects).filter(k => k.startsWith('codex:')).length, 4);

  // 渠道建筑：等级达标但缺建筑时仍灰显，落地拍卖行后解锁并直出售卖弹窗
  h.ui.panel = null;
  h.state.player.totalExp = 50000;
  h.state.player.gold = 20000;
  h.redraw();
  assert.equal(h.ui._featureBuildingRects.fbAuction.unlocked, false);
  assert.match(h.ui._featureBuildingRects.fbAuction.reason, /拍卖行/);
  assert.equal(h.state.placeBuilding('auctionHouse', 220, 300).ok, true);
  h.redraw();
  assert.equal(h.ui._featureBuildingRects.fbAuction.unlocked, true);

  tapWorld(h, h.ui._featureBuildingRects.fbAuction);
  assert.equal(h.ui.panel, 'businessSell');
  assert.equal(h.ui.businessSellChannel, 'auction');
  h.state.player.addGood('latte', 1);
  h.redraw();
  const goldBefore = h.state.player.gold;
  assert.ok(h.ui._businessSellRects.latte, '顶级品拿铁应出现在出售列表');
  tap(h, h.ui._businessSellRects.latte);
  assert.equal(h.state.player.gold, goldBefore + Math.round(1680 * 1.75));
  Analytics.reset();
});
