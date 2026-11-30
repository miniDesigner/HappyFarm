/**
 * v0.19 种植块田格吸附测试
 *
 * 覆盖：吸附到等距田格空位、压田不救、远处不吸、已占用格跳到次近格，
 *       商店拖出 / 长按重摆两个入口共用同一吸附结果，普通建筑不受影响。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';
import { isoParams } from '../src/utils/iso.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createMockCtx() {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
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

/** 判断世界坐标是否落在以 anchor 为原点的等距整数格上 */
function isGridAligned(x, y, anchor, p) {
  const dx = (x - anchor.cx) / p.halfW;
  const dy = (y - anchor.cy) / p.halfH;
  const col = (dx + dy) / 2, row = (dy - dx) / 2;
  return Math.abs(col - Math.round(col)) < 1e-6 && Math.abs(row - Math.round(row)) < 1e-6;
}

test('吸附半径与最大格数来自统一配置', () => {
  const cfg = getPlacementConfig();
  assert.ok(cfg.tileSnapRadius >= 61, '半径要覆盖相邻田格中心距约 61px');
  assert.ok(cfg.tileSnapMaxSteps >= 1);
});

test('种植块靠近地块 → 吸附到最近等距田格空位，且落点合法', () => {
  const g = freshGame();
  const p = isoParams(getGameConfig().iso);
  const anchor = { cx: g.tiles[0].cx, cy: g.tiles[0].cy };
  const snap = g.snapPlotPosition(56, 175); // 田格(56,192)附近，未对齐
  assert.equal(snap.snapped, true);
  assert.deepEqual([snap.x, snap.y], [56, 192], '吸附到田 0 左侧的空田格');
  assert.ok(isGridAligned(snap.x, snap.y, anchor, p));
  assert.equal(g.canPlaceAt(snap.x, snap.y, null, true), true, '吸附结果必须通过放置判定');
});

test('压在地块上 / 远离地块 / 自身格位都不吸附', () => {
  const g = freshGame();
  const onTile = g.snapPlotPosition(g.tiles[0].cx, g.tiles[0].cy);
  assert.equal(onTile.snapped, false, '正压田块属于非法压盖，不救成邻格');
  assert.equal(g.placeBuilding('plot', g.tiles[0].cx, g.tiles[0].cy).ok, false);

  const far = g.snapPlotPosition(-500, -300);
  assert.equal(far.snapped, false, '远离农田的空地不吸附');
});

test('田格被占用时跳到次近空格，不与地块/已放种植块重叠', () => {
  const g = freshGame();
  // 先占住田 0 左侧的空格（56,192）—— v0.20 起种植块落地即真实地块
  assert.equal(g.placeBuilding('plot', 56, 192).ok, true);
  assert.deepEqual([g.tiles[4].cx, g.tiles[4].cy], [56, 192]);
  // 探针放在该格上方、不压田的位置，验证已占用格被跳过、跳到次近空格
  const snap = g.snapPlotPosition(56, 164);
  assert.equal(snap.snapped, true);
  assert.notDeepEqual([snap.x, snap.y], [56, 192], '已占用格不能重复吸附');
  assert.equal(g.canPlaceAt(snap.x, snap.y, null, true), true);
});

test('商店卡片拖出：落点预览与实际落地都用吸附坐标', () => {
  const h = makeHarness();
  const gold = h.state.player.gold;
  const sr = h.ui._systemButtonRects.shop;
  h.fire('touchstart', sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.fire('touchend', sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.redraw();

  const card = h.ui._shopItemRects.plot;
  h.fire('touchstart', card.x + 20, card.y + 20);
  h.fire('touchmove', 56, 175); // 演示坐标 = 世界坐标（zoom=1, camera=0）
  assert.equal(h.ui.placement.snapped, true, '拖动时应显示已吸附状态');
  assert.deepEqual([h.ui.placement.wx, h.ui.placement.wy], [56, 192]);

  h.fire('touchend', 56, 175);
  // v0.20：种植块落地即在落点长出真实可耕地（无浮空装饰实例）
  assert.equal(h.state.placedBuildings.length, 0);
  assert.equal(h.state.unlockedTiles, 5);
  assert.deepEqual([h.state.tiles[4].cx, h.state.tiles[4].cy], [56, 192]);
  assert.equal(h.state.player.gold, gold - 120, '只扣一次费');
  assert.equal(h.ui.placement, null);
});

test('长按重摆由种植块长出的耕地：松手吸附到田格', () => {
  const h = makeHarness();
  assert.equal(h.state.placeBuilding('plot', 180, 420).ok, true);
  h.redraw();
  // v0.26：开局 4 块，种植块追加为 t:4，从统一可移动表取热区
  const rect = h.ui._movableRects['t:4'];
  assert.ok(rect, '新长出的耕地应注册为可移动地块');

  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    h.fire('touchstart', rect.x + rect.w / 2, rect.y + rect.h / 2);
    fake += 2600; // v0.41：地块也走预备期 500ms + 2 秒进度
    h.fire('touchmove', 56, 175);
    assert.equal(h.ui._reposition.snapped, true, '地块重摆也应吸附田格');
    h.fire('touchend', 56, 175);
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual([h.state.tiles[4].cx, h.state.tiles[4].cy], [56, 192]);
  assert.equal(h.ui._reposition, null);
});

test('普通建筑与原始地块不参与吸附，仍按手指落点精确摆放', () => {
  const g = freshGame();
  const snapBush = g.snapPlotPosition(56, 175, { isPlot: false });
  assert.equal(snapBush.snapped, false);
  assert.equal(g.placeBuilding('bush', 56, 175).ok, true);

  const h = makeHarness();
  h.ui.placement = { shopId: 'bush', wx: 0, wy: 0, valid: false };
  h.input._updatePlacementGhost(56, 175);
  assert.equal(h.ui.placement.snapped, false);
  assert.deepEqual([h.ui.placement.wx, h.ui.placement.wy], [56, 175]);
});
