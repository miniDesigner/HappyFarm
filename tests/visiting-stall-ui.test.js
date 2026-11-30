/**
 * v0.65 参观摊位界面统一专项（v0.68 补充统一框体断言）
 *
 * 覆盖：参观态与玩家摊位共用同一 8 槽网格（窗体/卡片/按钮几何一致）、
 *       参观态只注册购买热区且空槽/锁槽只读、最多 8 件商品自适应、
 *       每日限购与金币不足时按钮灰显、关闭后不残留热区、
 *       在售卡片统一金色边框且不再单独标记 Demo 作物。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getSocialConfig } from '../src/data/ConfigLoader.js';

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
  const strokes = [];
  const base = {
    setTransform() {}, scale() {}, save() {}, restore() {},
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
    fillText(t) { texts.push(String(t)); },
    stroke() { strokes.push({ color: base.strokeStyle, width: base.lineWidth }); },
  };
  const ctx = new Proxy(base, {
    get(target, prop) { return prop in target ? target[prop] : () => {}; },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return { ctx, texts, strokes };
}

function makeHarness() {
  const state = freshGame();
  const { ctx, texts, strokes } = makeCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  return { state, renderer, ui, input, texts, strokes, redraw: () => renderer.render(state, ui) };
}

const cloneRect = (r) => ({ x: r.x, y: r.y, w: r.w, h: r.h });

test('v0.65：参观摊位与我的摊位共用 8 槽网格，按钮几何一致且参观态只读', async () => {
  const h = makeHarness();
  await h.state.visitFriend('moruo');
  h.ui.panel = 'friendStall';
  h.redraw();

  // 窗体尺寸与玩家摊位一致，不再随商品数改变高度
  assert.deepEqual(h.ui._modalRect, { x: 12, y: 120, w: 376, h: 480 });
  assert.ok(h.texts.includes('摩若的摊位'));
  assert.ok(h.texts.some(t => t === '参观态不可解锁'), '锁槽说明参观态不可解锁');
  assert.ok(!h.texts.some(t => /Demo 需要/.test(t)), '不再单独标记 Demo 作物');
  assert.ok(h.texts.some(t => /剩余 6/.test(t)), '玉米行统一显示剩余数量');
  assert.ok(!h.texts.some(t => /种子/.test(t)), '摊位不再出现种子道具');
  assert.ok(h.strokes.some(s => s.color === '#E0B96A' && s.width === 2), '在售卡片使用统一金色边框');
  assert.ok(!h.strokes.some(s => s.color === '#6BAE55' || s.color === '#3F7C32'), '没有 Demo 专属绿色标记');
  assert.deepEqual(h.ui._stallSlotRects, {}, '参观态不注册玩家空槽上架热区');
  assert.deepEqual(h.ui._stallUnlockRects, {}, '参观态不注册钻石解锁热区');
  assert.deepEqual(h.ui._stallTakeRects, {}, '参观态不注册取下返还热区');

  const buy = h.ui._friendGoodRects.wheat;
  assert.ok(buy, '摩若小麦有购买热区');
  assert.ok(h.texts.includes('暂无商品'), '未上架槽沿用玩家摊位的空槽表现');

  // 我的摊位同槽放一件小麦，按钮矩形应与参观态的购买按钮完全重合
  h.state.leaveFriendFarm();
  h.state.player.addGood('wheat', 2);
  assert.equal(h.state.listStallGood(0, 'wheat', 1, 5).ok, true);
  h.ui.panel = 'stall';
  h.texts.length = 0; // 文本捕获是累计的，主人态重新取样
  h.redraw();
  assert.deepEqual(h.ui._modalRect, { x: 12, y: 120, w: 376, h: 480 }, '两种摊位窗体一致');
  assert.deepEqual(cloneRect(h.ui._stallTakeRects[0]), cloneRect(buy),
    '取下按钮与参观态购买按钮位置/尺寸完全一致');
  assert.ok(h.texts.includes('取下返还'), '主人态仍是取下返还');
  assert.ok(!h.texts.includes('参观态不可解锁'), '主人态显示可解锁按钮');
});

test('v0.65：参观态点击同位置按钮完成购买，限购/缺钱时热区消失', async () => {
  const h = makeHarness();
  await h.state.visitFriend('moruo');
  h.ui.panel = 'friendStall';
  h.redraw();
  const rect = h.ui._friendGoodRects.wheat;
  const gold = h.state.player.gold;
  h.input.handleTap(rect.x + rect.w / 2, rect.y + rect.h / 2);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.state.player.gold, gold - 5);
  assert.equal(h.state.player.getGood('wheat'), 1);

  const limit = getSocialConfig().dailyBuyLimit || 5;
  h.state.social.dailyBuyCount = limit;
  h.redraw();
  assert.deepEqual(h.ui._friendGoodRects, {}, '达每日上限后不再注册购买热区');

  h.state.social.dailyBuyCount = 0;
  h.state.player.gold = 0;
  h.redraw();
  assert.deepEqual(h.ui._friendGoodRects, {}, '金币不足时不再注册购买热区');
});

test('v0.65：好友摊位有 8 件商品时全部入格，无锁槽；关闭后热区清空', async () => {
  const h = makeHarness();
  await h.state.visitFriend('moruo');
  const ids = ['wheat', 'corn', 'egg', 'bread', 'carrot', 'chickenFeed', 'milk', 'wool'];
  h.state.social.visiting.stall = ids.map(goodId => ({ goodId, price: 5, stock: 3 }));
  for (const id of ids) h.state.social.stalls.moruo[id] = 3;

  h.ui.panel = 'friendStall';
  h.redraw();
  assert.equal(Object.keys(h.ui._friendGoodRects).length, 8, '8 件商品全部可购买');
  assert.ok(!h.texts.includes('参观态不可解锁'), '8 件商品占满 8 槽，不出现锁槽');

  h.ui.panel = null;
  h.redraw();
  assert.deepEqual(h.ui._friendGoodRects, {}, '关闭弹窗后购买热区不残留');
});
