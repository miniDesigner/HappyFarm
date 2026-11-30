/**
 * v0.64 Demo 社交拓展专项（GDD §12.1，v0.69 修订）
 *
 * STEP12 摩若来信弹窗 → STEP13 好友列表参观摩若农场 → STEP14 摩若摊位买小麦/玉米。
 * 覆盖：私信文案单一来源、已读一次性推进、待弹窗判定、参观/购买计数口径、
 *       播种只消耗粮仓同名作物（种子道具已移除）、订单锁定延续到 14 步完成、
 *       UI 热区（来信按钮 / 4 件商品摊位）与存档往返。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import Game from '../src/game/Game.js';
import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getDemoSteps, getGameConfig, getMoruoMessageConfig } from '../src/data/ConfigLoader.js';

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

/** 直接把 Demo 放到指定步骤，避免每次复刻前十一步 */
function atStep(step) {
  const g = freshGame();
  g.demo.step = step;
  g.demo.completed = false;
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
  const state = atStep(12);
  const { ctx, texts } = makeCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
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

// ============ 配置与私信 ============

test('v0.67：14 步 Demo 的 STEP14 改为买小麦/玉米，摊位不再有种子', () => {
  const steps = getDemoSteps();
  assert.equal(steps.length, 14);
  assert.deepEqual(steps.slice(11).map(s => s.goal), [
    { moruoMessageRead: 1 },
    { visitedMoruo: 1 },
    { boughtWheat: 1, boughtCorn: 1 },
  ]);
  assert.equal(steps[13].title, '购买农作物');
  const msg = getMoruoMessageConfig();
  assert.match(msg.title, /摩若/);
  assert.ok(msg.lines.join('').includes('欢迎'), '私信要有欢迎语');
  assert.ok(msg.lines.join('').includes('摊位'), '私信要引导去摊位');
  assert.ok(msg.lines.join('').includes('小麦') && msg.lines.join('').includes('玉米'));
  assert.ok(!msg.lines.join('').includes('种子'), '来信不再提种子');

  const stall = getGameConfig().social.stall.goods;
  assert.ok(stall.find(g => g.goodId === 'wheat' && g.price > 0 && g.stock > 0));
  assert.ok(stall.find(g => g.goodId === 'corn' && g.price > 0 && g.stock > 0));
  assert.ok(!stall.some(g => /Seed$/.test(g.goodId)), '摊位没有种子商品');
});

test('v0.64：来信一次推进 STEP12，重复已读不重复发奖；待弹窗只在未读时为真', () => {
  const g = atStep(12);
  assert.equal(g.hasPendingMoruoMessage(), true);
  const gold = g.player.gold;
  assert.equal(g.readMoruoMessage().ok, true);
  assert.equal(g.demo.flags.moruoMessageRead, true);
  assert.equal(g.getDemoView().step, 13, '已读即完成 STEP12');
  assert.equal(g.player.gold, gold + 20, 'STEP12 奖励 20 金');
  assert.equal(g.hasPendingMoruoMessage(), false);
  assert.equal(g.readMoruoMessage().ok, false, '同一封来信不能重复领奖');
  assert.equal(g.player.gold, gold + 20);

  const complete = atStep(12);
  complete.demo.completed = true;
  assert.equal(complete.hasPendingMoruoMessage(), false, 'Demo 已通关不再弹信');
});

// ============ 参观 / 购买计数 ============

test('v0.64：参观摩若才计入 STEP13，参观其他玩家不误计', async () => {
  const g = atStep(13);
  await g.visitFriend('moruo');
  assert.equal(g.getDemoView().step, 14, '参观摩若后进入买作物步骤');
  assert.equal(g.demo.counters.visitedMoruo, 1);

  const other = freshGame();
  other.demo.step = 13;
  other.social.newspaper = {
    owners: {
      post_x: {
        friend: { id: 'post_x', name: '别人', avatar: '🌱', level: 2, title: '农夫' },
        farm: { gold: 100, crops: 1, animals: 0, workshops: 0, stall: [] },
      },
    },
  };
  assert.equal((await other.visitFriend('post_x')).ok, true);
  assert.equal(other.demo.counters.visitedMoruo, 0, '非摩若参观不推进 Demo');
});

test('v0.67：摩若摊位买齐小麦+玉米完成 STEP14；别处买同一种不算', async () => {
  const g = atStep(14);
  assert.equal(g.social.visiting, null);
  assert.equal(g.isDemoOrderLocked(), false, '鸡蛋订单交付后订单已解锁');
  assert.equal((await g.visitFriend('moruo')).ok, true);

  const gold = g.player.gold;
  const wheat = await g.buyFriendGood('wheat');
  assert.equal(wheat.ok, true);
  assert.equal(wheat.cost, 5);
  assert.equal(g.player.getGood('wheat'), 1, '小麦进粮仓、可直接播种');
  assert.equal(g.player.getStoreOf('wheat'), 'granary');
  assert.equal(g.getDemoView().step, 14, '只买一种还没完成');
  assert.equal((await g.buyFriendGood('corn')).ok, true);
  assert.equal(g.getDemoView().completed, true, '两种都买到才通关');
  assert.equal(g.isDemoOrderLocked(), false, '通关后订单保持正常');
  assert.equal(g.player.gold, gold - 5 - 15 + 50, '扣除两笔作物，领 STEP14 奖励');

  const other = atStep(14);
  other.social.newspaper = {
    owners: {
      post_y: {
        friend: { id: 'post_y', name: '邻居', avatar: '🌱', level: 2, title: '农夫' },
        farm: { gold: 100, crops: 1, animals: 0, workshops: 0, stall: [{ goodId: 'wheat', price: 5, stock: 4 }] },
      },
    },
  };
  await other.visitFriend('post_y');
  assert.equal((await other.buyFriendGood('wheat')).ok, true);
  assert.equal(other.demo.counters.boughtWheat, 0, '非摩若摊位买作物不计入 Demo');
});

// ============ 播种只用收获物 ============

test('v0.67：播种只消耗粮仓同名作物，种子道具已彻底不存在', () => {
  const g = freshGame();
  for (const tile of g.tiles) tile.clear();
  assert.equal(g.player.getGood('wheat'), 0);
  assert.equal(g.player.getGood('wheatSeed'), 0, '新档没有小麦种子');
  assert.equal(g.player.getGood('cornSeed'), 0, '新档没有玉米种子');
  assert.match(g.plant(0, 'wheat').msg, /买小麦/, '无种粮时引导去摊位买小麦本身');

  g.player.addGood('wheat', 2);
  assert.equal(g.plant(0, 'wheat').ok, true);
  assert.equal(g.player.getGood('wheat'), 1, '只扣一份粮仓作物');
  assert.equal(g.tiles[0].cropId, 'wheat');
});

// ============ UI 热区 ============

test('v0.64：来信弹窗绘制欢迎文案，点「知道了」即已读推进；✕ 同样算已读', () => {
  const h = makeHarness();
  h.ui.panel = 'moruoMessage';
  h.redraw();
  assert.ok(h.texts.some(t => /摩若的来信/.test(t)));
  assert.ok(h.texts.some(t => /欢迎/.test(t) && /参观/.test(t)));
  assert.ok(h.texts.some(t => /小麦/.test(t) && /玉米/.test(t)));
  assert.ok(!h.texts.some(t => /种子/.test(t)), '来信不再提种子');
  const rect = h.ui._moruoMessageReadRect;
  assert.ok(rect && rect.w >= 44 && rect.h >= 44, '来信按钮触摸友好');

  h.fire('touchend', rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.ui.panel, null);
  assert.equal(h.state.demo.flags.moruoMessageRead, true);
  assert.equal(h.state.getDemoView().step, 13);

  const h2 = makeHarness();
  h2.ui.panel = 'moruoMessage';
  h2.redraw();
  const close = h2.ui._modalClose;
  h2.fire('touchend', close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h2.state.demo.flags.moruoMessageRead, true, '点关闭也算读完来信');
});

test('v0.67：摩若摊位弹窗展示 4 件商品，小麦/玉米都可点购买', async () => {
  const h = makeHarness();
  await h.state.visitFriend('moruo');
  h.redraw();
  const sr = h.ui._friendStallRect;
  const p = h.renderer.worldToDesign(sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.input.handleTap(p.x, p.y);
  h.redraw();
  assert.equal(h.ui.panel, 'friendStall');
  assert.ok(h.ui._friendGoodRects.wheat, '小麦有购买热区');
  assert.ok(h.ui._friendGoodRects.corn, '玉米有购买热区');
  assert.ok(!h.ui._friendGoodRects.wheatSeed && !h.ui._friendGoodRects.cornSeed, '没有种子热区');
  assert.ok(!h.texts.some(t => /Demo 需要/.test(t)), 'Demo 作物不再单独标记');
  assert.ok(h.texts.some(t => /剩余 5|剩余 6/.test(t)), '小麦/玉米行统一显示剩余数量');

  const rect = h.ui._friendGoodRects.wheat;
  const gold = h.state.player.gold;
  h.input.handleTap(rect.x + 6, rect.y + 6);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.state.player.getGood('wheat'), 1);
  assert.equal(h.state.player.gold, gold - 5);
});

// ============ 主循环自动弹出 ============

test('v0.64：主循环在无面板时自动弹出摩若来信（防止未定义变量导致循环停摆）', () => {
  const state = atStep(12);
  const game = Object.create(Game.prototype);
  let renderedPanel = null;
  game.state = state;
  game.ui = { panel: null, fx: [], time: 0, toast: null };
  game.renderer = { render(s, ui) { renderedPanel = ui.panel; } };
  game._running = true;
  game._lastFrame = 0;
  const oldRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  try {
    game._loop(16);
  } finally {
    if (oldRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = oldRaf;
  }
  assert.equal(renderedPanel, 'moruoMessage', '主循环应把来信面板交给渲染层');
  assert.equal(game.ui.panel, 'moruoMessage');
});

// ============ 存档 ============

test('v0.67：来信已读与买作物计数随档保存，读档不补发奖励', async () => {
  const g = atStep(14);
  g.readMoruoMessage();
  await g.visitFriend('moruo');
  await g.buyFriendGood('wheat');
  await g.buyFriendGood('corn');
  assert.equal(g.getDemoView().completed, true);
  const gold = g.player.gold, diamonds = g.player.diamonds;
  g.save();

  const restored = new GameState().init();
  assert.equal(restored.demo.flags.moruoMessageRead, true);
  assert.equal(restored.demo.counters.visitedMoruo, 1);
  assert.equal(restored.demo.counters.boughtWheat, 1);
  assert.equal(restored.demo.counters.boughtCorn, 1);
  assert.equal(restored.getDemoView().completed, true);
  assert.equal(restored.player.gold, gold, '读档不重复发 Demo 奖励');
  assert.equal(restored.player.diamonds, diamonds);
  assert.equal(restored.hasPendingMoruoMessage(), false);
});
