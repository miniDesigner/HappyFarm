/**
 * v0.67 种子体系移除专项
 *
 * 覆盖：小麦/玉米种子从道具表、道具类型、摩若摊位彻底消失；
 *       播种只消耗粮仓同名收获物；旧档种子库存 1:1 折算成作物、
 *       Demo STEP14 的旧计数迁移到「买小麦/玉米」；
 *       摊位数量仍并到名称行（v0.66 口径保持）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import {
  getGoods, getItemTypes, getGameConfig, getDemoSteps,
} from '../src/data/ConfigLoader.js';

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

function makeHarness() {
  const state = freshGame();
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
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  return { state, renderer, ui, input, texts, redraw: () => renderer.render(state, ui) };
}

test('v0.67：种子道具、道具类型与摩若摊位商品彻底移除', () => {
  assert.equal(getGoods().wheatSeed, undefined);
  assert.equal(getGoods().cornSeed, undefined);
  assert.equal(getItemTypes().seed, undefined);
  const goods = getGameConfig().social.stall.goods.map(g => g.goodId);
  assert.deepEqual(goods, ['wheat', 'egg', 'bread', 'corn']);
  assert.equal(getDemoSteps()[13].goal.boughtWheat, 1);
  assert.equal(getDemoSteps()[13].goal.boughtCorn, 1);

  const g = freshGame();
  assert.equal(g.player.getGood('wheatSeed'), 0);
  assert.equal(g.player.getGood('cornSeed'), 0);
});

test('v0.67：播种只消耗粮仓同名作物，没有种粮时引导去摊位买作物', () => {
  const g = freshGame();
  for (const tile of g.tiles) tile.clear();
  assert.match(g.plant(0, 'wheat').msg, /买小麦/, '不再提示买种子');
  assert.equal(g.plant(0, 'wheat').ok, false);

  g.player.addGood('wheat', 2);
  assert.equal(g.plant(0, 'wheat').ok, true);
  assert.equal(g.player.getGood('wheat'), 1, '只扣一份粮仓作物');
  assert.equal(g.player.getGood('wheatSeed'), 0);
});

test('v0.67：旧档种子库存 1:1 折算成作物，STEP14 旧计数迁移到买作物', () => {
  const g = freshGame();
  g.player.inventory.wheatSeed = 3;
  g.player.inventory.cornSeed = 2;
  g.demo.counters.boughtWheatSeed = 1;
  g.demo.counters.boughtCornSeed = 1;
  g.demo.flags.boughtWheatSeed = true;
  g.demo.flags.boughtCornSeed = true;
  g.save();

  const restored = new GameState().init();
  assert.equal(restored.player.inventory.wheatSeed, undefined, '小麦种子从仓库删除');
  assert.equal(restored.player.inventory.cornSeed, undefined, '玉米种子从仓库删除');
  assert.equal(restored.player.getGood('wheat'), 3, '折算成 3 份小麦进粮仓');
  assert.equal(restored.player.getGood('corn'), 2, '折算成 2 份玉米进粮仓');
  assert.equal(restored.demo.counters.boughtWheat, 1, '旧买种计数迁移为买小麦');
  assert.equal(restored.demo.counters.boughtCorn, 1, '旧买种计数迁移为买玉米');
  assert.equal(restored.demo.counters.boughtWheatSeed, undefined);
  assert.equal(restored.demo.counters.boughtCornSeed, undefined);
});

test('v0.66 口径保持：摊位名称行仍显示数量，总价行独立', async () => {
  const h = makeHarness();
  h.state.player.addGood('wheat', 5);
  h.state.listStallGood(0, 'wheat', 2, 5);
  h.ui.panel = 'stall';
  h.redraw();
  assert.ok(h.texts.includes('小麦 ×2'), '名称行带数量');
  assert.ok(h.texts.includes('总价 5 金'), '总价行只留金额');
  assert.ok(!h.texts.some(t => t.includes('×2 · 总价')));

  await h.state.visitFriend('moruo');
  h.ui.panel = 'friendStall';
  h.redraw();
  assert.ok(h.texts.some(t => t.startsWith('小麦 ×')), '参观态同样带数量');
  assert.ok(h.texts.some(t => t.startsWith('玉米 ×')), '玉米行同样带数量');
  assert.ok(!h.texts.some(t => /种子/.test(t)), '参观摊位不出现种子文案');
});
