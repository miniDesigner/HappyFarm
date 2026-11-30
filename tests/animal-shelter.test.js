/**
 * v0.21 养殖建筑与动物拆分购买 自动化测试
 *
 * 覆盖：养殖建筑落地只占栏位不自带动物；动物商品必须拖到对应养殖建筑才成交；
 *       错配/空地/重复入住不扣费；栏位与建筑灰显；存档往返与旧档迁移；
 *       拖拽预览反馈与牧场面板入口分流。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getShopItems, getBuildingCategory } from '../src/data/ConfigLoader.js';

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
  const fire = (type, x, y) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
    }
  };
  return { state, renderer, ui, input, redraw, fire };
}

/* ==================== 分类与绑定 ==================== */

test('养殖建筑与动物分成两页，动物商品指向对应建筑', () => {
  const items = getShopItems();
  for (const id of ['plot', 'chicken', 'cow', 'sheep']) {
    assert.equal(items[id].category, 'breeding', `${id} 属于养殖建筑分页`);
  }
  for (const id of ['chick', 'calf', 'lamb']) {
    assert.equal(items[id].category, 'animals', `${id} 属于动物分页`);
    assert.equal(items[id].effect, 'animal');
  }
  const pairs = [['chicken', 'chick'], ['cow', 'calf'], ['sheep', 'lamb']];
  for (const [shelterId, animalId] of pairs) {
    assert.equal(items[shelterId].shelterFor, items[animalId].animalId, `${shelterId} 与 ${animalId} 绑定`);
  }
  assert.equal(getBuildingCategory('animals').name, '动物');
  assert.match(getBuildingCategory('animals').desc, /拖到对应养殖建筑/);
});

test('动物页在未建对应建筑时灰显，建成后开放', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  assert.equal(g.getShopViews('animals').find(v => v.id === 'chick').reason, '需先建造对应养殖建筑');
  assert.equal(g.placeBuilding('chicken', 180, 420).ok, true);
  assert.equal(g.getShopViews('animals').find(v => v.id === 'chick').available, true);
  // 建筑不自带动物
  assert.equal(g.habitats[0].state, 'empty');
  assert.equal(g.placedBuildings[0].animalId, null);
});

/* ==================== 购买判定 ==================== */

test('动物拖到对应养殖建筑：命中才扣费入住', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.placeBuilding('chicken', 180, 420);
  const gold = g.player.gold;
  const r = g.placeBuilding('chick', 180, 420);
  assert.equal(r.ok, true);
  assert.equal(r.slot, 0);
  assert.equal(g.habitats[0].state, 'idle');
  assert.equal(g.habitats[0].animalId, 'chicken');
  assert.equal(g.placedBuildings[0].animalId, 'chicken');
  assert.equal(g.player.gold, gold - 20, '只扣动物价格，不重复扣建筑价');
});

test('空地投动物：不成交、不扣费', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.placeBuilding('chicken', 180, 420);
  const gold = g.player.gold;
  const r = g.placeBuilding('chick', 300, 640);
  assert.equal(r.ok, false);
  assert.match(r.msg, /拖到对应的养殖建筑/);
  assert.equal(g.player.gold, gold);
  assert.equal(g.habitats[0].state, 'empty');
});

test('动物拖到错误建筑：不成交、给出错配提示', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.placeBuilding('chicken', 60, 420); // 先有鸡舍，动物商品才开放
  g.placeBuilding('cow', 180, 420);
  const gold = g.player.gold;
  const r = g.placeBuilding('chick', 180, 420); // 拖到牛棚（错配）
  assert.equal(r.ok, false);
  assert.match(r.msg, /不能住进/);
  assert.equal(g.player.gold, gold);
  assert.equal(g.habitats[0].state, 'empty', '牛棚仍空');
  assert.equal(g.habitats[1].state, 'empty', '鸡舍也未被误入住');
});

test('v0.46：鸡舍围栏最多住 7 只，满容前可继续拖入', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.player.gold = 1000;
  g.placeBuilding('chicken', 180, 420);
  for (let i = 0; i < 7; i++) {
    assert.equal(g.placeBuilding('chick', 180, 420).ok, true, `第 ${i + 1} 只应入住成功`);
  }
  assert.equal(g.habitats[0].animals.length, 7, '一只围栏恰好 7 只');
  assert.equal(new Set(g.habitats[0].animals.map(a => a.uid)).size, 7, 'uid 不重复');
  const gold = g.player.gold;
  const r = g.placeBuilding('chick', 180, 420);
  assert.equal(r.ok, false);
  assert.match(r.msg, /围栏已满/);
  assert.equal(g.player.gold, gold, '满容不扣费');
});

test('栏位占满后养殖建筑灰显且无法继续购买', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  for (const [id, x, y] of [['chicken', 180, 420], ['cow', 180, 640], ['sheep', 300, 420]]) {
    assert.equal(g.placeBuilding(id, x, y).ok, true);
  }
  assert.equal(g.getShopViews('breeding').find(v => v.id === 'chicken').reason, '没有空余栏位');
  const gold = g.player.gold;
  assert.equal(g.placeBuilding('chicken', 60, 420).ok, false);
  assert.equal(g.player.gold, gold);
});

test('围栏命中矩形边缘也算命中（与渲染热区一致）', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.placeBuilding('chicken', 180, 420);
  // v0.46 围栏热区 x=114~246, y=368~472
  assert.equal(g.findAnimalTarget('chick', 242, 468).ok, true, '围栏热区内右下角应命中');
  assert.equal(g.findAnimalTarget('chick', 250, 420).ok, false, '热区外不命中');
});

/* ==================== 存档 ==================== */

test('存档往返：围栏内多只动物个体位置与阶段完整恢复', () => {
  const g = freshGame();
  g.player.totalExp = 400;
  g.player.gold = 1000;
  g.placeBuilding('chicken', 180, 420);
  for (let i = 0; i < 3; i++) g.placeBuilding('chick', 180, 420);
  const before = g.habitats[0].animals.map(a => ({ ...a }));
  g.save();

  const restored = new GameState();
  restored.init();
  assert.equal(restored.placedBuildings.length, 1, '动物入住不产生额外建筑实例');
  assert.equal(restored.habitats[0].animals.length, 3);
  assert.deepEqual(restored.habitats[0].animals, before, '个体 uid/位置/阶段无损');
  assert.equal(restored.habitats[0].state, 'idle');
  assert.equal(restored.placeBuilding('chick', 180, 420).ok, true, '未满容可继续入住');
});

test('旧存档迁移：建筑已入住但缺 animalId 标记时自动补回', () => {
  const g = freshGame();
  g.player.totalExp = 30;
  g.placeBuilding('chicken', 180, 420);
  // 模拟旧版：栏位已 build 动物，但建筑实例没有 animalId 字段
  g.habitats[0].build('chicken', 18, g.now());
  delete g.placedBuildings[0].animalId;
  g.save();

  const restored = new GameState();
  restored.init();
  assert.equal(restored.placedBuildings[0].animalId, 'chicken', '旧档应补回动物标记');
  assert.equal(restored.habitats[0].animals.length, 1, '旧档一栏一动物应合成一只实例');
  assert.equal(restored.habitats[0].animals[0].stage, 'move');
  assert.equal(restored.getShopViews('animals').find(v => v.id === 'chick').reason, '', '旧档围栏未满，仍可继续买');
});

/* ==================== 手势与 UI ==================== */

test('手势：动物卡片拖到对应建筑 → 预览合法、松手入住', () => {
  const h = makeHarness();
  h.state.player.totalExp = 30;
  h.state.placeBuilding('chicken', 180, 420);
  h.ui.panel = 'shop';
  h.ui.shopCategory = 'animals';
  h.redraw();
  const card = h.ui._shopItemRects.chick;
  assert.ok(card, '动物卡片应可拖出');

  h.fire('touchstart', card.x + 20, card.y + 20);
  h.fire('touchmove', 180, 420);
  assert.equal(h.ui.placement.valid, true, '命中鸡舍时预览应合法');
  assert.equal(h.ui.placement.targetUid, 1, '预览应记住目标建筑');
  h.fire('touchend', 180, 420);
  assert.equal(h.state.habitats[0].state, 'idle');
  assert.equal(h.ui.placement, null);
});

test('手势：动物拖到错配建筑 → 预览非法并给出原因', () => {
  const h = makeHarness();
  h.state.player.totalExp = 400;
  h.state.placeBuilding('chicken', 60, 420); // 先有鸡舍，小鸡卡片才可拖出
  h.state.placeBuilding('cow', 180, 420);
  h.ui.panel = 'shop';
  h.ui.shopCategory = 'animals';
  h.redraw();
  const card = h.ui._shopItemRects.chick;
  const gold = h.state.player.gold;

  h.fire('touchstart', card.x + 20, card.y + 20);
  h.fire('touchmove', 180, 420);
  assert.equal(h.ui.placement.valid, false, '错配时预览应非法');
  assert.match(h.ui.placement.reason, /不能住进/);
  h.fire('touchend', 180, 420);
  assert.equal(h.state.player.gold, gold, '错配不扣费');
  assert.equal(h.state.habitats[0].state, 'empty');
});

test('牧场底部栏：聚焦当前建筑栏位，有建筑空栏位显示「买动物」', () => {
  const h = makeHarness();
  h.state.player.totalExp = 30;
  h.state.placeBuilding('chicken', 180, 420);
  h.ui.panel = 'ranch';
  h.redraw();
  // v0.45：牧场从全槽位居中面板改为底部操作栏，只显示当前建筑对应栏位
  assert.equal(h.ui.selectedHabitat, 0, '默认聚焦首个已建栏位');
  assert.equal(h.ui._habitatRects[0].action, 'buyAnimal', '已建鸡舍的空栏位应引导买动物');
  assert.equal(h.ui._habitatRects[1], undefined, '不再一次性列出全部栏位');
});
