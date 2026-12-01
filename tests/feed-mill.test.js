/**
 * v0.44 饲料厂与动物喂养闭环测试
 *
 * 覆盖：生产设施页新增饲料厂（唯一建筑、可长按重摆）；独立生产槽与工坊并行；
 *       农作物 → 饲料 → 喂养扣饲料 → 动物产出 → 订单回流；饲料不足灰显；
 *       存档往返与旧档兼容；面板热区与点击分流。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';
import { HABITAT_STATE } from '../src/entity/AnimalHabitat.js';
import {
  getFeedRecipes, getFeedRecipe, getAnimalFeedGood, getShopItems, getStoreOf, getOrders,
} from '../src/data/ConfigLoader.js';
import { ANIMALS } from '../src/data/configs.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createMockCtx() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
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
    shopCategory: 'production', placement: null, _reposition: null,
    _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  return { state, renderer, ui, input, redraw: () => renderer.render(state, ui) };
}

/** 可控时钟：推进 state.now() 后 tick 才会结算进度 */
function withClock(startSec = 1_800_000_000) {
  const realNow = Date.now;
  let sec = startSec;
  Date.now = () => sec * 1000;
  return {
    advance(s) { sec += s; },
    now() { return sec; },
    done() { Date.now = realNow; },
  };
}

const MILL_SPOT = { x: 180, y: 420 };

/* ==================== 配置与购买 ==================== */

test('v0.61 配置：基础/混合饲料已移除，改为鸡/牛/羊三种专属配方', () => {
  const item = getShopItems().feedmill;
  assert.equal(item?.category, 'production');
  assert.equal(item?.effect, 'feedmill');
  assert.equal(item?.art, 'feedmill');
  const recipes = getFeedRecipes();
  // v0.80：蜜蜂/蚕专属饲料接入同一套饲料厂队列，动物专属规则不变
  assert.deepEqual(Object.keys(recipes).sort(),
    ['beeFeed', 'chickenFeed', 'cowFeed', 'sheepFeed', 'silkwormFeed']);
  assert.equal(getFeedRecipe('feed'), null, '基础饲料已移除');
  assert.equal(getFeedRecipe('mixedFeed'), null, '混合饲料已移除');
  assert.equal(getFeedRecipe('cornFeed'), null, '旧玉米鸡饲料 id 已并入 chickenFeed');
  assert.deepEqual(recipes.chickenFeed.inputs, { corn: 2 });
  assert.equal(recipes.chickenFeed.output, 'chickenFeed');
  assert.equal(recipes.cowFeed.output, 'cowFeed');
  assert.equal(recipes.sheepFeed.output, 'sheepFeed');
  assert.equal(recipes.chickenFeed.unlockLevel, 2);
  assert.equal(recipes.cowFeed.unlockLevel, 4);
  assert.equal(recipes.sheepFeed.unlockLevel, 5);
  assert.equal(getStoreOf('chickenFeed'), 'warehouse');
  assert.equal(getAnimalFeedGood('chicken'), 'chickenFeed');
  assert.equal(getAnimalFeedGood('cow'), 'cowFeed');
  assert.equal(getAnimalFeedGood('sheep'), 'sheepFeed');
});

test('生产设施页：未建时可购买，建成后灰显「已建成」', () => {
  const g = freshGame();
  const view = () => g.getShopViews('production').find(v => v.id === 'feedmill');
  assert.equal(view().available, true);
  assert.equal(g.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y).ok, true);
  assert.equal(g.player.gold, 500 - getShopItems().feedmill.cost);
  assert.equal(view().available, false);
  assert.equal(view().reason, '已建成');
  assert.equal(g.placeBuilding('feedmill', 260, 420).ok, false, '不允许重复购买第二座');
  assert.equal(g.getMovables().some(m => m.kind === 'placed' && m.key.startsWith('p:')), true,
    '饲料厂作为已放置建筑自动支持长按重摆');
});

/* ==================== 生产闭环 ==================== */

test('饲料厂有独立生产槽：作物扣仓 → 加工 → 取出鸡饲料，工坊不受影响', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    assert.equal(h.state.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y).ok, true);
    h.state.player.totalExp = 100; // 鸡饲料 2 级解锁
    h.state.player.addGood('corn', 5);
    const recipe = getFeedRecipe('chickenFeed');

    assert.equal(h.state.startFeedProcess('chickenFeed').ok, true);
    assert.equal(h.state.player.getGood('corn'), 5 - recipe.inputs.corn, '原料从粮仓扣除');
    assert.equal(h.state.feedMill.state, SLOT_STATE.PROCESSING);
    assert.equal(h.state.workshop.state, SLOT_STATE.IDLE, '不占用工坊槽位');

    clock.advance(recipe.processTime);
    h.state.tick();
    assert.equal(h.state.feedMill.state, SLOT_STATE.DONE, 'tick 后饲料做好');
    // v0.48：还有 2 条空闲队列，配方不因原料不足而灰显（原料在创建时才扣）
    assert.equal(h.state.getFeedRecipeViews().find(v => v.id === 'chickenFeed').available, true);
    const feedBefore = h.state.player.getGood('chickenFeed');
    assert.equal(h.state.collectFeedProcess().ok, true);
    assert.equal(h.state.player.getGood('chickenFeed'), feedBefore + recipe.outputAmount);
    assert.equal(h.state.feedMill.state, SLOT_STATE.IDLE, '取出后槽位清空');
  } finally {
    clock.done();
  }
});

test('饲料不足时喂养失败且不扣金币；有鸡饲料后按动物份数消耗', () => {
  const g = freshGame();
  g.player.totalExp = 100;
  assert.equal(g.buildHabitat(0, 'chicken').ok, true);
  const gold = g.player.gold;
  let r = g.feedHabitat(0);
  assert.equal(r.ok, false);
  assert.match(r.msg, /鸡饲料不足/);
  assert.equal(g.player.gold, gold, '失败不扣金币');
  assert.equal(g.habitats[0].state, HABITAT_STATE.IDLE);

  g.player.addGood('chickenFeed', 10);
  r = g.feedHabitat(0);
  assert.equal(r.ok, true);
  assert.equal(g.player.gold, gold, '成功也不扣金币');
  assert.equal(g.player.getGood('chickenFeed'), 10 - ANIMALS.chicken.feedAmount);
  assert.equal(g.habitats[0].state, HABITAT_STATE.PRODUCING);

  const view = g.getHabitatViews()[0];
  assert.equal(view.feedAmount, 1);
  assert.equal(view.feedReady, true);
});

test('完整循环：种玉米 → 制鸡饲料 → 喂鸡 → 收蛋 → 交蛋品订单', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    h.state.player.totalExp = 100;
    assert.equal(h.state.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y).ok, true);
    assert.equal(h.state.buildHabitat(0, 'chicken').ok, true);
    h.state.player.addGood('corn', 2);

    assert.equal(h.state.startFeedProcess('chickenFeed').ok, true);
    clock.advance(getFeedRecipe('chickenFeed').processTime);
    h.state.tick();
    assert.equal(h.state.collectFeedProcess().ok, true);
    assert.equal(h.state.player.getGood('chickenFeed'), 4);

    assert.equal(h.state.feedHabitat(0).ok, true);
    assert.equal(h.state.player.getGood('chickenFeed'), 3);
    clock.advance(ANIMALS.chicken.produceTime);
    h.state.tick();
    assert.equal(h.state.habitats[0].state, HABITAT_STATE.READY);
    assert.equal(h.state.collectHabitat(0).ok, true);
    // 再喂一轮，凑齐蛋品订单的 4 枚鸡蛋（鸡每次产 2 枚）
    assert.equal(h.state.feedHabitat(0).ok, true);
    clock.advance(ANIMALS.chicken.produceTime);
    h.state.tick();
    assert.equal(h.state.collectHabitat(0).ok, true);
    assert.equal(h.state.player.getGood('egg'), 4, '动物产出入库');

    const chickenOrder = getOrders().find(o => o.require.egg);
    assert.ok(chickenOrder, '订单池应有鸡蛋订单，让养殖循环回流金币');
    h.state.player.activeOrders = [chickenOrder.id];
    const gold = h.state.player.gold;
    const done = h.state.completeOrder(chickenOrder.id);
    assert.equal(done.ok, true);
    assert.equal(h.state.player.gold, gold + chickenOrder.rewardGold);
  } finally {
    clock.done();
  }
});

/* ==================== 存档兼容 ==================== */

test('存档：饲料库存、生产槽与饲料厂实例往返恢复；旧档缺字段安全', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    h.state.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y);
    h.state.player.totalExp = 100;
    h.state.player.addGood('corn', 2);
    h.state.startFeedProcess('chickenFeed');
    clock.advance(4);
    h.state.tick();
    h.state.player.addGood('chickenFeed', 6);
    h.state.save();

    const restored = new GameState();
    restored.init();
    assert.equal(restored.feedMill.state, SLOT_STATE.PROCESSING);
    assert.ok(restored.feedMill.progress(restored.now()) > 0.3, '加工进度随存档保留');
    assert.equal(restored.player.getGood('chickenFeed'), 6);
    assert.equal(restored._hasPlacedEffect('feedmill'), true);
    assert.equal(restored.placedBuildings.some(b => b.shopId === 'feedmill'), true);
  } finally {
    clock.done();
  }

  const raw = JSON.parse(localStorage.getItem('happyfarm_save_v1'));
  delete raw.feedMill; // 模拟旧档
  localStorage.setItem('happyfarm_save_v1', JSON.stringify(raw));
  const legacy = new GameState();
  legacy.init();
  assert.equal(legacy.feedMill.state, SLOT_STATE.IDLE, '旧档缺 feedMill 时补空闲槽');
});

/* ==================== 面板与点击 ==================== */

test('面板：饲料厂配方按钮启动制作，完成后取出按钮入库', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    assert.equal(h.state.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y).ok, true);
    h.state.player.totalExp = 100;
    h.state.player.addGood('corn', 3);
    h.ui.panel = 'feedmill';
    h.redraw();
    const rect = h.ui._feedRecipeRects?.chickenFeed;
    assert.ok(rect, '原料充足时注册制作热区');
    h.input.handleTap(rect.x + rect.w / 2, rect.y + rect.h / 2);
    assert.equal(h.state.feedMill.state, SLOT_STATE.PROCESSING, '点击面板按钮启动制作');

    clock.advance(getFeedRecipe('chickenFeed').processTime);
    h.state.tick();
    h.ui.panel = 'feedmill'; // 制作成功后面板自动关闭，重新打开验证取出按钮
    h.redraw();
    const cc = h.ui._feedCollectRect;
    assert.ok(cc, '成品完成后注册取出热区');
    const feed = h.state.player.getGood('chickenFeed');
    h.input.handleTap(cc.x + cc.w / 2, cc.y + cc.h / 2);
    assert.equal(h.state.player.getGood('chickenFeed'), feed + 4);
  } finally {
    clock.done();
  }
});

test('牧场面板：缺鸡饲料时喂养按钮灰显且不注册热区', () => {
  const h = makeHarness();
  h.state.player.totalExp = 100;
  h.state.buildHabitat(0, 'chicken');
  h.ui.panel = 'ranch';
  h.redraw();
  assert.equal(h.ui._habitatRects?.[0], undefined, '无鸡饲料时不能喂养');

  h.state.player.addGood('chickenFeed', 3);
  h.redraw();
  const rect = h.ui._habitatRects?.[0];
  assert.ok(rect);
  assert.equal(rect.action, 'feed');
  h.input.handleTap(rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.habitats[0].state, HABITAT_STATE.PRODUCING, '鸡饲料充足时点击可喂养');
});

/* ==================== v0.61 动物专属饲料 ==================== */

test('v0.61：动物只吃自己的饲料，错误饲料不扣仓也不喂养', () => {
  const g = freshGame();
  g.player.totalExp = 400; // 5 级：鸡舍/牛棚均可建
  assert.equal(g.buildHabitat(0, 'chicken').ok, true);
  assert.equal(g.buildHabitat(1, 'cow').ok, true);

  g.player.addGood('cowFeed', 6);
  const cowUid = g.habitats[1].animals[0].uid;
  const r = g.feedAnimalByUid(cowUid);
  assert.equal(r.ok, true);
  assert.equal(r.feedGood, 'cowFeed');
  assert.equal(g.player.getGood('cowFeed'), 6 - ANIMALS.cow.feedAmount);
  assert.equal(g.player.getGood('chickenFeed'), 0, '牛不会消耗鸡饲料');

  const before = g.player.getGood('cowFeed');
  const failed = g.feedHabitat(0);
  assert.equal(failed.ok, false);
  assert.match(failed.msg, /鸡饲料不足/, '只有鸡饲料不足，即使牛饲料充足也不能喂鸡');
  assert.equal(g.player.getGood('cowFeed'), before, '失败不扣错误饲料');

  g.player.addGood('chickenFeed', 1);
  assert.equal(g.feedHabitat(0).ok, true);
  assert.equal(g.player.getGood('chickenFeed'), 0);
  const views = g.getHabitatViews();
  assert.equal(views[0].feedGood, 'chickenFeed');
  assert.equal(views[1].feedGood, 'cowFeed');
  assert.equal(views[1].feedName, '牛饲料');
});

test('v0.61 旧档迁移：通用 feed 库存折算鸡饲料，在制配方改指对应动物', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.placeBuilding('feedmill', MILL_SPOT.x, MILL_SPOT.y);
  g.player.inventory.feed = 6;
  // 模拟旧档里一份待取的基础饲料与一份待取的混合饲料
  Object.assign(g.feedMill.slots[0], {
    state: SLOT_STATE.DONE, recipeId: 'feed', outputGood: 'feed',
    outputAmount: 2, processTime: 10, startedAt: g.now() - 10,
  });
  Object.assign(g.feedMill.slots[1], {
    state: SLOT_STATE.DONE, recipeId: 'mixedFeed', outputGood: 'feed',
    outputAmount: 4, processTime: 18, startedAt: g.now() - 18,
  });
  g.save();

  const restored = new GameState();
  restored.init();
  assert.equal(restored.player.getGood('chickenFeed'), 6, '旧通用饲料折算为鸡饲料');
  assert.equal(restored.player.inventory.feed, undefined, '旧 feed 键已清除');
  assert.equal(restored.feedMill.slots[0].recipeId, 'chickenFeed');
  assert.equal(restored.feedMill.slots[0].outputGood, 'chickenFeed');
  assert.equal(restored.feedMill.slots[1].recipeId, 'cowFeed');
  assert.equal(restored.feedMill.slots[1].outputGood, 'cowFeed');
  assert.equal(restored.collectFeedProcess(0).ok, true);
  assert.equal(restored.player.getGood('chickenFeed'), 8, '旧成品取出后是鸡饲料');
  // v0.62：成品留原格不再左移，牛饲料直接在第 1 格点取
  assert.equal(restored.collectFeedProcess(1).ok, true);
  assert.equal(restored.player.getGood('cowFeed'), 4, '旧混合饲料取出后是牛饲料');
});
