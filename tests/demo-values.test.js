/**
 * v0.60 十一步 Demo 数值与可达性专项（v0.64 拓展为十四步）
 *
 * 覆盖：14 步目标/奖励集中在 GAME.demo.steps、STEP2 升级解锁+玉米道具奖励、
 *       鸡舍→小鸡×2→饲料厂→田地→玉米→鸡饲料→喂鸡→收蛋→鸡蛋订单全链路、
 *       STEP12 摩若来信 / STEP13 参观摩若 / STEP14 摊位买小麦与玉米（v0.67 移除种子道具）、
 *       奖励只发一次、旧档 flags→counters 迁移不补发、HUD 量化进度、田地改名。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getDemoSteps, getDemoStep, getGameConfig, getShopItem } from '../src/data/ConfigLoader.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function freshGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  return g;
}

function makeCtx() {
  const texts = [];
  const base = {
    setTransform() {}, scale() {}, save() {}, restore() {},
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
    fillText(t) { texts.push(String(t)); },
  };
  const ctx = new Proxy(base, {
    get(target, prop) { return prop in target ? target[prop] : () => {}; },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return { ctx, texts };
}

function makeHarness() {
  const state = freshGame();
  const { ctx, texts } = makeCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'production', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {},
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
  const fire = (type, x, y) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
    }
  };
  return { state, renderer, ui, input, texts, fire, redraw: () => renderer.render(state, ui) };
}

/** 完整走通前十步，停在 STEP11 等鸡蛋订单 */
function reachEggOrder(g) {
  for (let i = 0; i < 4; i += 1) assert.equal(g.harvest(i).ok, true, `开局第 ${i + 1} 块麦田应先收割`);
  assert.equal(g.plant(0, 'wheat').ok, true);
  assert.equal(g.getDemoView().step, 3);

  assert.equal(g.placeBuilding('chicken', 60, 420).ok, true);
  assert.equal(g.placeBuilding('chick', 60, 420).ok, true);
  assert.equal(g.placeBuilding('chick', 60, 420).ok, true);
  assert.equal(g.placeBuilding('feedmill', 180, 420).ok, true);
  assert.equal(g.buildPlot().ok, true);
  assert.equal(g.plant(4, 'corn').ok, true);

  assert.equal(g.startFeedProcess('chickenFeed').ok, true);
  g.feedMill.slots[0].startedAt = g.now() - 60;
  g.feedMill.refresh(g.now());
  assert.equal(g.collectFeedProcess().ok, true);

  const uid = g.habitats[0].animals[0].uid;
  assert.equal(g.feedAnimalByUid(uid).ok, true);
  g.habitats[0].animals[0].producedAt = g.now() - 60;
  g.habitats[0].refresh(g.now());
  assert.equal(g.collectAnimalByUid(uid).ok, true);
  assert.equal(g.getDemoView().step, 11);
  return uid;
}

// ============ 配置单一来源 ============
test('v0.60/v0.64：十四步目标与奖励集中在 GAME.demo.steps', () => {
  const steps = getDemoSteps();
  assert.equal(steps.length, 14);
  assert.deepEqual(steps.map(s => s.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.deepEqual(steps.map(s => s.title), [
    '收割麦子', '种植麦子', '购买鸡舍', '购买小鸡 ×2', '购买饲料厂', '购买田地',
    '种植玉米', '制作鸡饲料', '喂养鸡', '收获鸡蛋', '完成订单',
    '摩若来信', '参观摩若农场', '购买农作物',
  ]);
  assert.deepEqual(getDemoStep(1).goal, { harvestedWheat: 4 });
  assert.deepEqual(getDemoStep(2).goal, { plantedWheat: 1 });
  assert.deepEqual(getDemoStep(2).reward.goods, { corn: 4 });
  assert.deepEqual(getDemoStep(4).goal, { animalHoused: 2 });
  assert.deepEqual(getDemoStep(8).goal, { processedCornFeed: 1 });
  assert.deepEqual(getDemoStep(11).goal, { eggOrderDone: 1 });
  assert.deepEqual(getDemoStep(11).reward, { gold: 80, exp: 30, diamonds: 2 });
  assert.deepEqual(getDemoStep(12).goal, { moruoMessageRead: 1 });
  assert.deepEqual(getDemoStep(13).goal, { visitedMoruo: 1 });
  assert.deepEqual(getDemoStep(14).goal, { boughtWheat: 1, boughtCorn: 1 });
  assert.deepEqual(getDemoStep(14).reward, { gold: 50, exp: 25, diamonds: 2 });

  const eco = getGameConfig().economy;
  assert.ok(eco.initialGold >= 40 + 40 + 180 + 120, '开局金币应覆盖 Demo 四笔购买');
  assert.equal(getShopItem('plot').name, '田地', '商店中种植块应显示为田地');
  assert.equal(getGameConfig().demo.buildings.plot.name, '田地');
});

// ============ 量化进度与道具奖励 ============
test('v0.60：STEP1 收割 4 麦 → STEP2 播种升级 2 级并奖励玉米', () => {
  const g = freshGame();
  let v = g.getDemoView();
  assert.equal(v.step, 1);
  assert.match(v.text, /收割麦子/);
  assert.equal(v.progress, '收割麦子 0/4');
  assert.equal(v.rewardText, '无额外奖励');

  const gold0 = g.player.gold, exp0 = g.player.totalExp;
  for (let i = 0; i < 4; i += 1) assert.equal(g.harvest(i).ok, true);
  v = g.getDemoView();
  assert.equal(v.step, 2);
  assert.equal(v.progress, '种植麦子 0/1');
  assert.match(v.rewardText, /60金币\/30经验.*玉米×4/);

  assert.equal(g.plant(0, 'wheat').ok, true);
  assert.equal(g.getDemoView().step, 3);
  assert.equal(g.player.level, 2, 'STEP2 的 30 经验应跨过 2 级门槛');
  assert.equal(g.player.getGood('corn'), 4, '玉米作为道具奖励进粮仓');
  assert.equal(g.player.gold, gold0 + 60, 'STEP2 奖励 60 金币');
  assert.equal(g.player.totalExp, exp0 + 4 + 30, '4 次收割各 1 经验 + STEP2 的 30 经验');

  const reward = g.consumeDemoReward();
  assert.equal(reward.step, 2);
  assert.deepEqual(reward.goods, { corn: 4 });
  assert.match(g.formatDemoRewardText(reward), /STEP 2「种植麦子」完成 · \+60金币 \/ 30经验 \/ 玉米×4/);
  assert.equal(g.consumeDemoReward(), null, '奖励只能消费一次');
});

test('v0.60/v0.64：主渲染把十四步进度与道具奖励画进目标条', () => {
  const h = makeHarness();
  h.redraw();
  assert.ok(h.texts.some(t => /收割麦子 0\/4/.test(t)), '应绘制当前目标计数');
  assert.ok(h.texts.some(t => /无额外奖励|完成奖励/.test(t)), '应绘制奖励提示');
});

// ============ 全链路奖励只发一次 ============
test('v0.60/v0.67：鸡舍→…→鸡蛋订单→摩若来信→参观→买作物', async () => {
  const g = freshGame();
  reachEggOrder(g);

  const view = g.getDemoView();
  assert.equal(view.completed, false);
  assert.equal(view.progress, '鸡蛋订单 0/1');
  assert.ok(g.player.activeOrders.includes('o0'), '初始订单必须是 2 个鸡蛋');
  assert.equal(g.player.getGood('egg'), 2, '一只鸡产出 2 个鸡蛋，正好交付初始订单');

  const goldBefore = g.player.gold, diamondsBefore = g.player.diamonds;
  assert.equal(g.completeOrder('o0').ok, true);
  let done = g.getDemoView();
  assert.equal(done.completed, false, 'STEP11 交付后进入社交拓展段');
  assert.equal(done.step, 12);
  assert.equal(g.player.gold, goldBefore + 100 + 80, '订单奖励 + STEP11 奖励');
  assert.equal(g.player.diamonds, diamondsBefore + 2);
  assert.equal(g.pendingDemoReward.step, 11);

  g.readMoruoMessage();
  await g.visitFriend('moruo');
  await g.buyFriendGood('wheat');
  await g.buyFriendGood('corn');
  done = g.getDemoView();
  assert.equal(done.completed, true);
  assert.equal(done.text, '14 步 Demo 流程已完成！');

  const goldEnd = g.player.gold;
  g._advanceDemo();
  assert.equal(g.player.gold, goldEnd, '流程完成后不再发奖');
});

test('v0.60：STEP3~10 每步奖励按配置发放且不重复', () => {
  const g = freshGame();
  for (let i = 0; i < 4; i += 1) g.harvest(i);
  g.plant(0, 'wheat');
  assert.equal(g.getDemoView().step, 3);

  let gold = g.player.gold, dia = g.player.diamonds;
  g.placeBuilding('chicken', 60, 420);
  assert.equal(g.getDemoView().step, 4);
  assert.equal(g.player.gold, gold - 40 + 20);
  assert.equal(g.player.diamonds, dia + 1);

  gold = g.player.gold; dia = g.player.diamonds;
  g.placeBuilding('chick', 60, 420);
  g.placeBuilding('chick', 60, 420);
  assert.equal(g.getDemoView().step, 5);
  assert.equal(g.player.gold, gold - 40 + 20, '两只小鸡各 20 金');
  assert.equal(g.player.diamonds, dia + 1);

  gold = g.player.gold; dia = g.player.diamonds;
  g.placeBuilding('feedmill', 180, 420);
  assert.equal(g.getDemoView().step, 6);
  assert.equal(g.player.gold, gold - 180 + 40);
  assert.equal(g.player.diamonds, dia + 1);

  gold = g.player.gold; dia = g.player.diamonds;
  g.buildPlot();
  assert.equal(g.getDemoView().step, 7);
  assert.equal(g.player.gold, gold - 120 + 30);
  assert.equal(g.player.diamonds, dia + 1);

  g.plant(4, 'corn');
  assert.equal(g.getDemoView().step, 8);
  assert.match(g.getDemoView().progress, /玉米饲料 0\/1/);

  g.startFeedProcess('chickenFeed');
  g.feedMill.slots[0].startedAt = g.now() - 60;
  g.feedMill.refresh(g.now());
  g.collectFeedProcess();
  assert.equal(g.getDemoView().step, 9);
  assert.equal(g.player.getGood('chickenFeed'), 4);

  const uid = g.habitats[0].animals[0].uid;
  g.feedAnimalByUid(uid);
  assert.equal(g.getDemoView().step, 10);
  g.habitats[0].animals[0].producedAt = g.now() - 60;
  g.habitats[0].refresh(g.now());
  g.collectAnimalByUid(uid);
  assert.equal(g.getDemoView().step, 11, '收蛋后停在订单步骤，不能直接通关');
  assert.equal(g.getDemoView().completed, false);
});

// ============ 旧档兼容 ============
test('v0.60：旧档旗标迁移到新分项计数，读档补算不补发奖励', () => {
  const g = freshGame();
  g.save();
  const raw = JSON.parse(localStorage.getItem('happyfarm_save_v1'));
  raw.demo.step = 1;
  raw.demo.completed = false;
  raw.demo.counters = {};
  raw.demo.flags = {
    planted: true, harvested: true, orderDone: true, builtPlot: true,
    expanded: true, builtWorkshop: true, processed: true, processedOrderDone: true,
    builtFeedmill: true, builtCoop: true, animalHoused: true, fedAnimal: true, collectedAnimal: true,
  };
  localStorage.setItem('happyfarm_save_v1', JSON.stringify(raw));

  const restored = new GameState().init();
  assert.equal(restored.demo.counters.harvestedWheat, 4, '旧收获旗标折算为 4 块麦田');
  assert.equal(restored.demo.counters.plantedWheat, 1);
  assert.equal(restored.demo.counters.plantedCorn, 1, '老养殖玩家跳过新玉米步骤');
  assert.equal(restored.demo.counters.animalHoused, 2, '旧 1 只折算为新 2 只');
  assert.equal(restored.getDemoView().step, 11, '旧档推进到新流程的订单步骤');
  assert.equal(restored.player.gold, g.player.gold, '读档补算不补发步骤奖励');
  assert.equal(restored.player.diamonds, g.player.diamonds);
  assert.equal(restored.getDemoView().completed, false, '鸡蛋订单仍需玩家亲自交付');
});

// ============ 商店入口 ============
test('v0.60：田地改名后商店文案与建造提示同步更新', () => {
  const h = makeHarness();
  h.state.player.gold = 1000;
  const shopViews = h.state.getShopViews('breeding');
  const field = shopViews.find(v => v.id === 'plot');
  assert.equal(field.name, '田地');

  let buildViews = h.state.getBuildViews();
  assert.equal(buildViews.find(v => v.id === 'plot').name, '田地');
  assert.match(buildViews.find(v => v.id === 'expand').reason, /田地/, '未建田地时扩建提示应指向田地');

  assert.equal(h.state.buildPlot().ok, true, '扩建前置：先建田地');
  buildViews = h.state.getBuildViews();
  assert.equal(buildViews.find(v => v.id === 'expand').available, true);
  assert.equal(buildViews.find(v => v.id === 'expand').reason, '');

  h.ui.panel = 'shop';
  h.ui.shopCategory = 'production';
  h.redraw();
  const rect = h.ui._shopItemRects.expand;
  assert.ok(rect, '扩建卡片应注册热区');
  h.fire('touchend', rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.demo.flags.expanded, true, '扩建仍可直接点击执行');
  assert.equal(h.ui.placement, null, '扩建不进入放置模式');
});
