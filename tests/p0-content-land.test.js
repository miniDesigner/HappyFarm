/**
 * v0.78 P0-A/B/C 内容落地专项测试
 *
 * 覆盖：
 *  - P0-A：10 作物 / 35 配方（11 链）/ 60 级曲线 / 高级订单工具奖励
 *  - P0-B：110 障碍（5 种）/ 工具专一匹配 / 清障进度与存档
 *  - P0-C：粮仓/仓库双材料升级 / 材料种类递增 / 容量派生 / 存档往返
 *
 * 运行：node --test tests/p0-content-land.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import Player from '../src/entity/Player.js';
import {
  getCrops, getRecipes, getOrders, getLevels, calcLevel,
  getLongTermObstacles, getObstacleKindStats, getObstacleKind, getStorageUpgrades,
} from '../src/data/ConfigLoader.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};
function freshGame() {
  SaveSystem.clear();
  return new GameState().init();
}

// ============ P0-A 加工链 ============

test('P0-A：基础作物 10 种、配方 35 个（11 链），id=output 约束成立', () => {
  const crops = getCrops();
  const recipes = getRecipes();
  assert.equal(Object.keys(crops).length, 10, '基础作物扩展到 10 种');
  assert.equal(Object.keys(recipes).length, 35, '配方共 35 个（含现有 2 个）');
  for (const [id, r] of Object.entries(recipes)) {
    assert.equal(r.id, id, `配方 ${id} 的 id 应等于 key`);
    assert.equal(r.output, id, `配方 ${id} 的 output 应等于 id（收取经验依赖）`);
    assert.ok(r.inputs && Object.keys(r.inputs).length > 0, `配方 ${id} 应有输入`);
  }
});

test('P0-A：交叉依赖链（婚礼蛋糕=蛋糕+奶油、拿铁=咖啡+奶油）落地', () => {
  const r = getRecipes();
  assert.deepEqual(r.weddingCake.inputs, { cake: 2, cream: 1 });
  assert.deepEqual(r.latte.inputs, { coffeeDrink: 2, cream: 1 });
  assert.deepEqual(r.cake.inputs, { bread: 2, sugar: 1 });
});

test('P0-A：等级扩到 60 级，前 5 级门槛不变，满级 71701 exp', () => {
  const levels = getLevels();
  assert.equal(levels.length, 60);
  assert.deepEqual(levels.slice(0, 5).map(l => l.expNeeded), [0, 30, 90, 200, 400]);
  assert.equal(levels.at(-1).expNeeded, 71701);
  assert.equal(calcLevel(71701).level, 60);
  assert.equal(calcLevel(71700).level, 59);
});

test('P0-A：高级订单发放 reward.goods 工具奖励', () => {
  const g = freshGame();
  g.player.addExp(6800); // 升到 20 级以内，确保 o23 在池可被激活
  const order = getOrders().find(o => o.id === 'o23');
  assert.ok(order, '婚礼蛋糕订单存在');
  assert.deepEqual(order.reward.goods, { dynamite: 1 }, '奖励炸药 ×1');
  // 直接激活交付（绕过轮转），验证发放逻辑
  g.player.activeOrders = ['o23'];
  g.player.addGood('weddingCake', 2);
  const before = g.player.getGood('dynamite');
  const r = g.completeOrder('o23');
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('dynamite'), before + 1, '炸药应入库');
  assert.deepEqual(r.rewardGoods, { dynamite: 1 });
});

// ============ P0-B 清障工具经济 ============

test('P0-B：110 个长线障碍，5 种数量分布 32/28/22/17/11', () => {
  const stats = getObstacleKindStats();
  assert.equal(getLongTermObstacles().length, 110);
  assert.deepEqual(stats, { tree: 32, rock: 28, swamp: 22, bigTree: 17, bigRock: 11 });
  for (const [kind, info] of Object.entries({
    tree: 'axe', rock: 'pickaxe', swamp: 'shovel', bigTree: 'saw', bigRock: 'dynamite',
  })) {
    assert.equal(getObstacleKind(kind).tool, info, `${kind} 应需 ${info}`);
  }
});

test('P0-B：Demo 通路隔离——expandLand 仍清 3 个旧障碍，不碰长线障碍', () => {
  const g = freshGame();
  g.demo.flags.builtPlot = true;
  g.player.gold = 1000;
  const r = g.expandLand();
  assert.equal(r.ok, true);
  assert.equal(g.clearedObstacles.length, 3, 'Demo 3 障碍仍一次性清理');
  assert.equal(g.clearedLongTermObstacles.length, 0, '长线障碍不受影响');
  assert.equal(g.getExpansionProgress().remaining, 110);
});

test('P0-B：工具专一匹配——缺工具不能清，有对应工具才能清', () => {
  const g = freshGame();
  const id = 'lo-tree-1';
  assert.equal(g.getObstacleView(id).canClear, false, '无斧头时不可清');
  const r0 = g.clearLongTermObstacle(id);
  assert.equal(r0.ok, false, '无工具清理被拒');
  g.player.addGood('axe', 1);
  g.player.addGood('pickaxe', 1); // 有镐子也不能清小树
  assert.equal(g.getObstacleView(id).canClear, true);
  const r = g.clearLongTermObstacle(id);
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('axe'), 0, '消耗斧头');
  assert.equal(g.player.getGood('pickaxe'), 1, '镐子不被误扣');
  assert.equal(g.getExpansionProgress().cleared, 1);
});

test('P0-B：清障进度随存档往返', () => {
  const g = freshGame();
  g.player.addGood('axe', 2);
  g.clearLongTermObstacle('lo-tree-1');
  g.clearLongTermObstacle('lo-tree-2');
  SaveSystem.save(g);
  const loaded = new GameState().init();
  assert.equal(loaded.clearedLongTermObstacles.length, 2);
  assert.equal(loaded.getExpansionProgress().cleared, 2);
});

// ============ P0-C 仓储双材料升级 ============

test('P0-C：仓储材料体系分离（粮仓木质系 / 仓库金属织物系），种类 1→4 递增', () => {
  const cfg = getStorageUpgrades();
  const granaryGoods = ['wood', 'sack', 'barrel', 'hoop'];
  const warehouseGoods = ['nail', 'sheet', 'canvas', 'leather'];
  for (let lv = 1; lv <= 4; lv++) {
    const gCost = cfg.granary.levels[lv];
    const wCost = cfg.warehouse.levels[lv];
    assert.equal(Object.keys(gCost.goods).length, lv, `粮仓 Lv${lv + 1} 需 ${lv} 种材料`);
    assert.equal(Object.keys(wCost.goods).length, lv, `仓库 Lv${lv + 1} 需 ${lv} 种材料`);
    for (const k of Object.keys(gCost.goods)) assert.ok(granaryGoods.includes(k));
    for (const k of Object.keys(wCost.goods)) assert.ok(warehouseGoods.includes(k));
  }
  const overlap = Object.keys(cfg.granary.levels[4].goods).filter(k => k in cfg.warehouse.levels[4].goods);
  assert.equal(overlap.length, 0, '两套材料完全不重叠');
});

test('P0-C：初始容量 60/40，升级后容量派生正确', () => {
  const p = new Player();
  assert.equal(p.getCapacity('granary'), 60);
  assert.equal(p.getCapacity('warehouse'), 40);
  p.storageLevels = { granary: 5, warehouse: 5 };
  assert.equal(p.getCapacity('granary'), 180);
  assert.equal(p.getCapacity('warehouse'), 120);
});

test('P0-C：升级校验——缺金币/缺材料都拒绝，齐全后升级并扣费', () => {
  const g = freshGame();
  g.player.gold = 1000;
  const v0 = g.getStorageUpgradeView('granary');
  assert.equal(v0.canUpgrade, false, '缺木板时不可升');
  assert.match(v0.reason, /wood/);
  g.player.addGood('wood', 8);
  const v1 = g.getStorageUpgradeView('granary');
  assert.equal(v1.canUpgrade, true);
  const r = g.upgradeStorage('granary');
  assert.equal(r.ok, true);
  assert.equal(g.getStorageLevel('granary'), 2);
  assert.equal(g.player.getCapacity('granary'), 90);
  assert.equal(g.player.getGood('wood'), 0, '木板被扣除');
  assert.equal(g.player.gold, 800, '金币被扣除');
});

test('P0-C：升级等级随存档往返', () => {
  const g = freshGame();
  g.player.gold = 1000;
  g.player.addGood('wood', 8);
  g.upgradeStorage('granary');
  SaveSystem.save(g);
  const loaded = new GameState().init();
  assert.equal(loaded.getStorageLevel('granary'), 2);
  assert.equal(loaded.player.getCapacity('granary'), 90);
});
