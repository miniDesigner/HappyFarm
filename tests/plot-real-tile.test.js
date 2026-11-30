/**
 * v0.20 商店种植块 = 真实可耕地测试（v0.22 起改为「真正往 tiles 追加新地块」）
 *
 * 覆盖：落地即在落点长出空耕地（带「+」可播种）、不再产生浮空装饰实例、
 *       v0.23 起一次购买只生成 1 块耕地且落在合法空位不压田、地块坐标随存档保存、
 *       旧存档里的 plot 装饰实例读档时自动迁移清除。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';
import { isoParams, hitTileAt } from '../src/utils/iso.js';
import { clearStarterField } from './_starter.js';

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

test('v0.22 种植块落地 = 往 tiles 真正追加空耕地，无浮空装饰实例', () => {
  // 开局粮仓为空：清掉成熟麦田并补种粮，专注验证新耕地可播种
  const g = clearStarterField(freshGame());
  const before = g.tiles.length;
  const gold = g.player.gold;
  const r = g.placeBuilding('plot', 180, 420);

  assert.equal(r.ok, true);
  assert.equal(g.player.gold, gold - 120);
  assert.equal(g.unlockedTiles, 5);
  assert.equal(g.tiles.length, before + 1, '真正新增 1 块 tile 实体');
  assert.equal(g.placedBuildings.length, 0, '不再有浮空 plot 实例');
  assert.deepEqual(r.tileIndices, [4]);
  assert.equal(g.tiles[5], undefined, '一次购买不应生成第二块');

  const tile = g.tiles[4];
  assert.deepEqual([tile.cx, tile.cy], [180, 420], '主块落在拖放点');
  assert.equal(tile.state, 'empty', '落地即空地（带「+」可播种）');
  assert.equal(tile.fromPlot, true, '标记为种植块长出，重摆时吸附田格');
  assert.equal(g.plant(4, 'wheat').ok, true, '新耕地立即可播种');
});

test('单块落在合法空位，不压在原始地块上', () => {
  const g = freshGame();
  const p = isoParams(getGameConfig().iso);
  assert.equal(g.placeBuilding('plot', 56, 192).ok, true);

  const tile = g.tiles[4];
  assert.deepEqual([tile.cx, tile.cy], [56, 192]);
  assert.equal(g.tiles.length, 5, '一次购买只有 1 块耕地');
  // 不与任何原始地块重叠（v0.26 初始 4 块）
  for (const t of g.tiles.filter(x => x.index < 4)) {
    const l1 = Math.abs(tile.cx - t.cx) / p.halfW + Math.abs(tile.cy - t.cy) / p.halfH;
    assert.ok(l1 >= 1, `新地块不应压在原始地块 ${t.index} 上（L1=${l1.toFixed(2)}）`);
  }
});

test('连续购买两次：每次只增加 1 块，且各自落在自己的落点', () => {
  const g = freshGame();
  const gold = g.player.gold;
  const r1 = g.placeBuilding('plot', 400, 400);
  const r2 = g.placeBuilding('plot', 180, 420);

  assert.deepEqual(r1.tileIndices, [4]);
  assert.deepEqual(r2.tileIndices, [5]);
  assert.equal(g.tiles.length, 6);
  assert.equal(g.player.gold, gold - 240, '两次购买各扣一次费');
  assert.deepEqual([g.tiles[4].cx, g.tiles[4].cy], [400, 400]);
  assert.deepEqual([g.tiles[5].cx, g.tiles[5].cy], [180, 420]);
});

test('新耕地可被等距命中，命中后可长按重摆', () => {
  const g = freshGame();
  g.placeBuilding('plot', 180, 420);
  const p = isoParams(getGameConfig().iso);
  const idx = hitTileAt(180, 420, g.tiles, p);
  assert.equal(idx, 4, '落点处可直接命中新耕地');

  const movable = g.getMovables().find(m => m.key === 't:4');
  assert.ok(movable && movable.fromPlot, '新耕地进入可移动表且带 fromPlot 标记');
  assert.equal(g.moveByKey('t:4', 260, 420).ok, true, '新耕地可重摆');
  assert.deepEqual([g.tiles[4].cx, g.tiles[4].cy], [260, 420]);
});

test('存档往返：新耕地坐标与可播种状态完整保留', () => {
  const g = clearStarterField(freshGame());
  g.placeBuilding('plot', 180, 420);
  g.plant(4, 'wheat');
  g.save();

  const restored = new GameState();
  restored.init();
  assert.equal(restored.unlockedTiles, 5);
  assert.deepEqual([restored.tiles[4].cx, restored.tiles[4].cy], [180, 420]);
  assert.equal(restored.tiles[4].fromPlot, true);
  assert.equal(restored.tiles[4].state, 'growing', '播种状态随存档保留');
  assert.equal(restored.placedBuildings.length, 0, '不应重复结算出浮空实例');
});

test('旧存档里的 plot 装饰实例读档时自动清除', () => {
  SaveSystem.clear();
  const legacy = {
    version: 1,
    savedAt: Math.floor(Date.now() / 1000),
    player: { gold: 380, diamonds: 10, totalExp: 0, level: 1, levelTitle: '新手农场主',
      granary: {}, inventory: {}, activeOrders: [], lastSaveAt: 0 },
    tiles: Array.from({ length: 4 }, () => ({ state: 'empty', cropId: null })),
    workshop: null,
    habitats: [],
    demo: {
      step: 2, completed: false,
      flags: { planted: false, harvested: false, orderDone: false, builtPlot: true },
      unlockedTiles: 6,
      // 旧模型：plot 是浮空装饰实例
      placedBuildings: [{ uid: 1, shopId: 'plot', cx: 180, cy: 420, addedTiles: 2 }],
      propPositions: {}, orderRefreshAt: 0,
    },
  };
  _memStore.set('happyfarm_save_v1', JSON.stringify(legacy));

  const g = new GameState();
  g.init();
  assert.equal(g.placedBuildings.length, 0, '旧 plot 装饰实例应被迁移清除');
  assert.equal(g.unlockedTiles, 4, '以实际地块数为准，旧档 unlockedTiles 不再生效');
  assert.equal(g._nextBuildingUid, 1, 'uid 游标不应被旧 plot 实例抬高');

  // 渲染不报错、不再有 plot 场景热区
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = { panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    placement: null, _reposition: null, _bottomRects: {}, _plantRects: {},
    _orderRects: {}, _movableRects: {}, _shopItemRects: {}, _shopCategoryRects: {},
    _placedBuildingRects: {}, _systemButtonRects: {}, _modalClose: null, _modalRect: null };
  renderer.render(g, ui);
  assert.equal(ui._placedBuildingRects[1], undefined, '不应再注册 plot 装饰热区');
});
