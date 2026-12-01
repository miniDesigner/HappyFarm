/**
 * v0.22 删除锁住的地块设定 + 土地扩建改为清理障碍 专项测试
 *
 * 覆盖：
 *  - v0.26 开局 4 块地全部可播种，无 isTileUnlocked 门槛；其余位置不存在地块
 *  - 商店种植块真正往 tiles 追加耕地，可突破开局 4 块（到 maxTiles=24）
 *  - 未清理的树/石障碍挡住建造，清理后原位置放开
 *  - 扩建只清障碍、不再改变耕地数量；已清理状态随存档恢复
 *  - 渲染层不再绘制荒地/🔒，障碍挂「可清理」标且清理后消失
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import { TILE_STATE } from '../src/entity/FarmTile.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';
import { setSceneShow } from '../src/utils/sceneArt.js';

// v0.29：本测试验证障碍的绘制与清理，显式恢复障碍视觉（默认精简场景不画障碍）
setSceneShow({ obstacles: true });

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
  const calls = [];
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop === '__calls') return calls;
      if (prop in target) return target[prop];
      return (...args) => { calls.push({ fn: prop, args }); };
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return ctx;
}

// ============ 删除锁地块 ============

test('全部 4 块初始耕地无锁：田字形成熟麦田收割后可直接播种', () => {
  const g = freshGame();
  assert.equal(g.tiles.length, 4);
  assert.equal(g.unlockedTiles, 4);
  for (const tile of g.tiles) {
    assert.equal(tile.state, TILE_STATE.READY, `地块 ${tile.index} 开局应是成熟小麦`);
    assert.equal(g.isTileUnlocked(tile.index), true, '兼容入口恒返回 true');
  }
  // 收割后立刻可播种，没有「解锁」门槛
  assert.equal(g.harvest(3).ok, true, '第 4 块初始地开局成熟可收割');
  assert.equal(g.plant(3, 'wheat').ok, true, '收割后第 4 块初始地可直接播种');
  assert.equal(g.tiles[3].state, TILE_STATE.GROWING);
});

test('种植块真正新增耕地，可突破初始 4 块', () => {
  const g = freshGame();
  g.player.gold = 5000;
  const cap = getGameConfig().demo.maxTiles;
  assert.ok(cap > 4, '上限应大于初始地块数');
  const before = g.tiles.length;
  const r = g.placeBuilding('plot', 400, 400);
  assert.equal(r.ok, true);
  assert.equal(g.tiles.length, before + 1, 'tiles 数组真正增长 1 块');
  assert.deepEqual(r.tileIndices, [4]);
  assert.equal(g.tiles[4].fromPlot, true);
  assert.equal(g.unlockedTiles, g.tiles.length, '统计字段恒等于实际地块数');
});

// ============ 障碍清理 ============

test('未清理的树石挡住建造，清理后原位置放开', () => {
  const g = freshGame();
  const obstacles = getPlacementConfig().clearableObstacles;
  assert.equal(obstacles.length, 3);

  for (const o of obstacles) {
    assert.equal(g.isBlockedByObstacle(o.cx, o.cy), true, `${o.id} 未清理时应挡建造`);
    assert.equal(g.canPlaceAt(o.cx, o.cy), false);
  }

  g.player.gold = 1000;
  g.buildPlot(); // STEP3 前置：先建种植块
  const beforeTiles = g.tiles.length;
  const r = g.expandLand();
  assert.equal(r.ok, true);
  assert.equal(r.cleared, 3);
  assert.equal(g.tiles.length, beforeTiles, 'v0.22 扩建不再改变耕地数量');
  assert.equal(g.clearedObstacles.length, 3);

  const house = getGameConfig().layout.sceneProps.house;
  for (const o of obstacles) {
    assert.equal(g.isBlockedByObstacle(o.cx, o.cy), false, `${o.id} 清理后应放开`);
    // v0.33 默认布局把住房移到左上，obs-tree-1 / obs-rock-1 落进主屋禁放圈：
    // 障碍本身已清掉，但这两处仍因主屋不能建造；obs-tree-2 则真正放开。
    const inHouseZone = ((o.cx - house.cx) / 96) ** 2 + ((o.cy - house.cy) / 66) ** 2 < 1;
    assert.equal(g.canPlaceAt(o.cx, o.cy), !inHouseZone, `${o.id} 清理后的建造判定`);
    assert.equal(g.canMoveTo('t:0', o.cx, o.cy), !inHouseZone, '重摆判定与建造一致');
  }
});

test('扩建清理状态随存档恢复，重复扩建被拒', () => {
  const g = freshGame();
  g.player.gold = 1000;
  g.buildPlot();
  assert.equal(g.expandLand().ok, true);
  assert.equal(g.expandLand().ok, false, '不能重复清理');

  g.save();
  const restored = new GameState().init();
  assert.deepEqual(restored.clearedObstacles, ['obs-tree-1', 'obs-rock-1', 'obs-tree-2']);
  assert.equal(restored.isBlockedByObstacle(240, 160), false);
  assert.equal(restored.demo.flags.expanded, true);
});

// ============ 渲染 ============

test('渲染不再绘制荒地锁标，未清理障碍可清理后消失', () => {
  const g = freshGame();
  const ctx = makeCtx();
  const ui = {
    panel: null, toast: null, fx: [], time: 0, selectedTile: null,
    placement: null, _reposition: null, _bottomRects: {}, _plantRects: {},
    _orderRects: {}, _movableRects: {}, _shopItemRects: {}, _shopCategoryRects: {},
    _placedBuildingRects: {}, _systemButtonRects: {}, _modalClose: null, _modalRect: null,
  };
  const renderer = new RenderSystem(ctx, 400, 720);

  renderer.render(g, ui);
  const texts1 = ctx.__calls.filter(c => c.fn === 'fillText').map(c => String(c.args[0]));
  // v0.82：荒地锁标仍不绘制；仅功能建筑允许「🔒 建筑名」未解锁表现（固定 10 栋）
  assert.ok(!texts1.some(t => t.includes('荒地') || t.includes('荒田')), '不应绘制荒地锁标');
  assert.ok(texts1.filter(t => t === '可清理').length === 3, '3 处障碍都应挂可清理标');

  g.player.gold = 1000;
  g.buildPlot();
  g.expandLand();
  ctx.__calls.length = 0;
  renderer.render(g, ui);
  const texts2 = ctx.__calls.filter(c => c.fn === 'fillText').map(c => String(c.args[0]));
  assert.ok(!texts2.includes('可清理'), '清理后不再绘制可清理标');
});
