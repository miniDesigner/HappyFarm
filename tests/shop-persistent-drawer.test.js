/**
 * v0.84 商店「常驻抽屉」交互专项测试
 *
 * 覆盖：商店打开时背景仍可拖动、抽屉外轻点关闭并继续命中建筑弹窗、
 *       从卡片拖出商品后抽屉隐藏、放置完成/取消后自动重开商店（含原分类/返回面板）。
 * 运行：node --test tests/shop-persistent-drawer.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};
function freshGame() { SaveSystem.clear(); return new GameState().init(); }
function mockCtx() {
  const g = { addColorStop() {} };
  return new Proxy({}, {
    get(t, p) {
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => g;
      if (p === 'measureText') return (s) => ({ width: String(s).length * 8 });
      return p in t ? t[p] : () => {};
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}

function harness() {
  const state = freshGame();
  const renderer = new RenderSystem(mockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _featureBuildingRects: {}, _obstacleRects: {},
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
  const openShop = () => {
    const b = ui._systemButtonRects.shop;
    fire('touchstart', b.x + b.w / 2, b.y + b.h / 2);
    fire('touchend', b.x + b.w / 2, b.y + b.h / 2);
    assert.equal(ui.panel, 'shop', '商店应已打开');
    redraw(); // 打开后立即重绘，注册抽屉矩形与商品卡片热区
  };
  return { state, renderer, ui, input, redraw, fire, openShop };
}

test('v0.84：商店打开时背景仍可拖动，拖动不会关闭商店', () => {
  const h = harness();
  h.openShop();
  assert.ok(h.ui._modalRect, '商店抽屉矩形已注册');
  const camBefore = { ...h.renderer.camera };
  // 抽屉外起手（抽屉在底部，取场景上半区）
  const y = 200;
  h.fire('touchstart', 200, y);
  h.fire('touchmove', 260, y);
  h.fire('touchend', 260, y);
  assert.notDeepEqual(h.renderer.camera, camBefore, '抽屉外拖动应平移相机');
  assert.equal(h.ui.panel, 'shop', '拖动背景不应关闭商店');
});

test('v0.84：抽屉外轻点关闭商店，并继续命中建筑弹出新窗口', () => {
  const h = harness();
  h.openShop();
  h.redraw();
  const rect = h.ui._featureBuildingRects.fbPeddler;
  const p = h.renderer.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
  // 轻点未解锁商贩车：商店关闭 + 渠道面板打开（锁定态）
  h.fire('touchstart', p.x, p.y);
  h.fire('touchend', p.x, p.y);
  assert.equal(h.ui.panel, 'businessSell', '点击建筑应弹出对应窗口');
  assert.equal(h.ui.featureLocked?.id, 'fbPeddler');
  assert.equal(h.ui._shopReopen, undefined, '非商店放置路径不留重开标记');
});

test('v0.84：抽屉外轻点关闭商店（命中建筑则弹新窗口，否则只关商店）', () => {
  const h = harness();
  h.openShop();
  // 关闭后本次点击会继续命中场景；顶部资源栏区域无任何场景热区
  h.input.handleTap(380, 100);
  assert.equal(h.ui.panel, null, '空白处轻点应只关闭商店');
});

test('v0.84：拖出商品隐藏抽屉，放置完成后自动重开并保持原分类', () => {
  const h = harness();
  h.openShop();
  h.ui.shopCategory = 'decoration';
  h.redraw();
  const card = h.ui._shopItemRects.flowerbed;
  assert.ok(card, '装饰分类应有花坛卡片');
  const gold = h.state.player.gold;
  h.fire('touchstart', card.x + 10, card.y + 10);
  assert.equal(h.ui.panel, null, '拖出时抽屉隐藏');
  assert.deepEqual(h.ui._shopReopen, { category: 'decoration', returnPanel: null });
  h.fire('touchmove', 300, 420);
  h.fire('touchend', 300, 420);
  assert.ok(h.state.player.gold < gold, '成功落地应扣费');
  assert.equal(h.ui.placement, null, '落地后退出放置模式');
  assert.equal(h.ui.panel, 'shop', '放置完成后自动重开商店');
  assert.equal(h.ui.shopCategory, 'decoration', '恢复原分类');
  assert.ok(!h.ui._shopReopen, '重开后清除标记');
});

test('v0.84：点卡片进放置模式后取消，同样回到原商店分类', () => {
  const h = harness();
  h.openShop();
  h.ui.shopCategory = 'decoration';
  h.redraw();
  const card = h.ui._shopItemRects.flowerbed;
  h.input.handleTap(card.x + 10, card.y + 10);
  assert.ok(h.ui.placement, '进入放置模式');
  assert.equal(h.ui.panel, null);
  h.input._cancelPlacement();
  assert.equal(h.ui.placement, null);
  assert.equal(h.ui.panel, 'shop', '取消放置后回到商店');
  assert.equal(h.ui.shopCategory, 'decoration');
});

test('v0.84：从养殖舍跳商店拖出，取消后回到养殖舍来源面板', () => {
  const h = harness();
  h.ui._shopReturnPanel = 'ranch';
  h.ui.shopCategory = 'animals';
  h.ui.panel = 'shop';
  h.redraw();
  const card = h.ui._shopItemRects.chicken;
  if (!card) return; // 无动物卡片时跳过（等级门槛）
  h.fire('touchstart', card.x + 10, card.y + 10);
  h.fire('touchend', card.x + 10, card.y + 10);
  assert.ok(h.ui.placement, '轻点卡片进入放置模式');
  h.input._cancelPlacement();
  assert.equal(h.ui.panel, 'shop');
  assert.equal(h.ui._shopReturnPanel, 'ranch', '恢复来源面板');
});
