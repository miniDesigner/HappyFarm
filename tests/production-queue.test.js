/**
 * v0.50 生产队列、道具图标与饲料仓储测试
 *
 * v0.48 覆盖：初始 3 队列、解锁 4/5 条、按格取出、存档迁移、围栏标牌移除。
 * v0.50 新增口径：队列**串行**（只最左加工，其余排队、取出后左移补位）、
 *       标题不显示 3/5、解锁格接在队列框后、全道具图标、饲料归仓库。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';
import { getGoods } from '../src/data/ConfigLoader.js';

const DESIGN_W = 400, DESIGN_H = 720;
const SAVE_KEY = 'happyfarm_save_v1';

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
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

/** 记录 fillText 的 ctx，用于断言场景里不再出现 n/capacity 标牌 */
function createRecordingCtx() {
  const texts = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop === 'fillText') return (txt) => texts.push(String(txt));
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

function makeHarness(ctx = createMockCtx()) {
  const state = freshGame();
  const renderer = new RenderSystem(ctx, DESIGN_W, DESIGN_H);
  const ui = {
    panel: null, selectedTile: null, selectedHabitat: null, toast: null, fx: [], time: 0,
    shopCategory: 'production', placement: null, _reposition: null,
    _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();
  return { state, renderer, ui, input, redraw };
}

function tap(h, x, y) {
  h.redraw();
  h.input.handleTap(x, y);
  h.redraw();
}

function finishAll(ws, now) {
  ws.slots.forEach((s, i) => {
    if (s.state === SLOT_STATE.PROCESSING) s.startedAt = now - 100;
  });
  return ws.refresh(now);
}

// ============ 1) 初始 3 队列并行 ============

test('v0.48：加工坊初始 3 条队列，可连续排 3 个面包，第 4 个被拦截', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.addGood('wheat', 30);
  assert.equal(g.workshop.unlocked, 3);
  assert.equal(g.workshop.idleCount(), 3);

  for (let i = 0; i < 3; i++) assert.equal(g.startProcess('bread').ok, true, `第 ${i + 1} 条队列应可排入`);
  assert.equal(g.workshop.idleCount(), 0);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED, SLOT_STATE.QUEUED],
    'v0.50：只有最左加工，其余排队');
  assert.equal(g.player.getGood('wheat'), 30 - 9, '三份原料分别扣除');
  const blocked = g.startProcess('bread');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.msg, '生产队列已满', '三条都在加工时应提示队列已满');

  finishAll(g.workshop, g.now());
  const blockedDone = g.startProcess('bread');
  assert.equal(blockedDone.ok, false);
  assert.equal(blockedDone.msg, '请先取出成品', '全有成品但无空位时提示先取出');
});

test('v0.50：饲料厂同样串行排产，与工坊互不占用', () => {
  const g = freshGame();
  assert.equal(g.placeBuilding('feedmill', 180, 420).ok, true);
  g.player.totalExp = 100; // 鸡饲料 2 级解锁
  g.player.addGood('corn', 30);
  assert.equal(g.feedMill.unlocked, 3);
  for (let i = 0; i < 3; i++) assert.equal(g.startFeedProcess('chickenFeed').ok, true);
  assert.equal(g.feedMill.idleCount(), 0);
  assert.deepEqual(g.feedMill.slots.map(s => s.state),
    [SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED, SLOT_STATE.QUEUED]);
  assert.equal(g.workshop.idleCount(), 3, '饲料厂不占用工坊队列');
});

// ============ 2) 钻石解锁 ============

test('v0.48：钻石解锁第 4/5 条队列（10 / 20），最多 5 条', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.diamonds = 30;

  const first = g.unlockProductionQueue('workshop');
  assert.equal(first.ok, true);
  assert.equal(g.workshop.unlocked, 4);
  assert.equal(g.player.diamonds, 20, '第 4 条扣 10 钻');
  assert.ok(first.msg.includes('第 4 条'));

  const second = g.unlockProductionQueue('workshop');
  assert.equal(second.ok, true);
  assert.equal(g.workshop.unlocked, 5);
  assert.equal(g.player.diamonds, 0, '第 5 条扣 20 钻');

  const third = g.unlockProductionQueue('workshop');
  assert.equal(third.ok, false);
  assert.match(third.msg, /上限/);
  assert.equal(g.workshop.unlocked, 5);
  assert.equal(g.feedMill.unlocked, 3, '两栋生产建筑队列各自独立');
});

test('v0.48：钻石不足不解锁、不扣费', () => {
  const g = freshGame();
  assert.equal(g.placeBuilding('feedmill', 180, 420).ok, true);
  g.player.diamonds = 9;
  const r = g.unlockProductionQueue('feedmill');
  assert.equal(r.ok, false);
  assert.match(r.msg, /钻石不足/);
  assert.equal(g.feedMill.unlocked, 3);
  assert.equal(g.player.diamonds, 9);
});

// ============ 3) 按队列取出 ============

test('v0.62：完成后不收取也自动续产，成品留原格按格取出', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.addGood('wheat', 30);
  for (let i = 0; i < 3; i++) g.startProcess('bread');
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED, SLOT_STATE.QUEUED]);

  // 只让第一条到期：不点收取，第二条也应立刻开工
  const now = g.now();
  const first = g.workshop.slots[0];
  // 第一条刚完成 5 秒：续产项已开工但尚未到期
  first.startedAt = now - first.processTime - 5;
  assert.equal(g.workshop.refresh(now), 1);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.DONE, SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED],
    '成品未取也不阻塞排队项自动开工');
  assert.equal(g.workshop.slots[1].startedAt, first.startedAt + first.processTime,
    '续产项从上一项完成时刻起算');

  const before = g.player.getGood('bread');
  const r = g.collectProcess(0);
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('bread'), before + 1);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.IDLE, SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED],
    '取出只清空原格，不再整体左移');

  // 第二条到期后第三条自动续产，再按格取出
  const now2 = g.now();
  const second = g.workshop.slots[1];
  second.startedAt = now2 - second.processTime - 5;
  assert.equal(g.workshop.refresh(now2), 1);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.IDLE, SLOT_STATE.DONE, SLOT_STATE.PROCESSING]);
  assert.equal(g.collectProcess(1).ok, true);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.IDLE, SLOT_STATE.IDLE, SLOT_STATE.PROCESSING]);
});

test('v0.62：离线较久时串行连续结算，三条排队道具一次全部完成', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.addGood('wheat', 30);
  for (let i = 0; i < 3; i++) g.startProcess('bread');
  const now = g.now();
  g.workshop.slots[0].startedAt = now - 100;
  assert.equal(finishAll(g.workshop, now), 3, '一次刷新跨过三条串行队列');
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.DONE, SLOT_STATE.DONE, SLOT_STATE.DONE]);
  assert.equal(g.workshop.hasProcessing(), false);
  assert.equal(g.workshop.idleCount(), 0);

  // 腾出空位后新订单可以立即开工，不被待取成品阻塞
  assert.equal(g.collectProcess(0).ok, true);
  assert.equal(g.startProcess('bread').ok, true);
  assert.equal(g.workshop.slots[0].state, SLOT_STATE.PROCESSING);
});

test('v0.62：每个完成格都注册取出热区，点任意格只清该格', () => {
  const h = makeHarness();
  const g = h.state;
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.addGood('wheat', 30);
  for (let i = 0; i < 3; i++) g.startProcess('bread');
  finishAll(g.workshop, g.now());

  h.ui.panel = 'recipe';
  h.redraw();
  assert.deepEqual(Object.keys(h.ui._recipeCollectRects).sort(), ['0', '1', '2'],
    '自动续产后三条都完成，三格各自可点取');
  const rect = h.ui._recipeCollectRects[1];
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.deepEqual(g.workshop.slots.map(s => s.state),
    [SLOT_STATE.DONE, SLOT_STATE.IDLE, SLOT_STATE.DONE],
    '点中间格只清中间，左右成品保持原位');
  assert.equal(g.player.getGood('bread'), 1);
});

test('v0.50：标题无 3/5，解锁格接在队列框之后且热区仍可点击', () => {
  const { ctx, texts } = createRecordingCtx();
  const h = makeHarness(ctx);
  const g = h.state;
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.diamonds = 30;
  g.player.addGood('wheat', 9);
  assert.equal(g.startProcess('bread').ok, true);
  finishAll(g.workshop, g.now());
  h.ui.panel = 'recipe';
  h.redraw();

  assert.ok(!texts.some(t => /生产队列\s*\d+\/\d+/.test(t)), '标题不再显示 3/5');
  assert.ok(texts.includes('生产队列'), '标题本身保留');
  const ur = h.ui._recipeUnlockRect;
  const cr = h.ui._recipeCollectRects[0];
  assert.ok(ur && cr, '解锁格与完成格热区都应存在');
  assert.equal(ur.y, cr.y, '解锁格与队列格同一行');
  assert.equal(ur.h, cr.h, '解锁格与队列格同高');
  assert.ok(ur.x >= cr.x + cr.w, '解锁格排在队列格右侧，不再是标题按钮');
  tap(h, ur.x + ur.w / 2, ur.y + ur.h / 2);
  assert.equal(g.workshop.unlocked, 4);
  assert.equal(g.player.diamonds, 20);
});

test('v0.50：面板解锁格点击生效，满 5 条后不再注册解锁热区', () => {
  const h = makeHarness();
  const g = h.state;
  g.demo.flags.builtWorkshop = true;
  g.player.diamonds = 30;
  h.ui.panel = 'recipe';
  h.redraw();
  const ur = h.ui._recipeUnlockRect;
  assert.ok(ur, '未满时注册解锁热区');
  tap(h, ur.x + ur.w / 2, ur.y + ur.h / 2);
  assert.equal(g.workshop.unlocked, 4);
  assert.equal(g.player.diamonds, 20);

  g.unlockProductionQueue('workshop');
  h.redraw();
  assert.equal(h.ui._recipeUnlockRect, null, '满 5 条后解锁热区消失');
});

// ============ 4) 存档兼容 ============

test('v0.48：队列数与各格状态随存档往返', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 400;
  g.player.diamonds = 30;
  g.unlockProductionQueue('workshop');
  g.player.addGood('wheat', 9);
  g.startProcess('bread');
  g.startProcess('bread');
  SaveSystem.save(g);

  const restored = new GameState();
  restored.init();
  assert.equal(restored.workshop.unlocked, 4);
  assert.equal(restored.workshop.slots.length, 4);
  assert.deepEqual(restored.workshop.slots.map(s => s.state),
    [SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED, SLOT_STATE.IDLE, SLOT_STATE.IDLE]);
  assert.equal(restored.player.diamonds, 20);
});

test('v0.50：旧并行存档迁移，多余加工中转排队，读档只保留一条在制', () => {
  const g = freshGame();
  SaveSystem.save(g);
  const payload = JSON.parse(localStorage.getItem(SAVE_KEY));
  const t = g.now();
  payload.workshop = {
    unlocked: 3,
    slots: [0, 1, 2].map(i => ({
      state: SLOT_STATE.PROCESSING, recipeId: 'bread', startedAt: t - i,
      processTime: 15, outputGood: 'bread', outputAmount: 1,
    })),
  };
  localStorage.setItem(SAVE_KEY, JSON.stringify(payload));

  const restored = new GameState();
  restored.init();
  assert.deepEqual(restored.workshop.slots.map(s => s.state),
    [SLOT_STATE.PROCESSING, SLOT_STATE.QUEUED, SLOT_STATE.QUEUED]);
  assert.equal(restored.workshop.slots[1].startedAt, t - 1, '排队项保留原起手时间，补位时折算进度');
});

test('v0.48：旧单槽存档迁移到第 1 条队列，其余补空', () => {
  const g = freshGame();
  SaveSystem.save(g);
  const payload = JSON.parse(localStorage.getItem(SAVE_KEY));
  payload.workshop = {
    state: SLOT_STATE.PROCESSING, recipeId: 'bread',
    startedAt: g.now(), processTime: 15, outputGood: 'bread', outputAmount: 1,
  };
  localStorage.setItem(SAVE_KEY, JSON.stringify(payload));

  const old = new GameState();
  old.init();
  assert.equal(old.workshop.unlocked, 3);
  assert.equal(old.workshop.state, SLOT_STATE.PROCESSING);
  assert.equal(old.workshop.slots[1].state, SLOT_STATE.IDLE);
  assert.equal(old.workshop.slots[2].state, SLOT_STATE.IDLE);
});

// ============ 5) 围栏标牌移除 ============

test('v0.48：场景中的养殖围栏不再绘制 n/capacity 或「空闲围栏」标牌', () => {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  g.player.totalExp = 400;
  assert.equal(g.placeBuilding('chicken', 220, 420).ok, true);
  g.habitats[0].addAnimal('chick', 10, 7, 6);

  const { ctx, texts } = createRecordingCtx();
  const renderer = new RenderSystem(ctx, DESIGN_W, DESIGN_H);
  const ui = { panel: null, fx: [], time: 0, toast: null };
  renderer.render(g, ui);

  assert.ok(!texts.some(t => /^\d+\/\d+$/.test(t)), '不应出现 1/7 之类数量标牌');
  assert.ok(!texts.includes('空闲围栏'), '不应出现空闲围栏标牌');
  assert.ok(g.habitats[0].animals.length === 1, '容量逻辑不受标牌移除影响');
});

// ============ 6) v0.50 道具图标与饲料仓储 ============

test('v0.50：所有商品补齐图标，仓库/粮仓/订单/队列显示同一套图标', () => {
  const goods = getGoods();
  for (const [id, meta] of Object.entries(goods)) {
    assert.ok(meta.icon, `${id} 应有图标`);
  }

  const { ctx, texts } = createRecordingCtx();
  const h = makeHarness(ctx);
  h.state.player.totalExp = 400;
  h.state.player.addGood('chickenFeed', 2);
  h.state.player.addGood('egg', 1);
  h.state.player.addGood('wheat', 9);

  h.ui.panel = 'inventory';
  h.redraw();
  assert.ok(texts.includes('🥣'), '仓库应显示饲料图标');
  assert.ok(texts.includes('🥚'), '仓库应显示副产品图标');

  h.ui.panel = 'granary';
  h.redraw();
  assert.ok(texts.includes('🌾'), '粮仓应显示作物图标');

  h.ui.panel = 'orders';
  h.redraw();
  assert.ok(texts.some(t => t.includes('🥚鸡蛋')), 'Demo 期间唯一鸡蛋订单需求应带道具图标');

  h.state.demo.flags.builtWorkshop = true;
  assert.equal(h.state.startProcess('bread').ok, true);
  h.ui.panel = 'recipe';
  h.redraw();
  assert.ok(texts.includes('🍞'), '生产队列格应显示产出道具图标');
});

test('v0.50：饲料是道具、产出入仓库，喂养也从仓库扣除', () => {
  const g = freshGame();
  assert.equal(getGoods().chickenFeed.type, 'feed');
  assert.equal(g.player.getStoreOf('chickenFeed'), 'warehouse');

  assert.equal(g.placeBuilding('feedmill', 180, 420).ok, true);
  g.player.totalExp = 400;
  g.player.addGood('corn', 9);
  assert.equal(g.startFeedProcess('chickenFeed').ok, true);
  finishAll(g.feedMill, g.now());
  assert.equal(g.collectFeedProcess(0).ok, true);

  assert.equal(g.player.inventory.chickenFeed, 4, '产出的鸡饲料进仓库');
  assert.equal(g.player.granary.chickenFeed, undefined, '饲料不进粮仓');

  g.player.totalExp = 400;
  assert.equal(g.placeBuilding('chicken', 320, 520).ok, true);
  assert.equal(g.habitats[0].addAnimal('chicken', 10, 7, 6).ok, true);
  assert.equal(g.feedHabitat(0).ok, true);
  assert.equal(g.player.inventory.chickenFeed, 3, '喂养扣仓库鸡饲料');
});
