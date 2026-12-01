/**
 * v0.7 建造系统重定义 / 商店系统 自动化测试
 *
 * 覆盖：四个商店分页、商店目录与灰显口径、放置合法性（农田/固定建筑/道路/重叠）、
 *       购买落地扣费与效果、非法落点不扣费、长按重摆免费且非法回滚、
 *       存档往返，以及商店拖拽放置 / 长按重摆的真实手势链路。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getBuildingCategories, getShopItems } from '../src/data/ConfigLoader.js';
import { clearStarterField } from './_starter.js';

// ============ Node 环境 polyfill ============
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

function makeHarness(opts = {}) {
  const state = freshGame();
  const renderer = new RenderSystem(createMockCtx(), opts.screenW ?? 400, opts.screenH ?? 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: opts.left ?? 0, top: opts.top ?? 0 }; },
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

/* ==================== 数据模型 ==================== */

test('商店四个分页：养殖建筑 / 生产设施 / 动物 / 装饰', () => {
  const cats = getBuildingCategories();
  assert.deepEqual(Object.keys(cats), ['breeding', 'production', 'animals', 'decoration'], '页签顺序即展示顺序');
  assert.equal(cats.breeding.name, '养殖建筑');
  assert.equal(cats.production.name, '生产设施');
  assert.equal(cats.animals.name, '动物');
  assert.equal(cats.decoration.name, '装饰');

  const items = getShopItems();
  assert.equal(items.plot.category, 'breeding', '种植块属于养殖建筑');
  for (const id of ['chicken', 'cow', 'sheep']) assert.equal(items[id].category, 'breeding', `${id} 属于养殖建筑`);
  for (const id of ['chick', 'calf', 'lamb']) assert.equal(items[id].category, 'animals', `${id} 属于动物分页`);
  assert.deepEqual(
    ['chick', 'calf', 'lamb'].map(id => items[id].animalId),
    ['chicken', 'cow', 'sheep'],
    '动物商品应指向对应的养殖建筑类型',
  );
  assert.equal(items.workshop.category, 'production');
  for (const id of ['flowerbed', 'tree', 'bush']) assert.equal(items[id].category, 'decoration');
  for (const id of ['granary', 'inventory', 'orderBoard']) {
    assert.equal(items[id], undefined, `${id} 为系统默认建筑，不应出现在商店`);
  }
});

test('商店从底部展开：抽屉贴齐视口下沿，四个分页与卡片都在抽屉内', () => {
  const h = makeHarness();
  h.ui.panel = 'shop';
  h.redraw();
  const mr = h.ui._modalRect;
  assert.ok(Math.abs(mr.y + mr.h - h.renderer.viewH) < 0.001, '抽屉下沿必须贴齐安全区底部');
  assert.ok(mr.h < h.renderer.viewH / 2, '抽屉不应占满屏幕，需留出场景拖放空间');
  assert.deepEqual(Object.keys(h.ui._shopCategoryRects), ['breeding', 'production', 'animals', 'decoration']);

  const plot = h.ui._shopItemRects.plot;
  assert.ok(plot, '养殖建筑页应列出种植块');
  assert.ok(plot.y >= mr.y && plot.y + plot.h <= mr.y + mr.h, '卡片必须完整落在抽屉内');

  h.ui.shopCategory = 'animals';
  h.state.player.totalExp = 30; // 解锁小鸡
  h.state.placeBuilding('chicken', 180, 420); // 动物页需先有对应养殖建筑才可购买
  h.redraw();
  assert.ok(h.ui._shopItemRects.chick, '动物页应列出小鸡');
  assert.equal(h.ui._shopItemRects.chicken, undefined, '动物页不应混入养殖建筑');
  assert.equal(h.ui._shopItemRects.plot, undefined, '动物页不应混入种植块');
});

test('商店灰显口径：等级 / 金币 / 已建成 三种原因', () => {
  const g = freshGame();
  const plot = g.getShopViews().find(v => v.id === 'plot');
  assert.equal(plot.available, true);
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').reason, '需 2 级');

  g.player.gold = 10;
  assert.equal(g.getShopViews().find(v => v.id === 'plot').reason, '金币不足');
  g.player.gold = 500;
  g.player.totalExp = 30;
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').available, true);

  assert.equal(g.placeBuilding('workshop', 180, 640).ok, true);
  assert.equal(g.getShopViews().find(v => v.id === 'workshop').reason, '已建成');
  // v0.80：固定价装饰表补齐喷泉/雕像/地标，繁华度依赖可重复购买的装饰沉淀池
  assert.deepEqual(g.getShopViews('decoration').map(v => v.id),
    ['flowerbed', 'tree', 'bush', 'fountain', 'statue', 'landmark']);
});

/* ==================== 放置合法性 ==================== */

test('放置禁区：核心农田 / 固定建筑 / 道路 / 主屋 / 已放置建筑', () => {
  const g = freshGame();
  const cfg = getGameConfig();
  const { originX, originY, halfW, halfH } = cfg.iso;
  assert.equal(g.canPlaceAt(originX, originY), false, '核心农田不可放置');
  for (const key of ['granary', 'barn', 'orderBoard']) {
    const p = cfg.layout.sceneProps[key];
    assert.equal(g.canPlaceAt(p.cx, p.cy), false, `${key} 固定建筑位置不可放置`);
  }
  assert.equal(g.canPlaceAt(200, 0.5 * 200 + 433.5), false, 'T 字横路不可压盖');
  const house = cfg.layout.sceneProps.house;
  assert.equal(g.canPlaceAt(house.cx, house.cy), false, '主屋不可压盖');

  assert.equal(g.canPlaceAt(180, 420), true, '农田下方空地应可放置');
  assert.equal(g.placeBuilding('bush', 180, 420).ok, true);
  assert.equal(g.canPlaceAt(190, 425), false, '已放置建筑周围需留间距');
  assert.equal(g.canPlaceAt(180, 420, 1), true, '重摆时应能排除自身');
});

test('非法落点不扣费、不生成建筑实例', () => {
  const g = freshGame();
  const gold = g.player.gold;
  const r = g.placeBuilding('plot', 110, 0.5 * 110 + 433.5); // 落到 T 字横路上
  assert.equal(r.ok, false);
  assert.match(r.msg, /不能放置/);
  assert.equal(g.player.gold, gold);
  assert.equal(g.placedBuildings.length, 0);
});

/* ==================== 购买落地与效果 ==================== */

test('从商店放置种植块：扣费一次 + 在落点长出真实可耕地（无浮空装饰实例）', () => {
  // 开局粮仓为空：清掉成熟麦田并补种粮，专注验证种植块本身
  const g = clearStarterField(freshGame());
  const gold = g.player.gold;
  const r = g.placeBuilding('plot', 180, 420);
  assert.equal(r.ok, true);
  assert.equal(g.player.gold, gold - 120);
  assert.equal(g.unlockedTiles, 5, 'v0.26 一次购买只新增 1 块耕地（4→5）');
  assert.equal(g.demo.flags.builtPlot, true);
  // v0.20：不再产生 placedBuildings 里的 plot 装饰实例
  assert.equal(g.placedBuildings.length, 0);
  assert.deepEqual(r.tileIndices, [4]);
  // 落点就是一块真实可播种的空耕地
  assert.deepEqual([g.tiles[4].cx, g.tiles[4].cy], [180, 420]);
  assert.equal(g.tiles[4].state, 'empty');
  assert.equal(g.tiles[5], undefined, '不应再生成第二块耕地');
  assert.equal(g.plant(4, 'wheat').ok, true, '新长出的地块立即可播种');
});

test('从商店放置加工坊：解锁加工能力且注册为场景入口', () => {
  const g = freshGame();
  assert.equal(g.placeBuilding('workshop', 180, 640).ok, true);
  assert.equal(g.demo.flags.builtWorkshop, true);
  const h = makeHarness();
  h.state.placedBuildings = [{ uid: 99, shopId: 'workshop', cx: 180, cy: 640 }];
  h.state.demo.flags.builtWorkshop = true;
  h.redraw();
  assert.ok(h.ui._bottomRects.recipe, '放置的加工坊应注册加工入口');
  assert.equal(h.ui._bottomRects.recipe.uid, 99);
});

test('养殖建筑先落地待入住，动物拖到对应建筑才入住', () => {
  const g = freshGame();
  g.player.totalExp = 30; // 2 级解锁鸡舍与小鸡
  assert.equal(g.placeBuilding('chicken', 180, 420).ok, true);
  assert.equal(g.placedBuildings[0].slot, 0);
  assert.equal(g.placedBuildings[0].animalId, null, '建筑落地不自带动物');
  assert.equal(g.habitats[0].state, 'empty', '栏位仍空，等待动物入住');
  assert.equal(g.habitats[1].state, 'empty');

  const gold = g.player.gold;
  assert.equal(g.placeBuilding('chick', 300, 600).ok, false, '动物落在空地不成交');
  assert.equal(g.player.gold, gold, '失败不扣费');

  assert.equal(g.placeBuilding('chick', 180, 420).ok, true, '动物拖到鸡舍入住');
  assert.equal(g.habitats[0].state, 'idle', '入住后等待喂养');
  assert.equal(g.habitats[0].animalId, 'chicken');
  assert.equal(g.placedBuildings[0].animalId, 'chicken');
  assert.equal(g.player.gold, gold - 20, '只扣动物价格');
});

/* ==================== 长按重摆 ==================== */

test('长按重摆：位置改变、不扣费、非法落点保持原位', () => {
  const g = freshGame();
  g.placeBuilding('bush', 180, 420);
  const gold = g.player.gold;
  const b = g.placedBuildings[0];

  assert.equal(g.moveBuilding(b.uid, 180, 640).ok, true);
  assert.deepEqual([b.cx, b.cy], [180, 640]);
  assert.equal(g.player.gold, gold, '重新摆放应免费');

  const r = g.moveBuilding(b.uid, 180, 420 + 0); // 旧位置此时仍合法，但下一次用道路验证非法
  assert.equal(r.ok, true);
  const before = { x: b.cx, y: b.cy };
  const bad = g.moveBuilding(b.uid, 200, 0.5 * 200 + 433.5);
  assert.equal(bad.ok, false);
  assert.deepEqual([b.cx, b.cy], [before.x, before.y], '非法落点应保持原位');
});

/* ==================== 存档 ==================== */

test('存档往返：已放置建筑与 uid 游标正确恢复，种植块坐标随地块保存', () => {
  const g = freshGame();
  g.placeBuilding('plot', 180, 420);
  g.placeBuilding('bush', 180, 640);
  g.save();
  const restored = new GameState();
  restored.init();
  // v0.20：种植块已并入 tiles，不再有装饰实例；只剩 bush
  assert.equal(restored.placedBuildings.length, 1);
  assert.deepEqual(restored.placedBuildings.map(b => b.shopId), ['bush']);
  assert.equal(restored._nextBuildingUid, 2, 'uid 游标应恢复，避免重复 uid');
  assert.equal(restored.unlockedTiles, 5, '建造效果不应重复结算');
  // 落地位置随地块存档保留
  assert.deepEqual([restored.tiles[4].cx, restored.tiles[4].cy], [180, 420]);
  assert.equal(restored.placeBuilding('tree', 100, 640).uid, 2);
});

/* ==================== 手势链路 ==================== */

test('手势：点左下角商店按钮打开商店并切换分类页签', () => {
  const h = makeHarness();
  const sr = h.ui._systemButtonRects.shop;
  assert.ok(sr, '商店应注册在左下角系统按钮热区');
  const sceneRects = Object.keys(h.ui._bottomRects);
  assert.equal(sceneRects.includes('shop'), false, '商店不应出现在场景入口热区');
  h.fire('touchstart', sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.fire('touchend', sr.x + sr.w / 2, sr.y + sr.h / 2);
  assert.equal(h.ui.panel, 'shop');
  h.redraw();
  const deco = h.ui._shopCategoryRects.decoration;
  h.fire('touchstart', deco.x + deco.w / 2, deco.y + deco.h / 2);
  h.fire('touchend', deco.x + deco.w / 2, deco.y + deco.h / 2);
  assert.equal(h.ui.shopCategory, 'decoration');
  h.redraw();
  assert.ok(h.ui._shopItemRects.flowerbed, '装饰分类应列出花坛');
});

test('左下角商店按钮：固定在视口、不随相机移动，起手拖动不平移场景', () => {
  const h = makeHarness();
  const before = { ...h.ui._systemButtonRects.shop };
  h.renderer.setCamera(180, 120);
  h.redraw();
  assert.deepEqual(h.ui._systemButtonRects.shop, before, '商店按钮热区应固定为屏幕坐标');
  assert.equal(h.ui._bottomRects.shop, undefined, '商店不应随场景热区一起平移');

  const camBefore = { ...h.renderer.camera };
  const cx = before.x + before.w / 2, cy = before.y + before.h / 2;
  h.fire('touchstart', cx, cy);
  h.fire('touchmove', cx + 40, cy);   // 从按钮起手拖出
  h.fire('touchend', cx + 40, cy);
  assert.deepEqual(h.renderer.camera, camBefore, '从系统按钮起手不应拖动相机');
  assert.equal(h.ui.panel, null, '拖离按钮松手不应误开商店');

  h.fire('touchstart', cx, cy);
  h.fire('touchend', cx, cy);
  assert.equal(h.ui.panel, 'shop', '轻点按钮应正常打开商店');
});

test('手势：从商店卡片拖入场景 → 落点合法才落地扣费', () => {
  const h = makeHarness();
  const gold = h.state.player.gold;
  const sr = h.ui._systemButtonRects.shop;
  h.fire('touchstart', sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.fire('touchend', sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.redraw();
  const card = h.ui._shopItemRects.plot;
  assert.ok(card, '种植块卡片应可拖出');
  assert.ok(card.y > h.renderer.viewH - 300, '卡片应位于底部抽屉，而不是居中弹窗');

  // 第一次拖到核心农田：非法落点，不扣费
  h.fire('touchstart', card.x + 20, card.y + 20);
  h.fire('touchmove', 110, 220);
  h.fire('touchend', 110, 220);
  assert.equal(h.state.placedBuildings.length, 0, '农田上不应落地');
  assert.equal(h.state.player.gold, gold, '非法落点不扣费');

  // 第二次拖到空地：落地成功
  const card2 = h.ui._shopItemRects.plot;
  h.fire('touchstart', card2.x + 20, card2.y + 20);
  h.fire('touchmove', 120, 420);
  h.fire('touchend', 120, 420);
  h.redraw();
  assert.equal(h.state.unlockedTiles, 5, '应在落点新增 1 块耕地');
  // 拖放点 (120,420) 靠近田格，自动吸附到等距空位 (110,388)
  assert.deepEqual([h.state.tiles[4].cx, h.state.tiles[4].cy], [120, 420], '附近无可吸附田格时落在拖放点');
  assert.equal(h.state.player.gold, gold - 120);
  assert.equal(h.ui.placement, null, '落地后应退出放置模式');
});

test('手势：点商店卡片进入放置模式 → 点击场景落点完成购买', () => {
  const h = makeHarness();
  h.ui.panel = 'shop';
  h.redraw();
  const card = h.ui._shopItemRects.plot;
  h.input.handleTap(card.x + 20, card.y + 20);
  assert.ok(h.ui.placement, '点卡片应进入放置模式');
  assert.equal(h.ui.panel, null);
  assert.equal(h.state.player.gold, 500, '拿起卡片尚未扣费');
  h.input.handleTap(120, 420);
  assert.equal(h.state.unlockedTiles, 5);
  assert.deepEqual([h.state.tiles[4].cx, h.state.tiles[4].cy], [120, 420], '开局 4 块地不在吸附半径内，按落点放置');
  assert.equal(h.state.player.gold, 380);
});

test('缩放屏 + 画布偏移时，放置模式点击落点仍按设计坐标换算', () => {
  // 屏幕 800×1440（2 倍），画布左上角偏移 (20,10)；设计坐标 (120,420) 对应屏幕 (260,850)
  const h = makeHarness({ screenW: 800, screenH: 1440, left: 20, top: 10 });
  h.ui.panel = 'shop';
  h.redraw();
  const card = h.ui._shopItemRects.plot;
  const toClient = (x, y) => [20 + x * 2, 10 + y * 2];

  h.fire('touchstart', ...toClient(card.x + 20, card.y + 20));
  h.fire('touchend', ...toClient(card.x + 20, card.y + 20));
  assert.ok(h.ui.placement, '轻点卡片应保留放置模式');

  h.fire('touchstart', ...toClient(120, 420));
  h.fire('touchend', ...toClient(120, 420));
  assert.equal(h.state.unlockedTiles, 5, '点击应在设计坐标 (120,420) 附近新增耕地');
  // 设计坐标换算正确（非屏幕像素），再叠加种植块田格吸附
  assert.deepEqual([h.state.tiles[4].cx, h.state.tiles[4].cy], [120, 420]);
  assert.equal(h.state.player.gold, 380);
});

test('手势：长按已放置建筑并拖动 → 重新摆放且免费', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const uid = h.state.placedBuildings[0].uid;
  const rect = h.ui._placedBuildingRects[uid];
  const gold = h.state.player.gold;

  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    h.fire('touchstart', rect.x + rect.w / 2, rect.y + rect.h / 2);
    fake += 2600; // v0.36：预备期 500ms + 长按门槛 2 秒
    h.fire('touchmove', 180, 640);
    h.fire('touchend', 180, 640);
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [180, 640]);
  assert.equal(h.state.player.gold, gold);
  assert.equal(h.ui._reposition, null);
});

test('手势：轻点已放置建筑不会误触发重摆', () => {
  const h = makeHarness();
  h.state.placeBuilding('bush', 180, 420);
  h.redraw();
  const uid = h.state.placedBuildings[0].uid;
  const rect = h.ui._placedBuildingRects[uid];
  h.fire('touchstart', rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.fire('touchend', rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.deepEqual([h.state.placedBuildings[0].cx, h.state.placedBuildings[0].cy], [180, 420]);
  assert.equal(h.ui.panel, null);
});
