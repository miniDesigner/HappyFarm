/**
 * v0.60 十一步 Demo 流程测试（GDD §12.1）
 *
 * STEP1 收割麦子 → STEP2 种麦升级解锁鸡舍/奖励玉米 → STEP3 鸡舍 → STEP4 小鸡×2
 * → STEP5 饲料厂 → STEP6 田地 → STEP7 玉米 → STEP8 玉米鸡饲料
 * → STEP9 喂鸡 → STEP10 收鸡蛋 → STEP11 交付初始鸡蛋 ×2 订单
 * → STEP12 摩若来信 → STEP13 参观摩若农场 → STEP14 摊位买小麦/玉米种子（v0.64）
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import { getGameConfig, getFeedRecipe } from '../src/data/ConfigLoader.js';
import { STARTER_TILE_COORDS } from './_starter.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function freshGame() {
  SaveSystem.clear();
  return new GameState().init();
}

function makeCtx() {
  const base = {
    setTransform() {}, scale() {}, save() {}, restore() {},
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
  };
  return new Proxy(base, { get(target, prop) { return prop in target ? target[prop] : () => {}; } });
}

// ============ STEP 1 / 2 ============
test('STEP1：开局 4 块成熟麦田 + 固定鸡蛋订单；STEP2 播种后升到 2 级并奖励玉米', () => {
  const g = freshGame();
  assert.equal(g.unlockedTiles, 4);
  assert.deepEqual(g.tiles.map(t => [t.cx, t.cy]), STARTER_TILE_COORDS);
  assert.ok(g.tiles.every(t => t.state === 'ready' && t.cropId === 'wheat'));
  assert.equal(g.player.getGood('wheat'), 0, '开局粮仓为空，先收割');
  assert.equal(g.getDemoView().step, 1);
  assert.ok(g.player.activeOrders.includes('o0'), '初始订单固定为农场蛋品 ×2');
  assert.equal(g.getDemoView().unlockedTiles, 4);
  assert.equal(g.isTileUnlocked(3), true);

  const ui = { panel: null, fx: [], time: 0, toast: null };
  new RenderSystem(makeCtx(), 400, 720).render(g, ui);
  assert.deepEqual(Object.keys(ui._bottomRects).sort(), ['granary', 'inventory', 'orders', 'stall']);
  // v0.82：系统按钮只保留商店与好友；邮报/经营已归入场景功能建筑
  assert.deepEqual(Object.keys(ui._systemButtonRects).sort(), ['friends', 'shop']);
  assert.equal(Object.keys(ui._featureBuildingRects).length, 10, '10 栋功能建筑均注册热区');

  for (let i = 0; i < 4; i += 1) assert.equal(g.harvest(i).ok, true);
  assert.equal(g.getDemoView().step, 2);
  assert.equal(g.player.level, 1, '仅靠收割的 4 经验还没升级');
  assert.equal(g.plant(0, 'wheat').ok, true);
  assert.equal(g.player.level, 2, 'STEP2 奖励的 30 经验解锁鸡舍/小鸡');
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').available, true);
  assert.equal(g.player.getGood('corn'), 4);
  assert.equal(g.getDemoView().step, 3);
});

test('STEP2：2 级前鸡舍/小鸡灰显，玉米 2 级可种', () => {
  const g = freshGame();
  for (const tile of g.tiles) tile.clear();
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').reason, '需 2 级');
  assert.equal(g.getShopViews().find(v => v.id === 'chick').reason, '需 2 级');

  g.player.totalExp = 30;
  g.player.addGood('corn', 1);
  assert.equal(g.plant(0, 'corn').ok, true, '玉米已在 v0.60 下调到 2 级可种');
});

// ============ STEP 3 / 4 / 5 / 6 ============
test('STEP3~6：鸡舍 → 小鸡×2 → 饲料厂 → 田地，金币按配置扣除', () => {
  const g = freshGame();
  for (let i = 0; i < 4; i += 1) g.harvest(i);
  g.plant(0, 'wheat');
  assert.equal(g.player.gold, 560, 'STEP2 奖励 +60');

  assert.equal(g.placeBuilding('chicken', 60, 420).ok, true);
  assert.equal(g.player.gold, 540);
  assert.equal(g.getDemoView().step, 4);

  assert.equal(g.placeBuilding('chick', 60, 420).ok, true);
  assert.equal(g.placeBuilding('chick', 60, 420).ok, true);
  assert.equal(g.player.gold, 520, '两只小鸡 -40，STEP4 奖励 +20');
  assert.equal(g.habitats[0].animals.length, 2);
  assert.equal(g.getDemoView().step, 5);

  assert.equal(g.placeBuilding('feedmill', 180, 420).ok, true);
  assert.equal(g.player.gold, 380, '饲料厂 -180，STEP5 奖励 +40');
  assert.equal(g.getDemoView().step, 6);

  assert.equal(g.buildPlot().ok, true);
  assert.equal(g.player.gold, 290, '田地 -120，STEP6 奖励 +30');
  assert.equal(g.tiles.length, 5);
  assert.equal(g.getDemoView().step, 7);
});

// ============ STEP 7 / 8 / 9 / 10 / 11 ============
test('STEP7~14：玉米制饲料 → 喂鸡 → 收蛋 → 鸡蛋订单 → 摩若来信/参观/买作物完成 Demo', async () => {
  const g = freshGame();
  for (let i = 0; i < 4; i += 1) g.harvest(i);
  g.plant(0, 'wheat');
  g.placeBuilding('chicken', 60, 420);
  g.placeBuilding('chick', 60, 420);
  g.placeBuilding('chick', 60, 420);
  g.placeBuilding('feedmill', 180, 420);
  g.buildPlot();

  assert.equal(g.plant(4, 'corn').ok, true);
  assert.equal(g.player.getGood('corn'), 3, '奖励 4 份，播种扣 1 份');
  assert.equal(g.getDemoView().step, 8);

  const recipe = getFeedRecipe('chickenFeed');
  assert.deepEqual(recipe.inputs, { corn: 2 });
  assert.equal(recipe.unlockLevel, 2);
  assert.equal(g.startFeedProcess('chickenFeed').ok, true);
  assert.equal(g.player.getGood('corn'), 1);
  g.feedMill.slots[0].startedAt = g.now() - 60;
  g.feedMill.refresh(g.now());
  assert.equal(g.collectFeedProcess().ok, true);
  assert.equal(g.player.getGood('chickenFeed'), 4);
  assert.equal(g.getDemoView().step, 9);

  const uid = g.habitats[0].animals[0].uid;
  assert.equal(g.feedAnimalByUid(uid).ok, true);
  assert.equal(g.player.getGood('chickenFeed'), 3, '喂养消耗 1 份饲料');
  assert.equal(g.getDemoView().step, 10);

  g.habitats[0].animals[0].producedAt = g.now() - 60;
  g.habitats[0].refresh(g.now());
  assert.equal(g.collectAnimalByUid(uid).ok, true);
  assert.equal(g.player.getGood('egg'), 2);
  assert.equal(g.getDemoView().step, 11);

  assert.equal(g.completeOrder('o0').ok, true);
  assert.equal(g.getDemoView().step, 12, '交付鸡蛋后进入社交拓展段，不再直接通关');
  assert.equal(g.getDemoView().completed, false);

  assert.equal(g.readMoruoMessage().ok, true);
  assert.equal(g.getDemoView().step, 13);
  assert.equal((await g.visitFriend('moruo')).ok, true);
  assert.equal(g.getDemoView().step, 14);
  const wheatBefore = g.player.getGood('wheat');
  const cornBefore = g.player.getGood('corn');
  assert.equal((await g.buyFriendGood('wheat')).ok, true);
  assert.equal((await g.buyFriendGood('corn')).ok, true);
  assert.equal(g.getDemoView().completed, true);
  assert.equal(g.getDemoView().text, '14 步 Demo 流程已完成！');
  assert.equal(g.player.getGood('egg'), 0);
  assert.equal(g.player.getGood('wheat'), wheatBefore + 1, '买来的小麦进粮仓、可直接播种');
  assert.equal(g.player.getGood('corn'), cornBefore + 1);
  assert.equal(typeof g.sell, 'undefined', '金币仍只来自订单/步骤奖励，不出售道具');
});

// ============ 存档 ============
test('十一步 Demo 进度可存档恢复，订单与分项计数不丢失', () => {
  const g = freshGame();
  for (let i = 0; i < 4; i += 1) g.harvest(i);
  g.plant(0, 'wheat');
  g.placeBuilding('chicken', 60, 420);
  g.placeBuilding('chick', 60, 420);
  g.placeBuilding('chick', 60, 420);
  g.placeBuilding('feedmill', 180, 420);
  g.save();

  const restored = new GameState().init();
  assert.equal(restored.getDemoView().step, 6);
  assert.equal(restored.demo.counters.harvestedWheat, 4);
  assert.equal(restored.demo.counters.plantedWheat, 1);
  assert.equal(restored.demo.flags.builtCoop, true);
  assert.equal(restored.player.level, 2);
  assert.ok(restored.player.activeOrders.includes('o0'), '初始鸡蛋订单应随存档保留');
  assert.equal(getGameConfig().economy.initialGold, 500);
});
