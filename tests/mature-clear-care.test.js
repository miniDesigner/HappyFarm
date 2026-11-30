/**
 * v0.15 成熟清除照料 + v0.16 随机照料事件与减速生长测试
 *
 * 覆盖：成熟清照料、旧存档兼容、成熟面板热区、随机事件确定性与低概率、
 *       照料状态拖慢生长、照料后恢复速度、离线成熟清状态、生长中照料照常可用。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getCrop } from '../src/data/ConfigLoader.js';
import FarmTile, { TILE_STATE, CARE_TIMING } from '../src/entity/FarmTile.js';
import { clearStarterField } from './_starter.js';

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

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  // v0.27 开局麦田已成熟；照料类测试需要生长中的地块，先清空并补种粮
  clearStarterField(state, 0);
  state.unlockedTiles = state.tiles.length;
  state.player.addGood('wheat', 20);
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _recipeRects: {},
    _modalClose: null, _welcomeBtn: null, _orderPreviewRect: null, _toastRect: null,
  };
  const redraw = () => renderer.render(state, ui);
  redraw();
  return { state, renderer, ui, redraw };
}

/** 播种并前推足够时间使其成熟（同步累计生长时钟，留足减速余量） */
function plantAndRipen(h, index, cropId = 'wheat') {
  h.state.plant(index, cropId);
  const t = h.state.tiles[index];
  const now = h.state.now();
  t.plantedAt = now - t.growTime * 4;
  t.lastSettleAt = t.plantedAt;
  t.growth = 0;
  t.care = { dry: false, lowFert: false, pest: false };
  // 直接覆盖随机事件，保证测试确定性
  t._eventAtWindow = () => null;
  t.refresh(now);
  return t;
}

test('成熟时清除浇水/施肥/捉虫状态：查询与 canAct 全部关闭', () => {
  const h = makeHarness();
  const t = plantAndRipen(h, 0);

  assert.equal(t.state, TILE_STATE.READY);
  assert.equal(t.care.dry, false);
  assert.equal(t.care.lowFert, false);
  assert.equal(t.care.pest, false);

  const farFuture = h.state.now() + 9999;
  assert.equal(t.isDry(farFuture), false, '成熟后不再干燥');
  assert.equal(t.isLowFertility(farFuture), false, '成熟后不再肥力不足');
  assert.equal(t.hasPest(farFuture), false, '成熟后不再生虫');
  assert.equal(h.state.canAct('water', 0), false);
  assert.equal(h.state.canAct('fertilize', 0), false);
  assert.equal(h.state.canAct('deworm', 0), false);
  assert.equal(h.state.canAct('harvest', 0), true, '成熟后仍可收割');
  assert.equal(h.state.doAct('water', 0).ok, false, '绕过 UI 调用也被拒绝');
});

test('旧存档：成熟态 + 照料状态在读档时清除', () => {
  const stale = {
    state: TILE_STATE.READY, cropId: 'wheat',
    plantedAt: 1000, growTime: 10,
    wateredAt: 1001, fertilizedAt: 1002, dewormedAt: 1003,
    care: { dry: true, lowFert: true, pest: true },
  };
  const t = FarmTile.fromJSON(stale, 0);
  assert.equal(t.state, TILE_STATE.READY);
  assert.equal(t.care.dry, false);
  assert.equal(t.care.lowFert, false);
  assert.equal(t.care.pest, false);
  assert.ok(t.wateredAt >= 1010, '照料计时抬到成熟时刻');
  assert.equal(t.isDry(99999), false);
  assert.equal(t.isLowFertility(99999), false);
  assert.equal(t.hasPest(99999), false);
});

test('成熟处理面板不显示浇水/施肥/除虫，收割仍在', () => {
  const h = makeHarness();
  plantAndRipen(h, 0);
  h.ui.panel = 'crop';
  h.ui.selectedTile = 0;
  h.redraw();

  assert.ok(h.ui._cropActionRects.harvest, '收割按钮应可用');
  assert.equal(h.ui._cropActionRects.water, undefined);
  assert.equal(h.ui._cropActionRects.fertilize, undefined);
  assert.equal(h.ui._cropActionRects.deworm, undefined);
});

test('生长中照料状态照常可用：随机事件置位后可浇水/施肥/除虫', () => {
  const h = makeHarness();
  h.state.plant(0, 'wheat');
  const t = h.state.tiles[0];
  t._eventAtWindow = () => null;
  t._settle(h.state.now());

  t.care.dry = true;
  t.care.lowFert = true;
  t.care.pest = true;
  assert.equal(t.isDry(h.state.now()), true);
  assert.equal(t.isLowFertility(h.state.now()), true);
  assert.equal(t.hasPest(h.state.now()), true);
  assert.equal(h.state.doAct('water', 0).ok, true);
  assert.equal(h.state.doAct('fertilize', 0).ok, true);
  assert.equal(h.state.doAct('deworm', 0).ok, true);
  assert.equal(h.state.canAct('water', 0), false, '浇水后干燥解除');
});

test('离线成熟：读档刷新时同样清除照料状态', () => {
  const h = makeHarness();
  h.state.plant(0, 'wheat');
  const t = h.state.tiles[0];
  const now = h.state.now();
  t.plantedAt = now - t.growTime * 4;
  t.lastSettleAt = t.plantedAt;
  t.growth = 0;
  t._eventAtWindow = () => null;
  h.state._applyOffline(now - 3600);

  assert.equal(t.state, TILE_STATE.READY);
  assert.equal(t.care.dry, false);
  assert.equal(h.state.canAct('deworm', 0), false);
});

// ============ v0.16 随机照料事件与减速生长 ============

test('随机照料事件可复现：同种子同窗口结果一致，且只发生在窗口内', () => {
  const a = new FarmTile(3);
  const b = new FarmTile(3);
  a.plant('wheat', 60, 1000);
  b.plant('wheat', 60, 1000);
  for (let win = 0; win < 200; win++) {
    assert.deepEqual(a._eventAtWindow(win), b._eventAtWindow(win), `窗口${win}应可复现`);
    const ev = a._eventAtWindow(win);
    if (ev) {
      assert.ok(['dry', 'lowFert', 'pest'].includes(ev.kind), '事件类型合法');
      assert.ok(ev.at >= 1000 + win * CARE_TIMING.windowSec, '事件不早于窗口起点');
      assert.ok(ev.at < 1000 + (win + 1) * CARE_TIMING.windowSec, '事件不晚于窗口终点');
    }
  }
  const other = new FarmTile(4);
  other.plant('wheat', 60, 1000);
  const diff = Array.from({ length: 50 }, (_, win) =>
    JSON.stringify(a._eventAtWindow(win)) !== JSON.stringify(other._eventAtWindow(win))
  ).some(Boolean);
  assert.ok(diff, '不同地块种子的事件序列应不同');
});

test('照料事件是低概率：200 个窗口中触发比例远低于半数', () => {
  const t = new FarmTile(7);
  t.plant('wheat', 60, 1000);
  let hits = 0;
  for (let win = 0; win < 200; win++) if (t._eventAtWindow(win)) hits++;
  assert.ok(hits > 0, '应至少触发一次，否则随机源失效');
  assert.ok(hits < 80, `触发 ${hits}/200，概率应明显偏低`);
});

test('照料状态减慢生长，处理后恢复速度', () => {
  // 对照组：无事件，12 秒累计 12 秒生长
  const healthy = new FarmTile(0);
  healthy.plant('wheat', 60, 1000);
  healthy._eventAtWindow = () => null;
  healthy._settle(1012);
  assert.equal(healthy.growth, 12);

  // 实验组：第 0 窗口第 2 秒生虫，前 2 秒满速、后 10 秒 80% 速
  const sick = new FarmTile(0);
  sick.plant('wheat', 60, 1000);
  sick._eventAtWindow = (win) => win === 0 ? { kind: 'pest', at: 1002 } : null;
  sick._settle(1012);
  assert.ok(sick.growth < healthy.growth, '照料状态应让生长变慢');
  assert.ok(Math.abs(sick.growth - 10) < 0.001, `应为 2 + 10×0.8 = 10，实际 ${sick.growth}`);
  assert.equal(sick.care.pest, true, '事件应置位虫害状态');

  // 除虫后剩余 10 秒恢复满速
  sick.deworm(1012);
  sick._settle(1022);
  assert.ok(Math.abs(sick.growth - 20) < 0.001, `应恢复为 10 + 10 = 20，实际 ${sick.growth}`);
});

test('三项照料同时生效时速度触底但仍生长（下限 40%）', () => {
  const t = new FarmTile(0);
  t.plant('wheat', 60, 1000);
  t._eventAtWindow = () => null;
  t.care = { dry: true, lowFert: true, pest: true };
  t._settle(1010);
  assert.ok(Math.abs(t.growth - 4) < 0.001, `10 秒 × 40% = 4，实际 ${t.growth}`);
  assert.ok(t.progress(1010) > 0, '减速不等于停止');
});

test('成熟判定按累计有效生长：被照料拖慢时成熟时间相应延后', () => {
  const t = new FarmTile(0);
  t.plant('wheat', 10, 1000);
  t._eventAtWindow = (win) => win === 0 ? { kind: 'dry', at: 1000 } : null;
  // 10 秒时只积累了 8 秒有效生长，尚未成熟
  t.refresh(1010);
  assert.equal(t.state, TILE_STATE.GROWING, '减速期间不应按墙上时间成熟');
  t.refresh(1013);
  assert.equal(t.state, TILE_STATE.READY, '补足有效生长后成熟');
});
