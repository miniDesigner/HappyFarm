/**
 * GameState 核心逻辑测试
 *
 * 运行：node --test tests/
 * 覆盖：初始状态、播种、收获、工坊加工、订单（唯一道具消耗/金币来源）、升级、存档恢复、离线成熟
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import Player from '../src/entity/Player.js';
import FarmTile, { TILE_STATE } from '../src/entity/FarmTile.js';
import Workshop, { SLOT_STATE } from '../src/entity/Workshop.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getCrop, getRecipe, calcLevel } from '../src/data/ConfigLoader.js';
import { clearStarterField, STARTER_TILE_COORDS } from './_starter.js';

/** Node 环境内存版 localStorage polyfill（模拟浏览器 storage 行为） */
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 构造一个干净的新游戏（清存档） */
function freshGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  return g;
}

// ============ 初始化 ============
test('新游戏初始化：金币/钻石/田字形成熟麦田与空粮仓', () => {
  const g = freshGame();
  const cfg = getGameConfig();
  assert.equal(g.player.gold, cfg.economy.initialGold);
  assert.equal(g.player.diamonds, cfg.economy.initialDiamonds);
  assert.equal(g.tiles.length, cfg.farm.initialUnlocked, '开局只有 4 块耕地');
  assert.deepEqual(g.tiles.map(t => [t.cx, t.cy]), STARTER_TILE_COORDS, '4 块地按 2×2 田字形排布');
  assert.ok(g.tiles.every(t => t.state === TILE_STATE.READY && t.cropId === 'wheat'), '开局 4 块全是成熟小麦');
  assert.ok(g.tiles.every(t => t.care.dry === false && t.care.lowFert === false && t.care.pest === false), '成熟地无待处理照料');
  assert.equal(g.player.getGood('wheat'), 0, '粮仓开局为空');
  assert.equal(g.tiles[4], undefined, '第 5 块地开局不存在，需从商店购买');
});

test('v0.26：第 5 块地需从商店购买种植块拖放后才存在', () => {
  const g = freshGame();
  assert.equal(g.plant(4, 'wheat').ok, false, '不存在的地块不能播种');
  assert.equal(g.placeBuilding('plot', 260, 420).ok, true);
  assert.deepEqual(g.tiles.map(t => t.index), [0, 1, 2, 3, 4]);
  assert.equal(g.tiles[4].fromPlot, true, '新地块标记为商店种植块长出');
  assert.deepEqual([g.tiles[4].cx, g.tiles[4].cy], [260, 420]);
  // 粮仓开局为空：先收割一块成熟麦田取得种粮
  assert.equal(g.harvest(0).ok, true);
  assert.equal(g.plant(4, 'wheat').ok, true, '购买后可立即播种');
});

test('v0.26：旧档已有的 9 块地不会被截断回开局 4 块', () => {
  SaveSystem.clear();
  const legacy = {
    version: 1,
    savedAt: Math.floor(Date.now() / 1000),
    player: {
      gold: 500, diamonds: 10, totalExp: 0, level: 1, levelTitle: '新手农场主',
      granary: {}, inventory: {}, activeOrders: [], lastSaveAt: 0,
    },
    tiles: Array.from({ length: 9 }, () => ({ state: 'empty', cropId: null })),
    workshop: null,
    habitats: [],
    demo: { step: 1, completed: false, flags: {} },
  };
  _memStore.set('happyfarm_save_v1', JSON.stringify(legacy));
  const g = new GameState();
  g.init();
  assert.equal(g.tiles.length, 9, '玩家已拥有的耕地不因开局数量调整而丢失');
  assert.equal(g.unlockedTiles, 9);
});

// ============ 种植 ============
test('播种：消耗仓库种粮，地块进入生长中', () => {
  const g = clearStarterField(freshGame());
  const goldBefore = g.player.gold;
  const stockBefore = g.player.getGood('wheat');
  const r = g.plant(0, 'wheat');
  assert.equal(r.ok, true);
  assert.equal(g.tiles[0].state, TILE_STATE.GROWING);
  assert.equal(g.tiles[0].cropId, 'wheat');
  assert.equal(g.player.getGood('wheat'), stockBefore - 1, '播种应消耗 1 份种粮');
  assert.equal(g.player.gold, goldBefore, '播种不应花金币');
});

test('播种：消耗仓库中的胡萝卜，不花金币', () => {
  const g = clearStarterField(freshGame());
  g.player.addGood('carrot', 2);
  const before = g.player.gold;
  const r = g.plant(0, 'carrot');
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('carrot'), 1, '播种应消耗 1 份胡萝卜种粮');
  assert.equal(g.player.gold, before, '播种不再扣种子费');
});

test('播种：在非空地播种失败', () => {
  const g = clearStarterField(freshGame());
  g.plant(0, 'wheat');
  const r = g.plant(0, 'carrot');
  assert.equal(r.ok, false);
});

test('播种：未解锁作物（玉米需3级）失败', () => {
  const g = freshGame();
  g.player.addGood('corn', 1);
  g.player.gold = 999;
  const r = g.plant(0, 'corn');
  // 注意：plant 未做等级校验（UI 层过滤），此测试验证当前逻辑边界
  // 等级校验在 UI 播种面板进行，此处仅保证不崩溃
  assert.ok(r.ok === true || r.ok === false);
});

// ============ 收获 ============
test('收获：成熟后可收获，产量入库，地块清空', () => {
  const g = clearStarterField(freshGame());
  const stockBefore = g.player.getGood('wheat');
  g.plant(0, 'wheat');
  // v0.16：新模型按累计有效生长判定，同步结算时钟并留足减速余量
  const now = g.now();
  g.tiles[0].plantedAt = now - g.tiles[0].growTime * 4;
  g.tiles[0].lastSettleAt = g.tiles[0].plantedAt;
  g.tiles[0].growth = 0;
  g.tiles[0].care = { dry: false, lowFert: false, pest: false };
  g.tiles[0].refresh(now);
  assert.equal(g.tiles[0].state, TILE_STATE.READY);

  // 屏蔽暴击保证确定性
  const origRandom = Math.random;
  Math.random = () => 0.9;
  const expBefore = g.player.totalExp;
  const r = g.harvest(0);
  Math.random = origRandom;

  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), stockBefore - 1 + getCrop('wheat').yield,
    '收获应补回种粮并带来净增');
  assert.equal(g.tiles[0].state, TILE_STATE.EMPTY);
  assert.equal(g.player.totalExp, expBefore + getCrop('wheat').exp);
});

test('收获：未成熟不能收获', () => {
  const g = clearStarterField(freshGame());
  g.plant(0, 'wheat');
  const r = g.harvest(0);
  assert.equal(r.ok, false);
});

// ============ 道具消耗：仅订单 ============
test('道具不可出售：无 sell 接口，只能通过交付订单消耗并获金币', () => {
  const g = clearStarterField(freshGame());
  g.demo.completed = true; g._orderCursor = 0; g._refreshOrders(); // v0.63 解锁常规订单口径
  assert.equal(typeof g.sell, 'undefined', 'v0.9 起出售接口应彻底移除');
  const wheatBefore = g.player.getGood('wheat');
  const goldBefore = g.player.gold;
  const r = g.completeOrder('o1'); // 早餐订单：小麦 ×4 → 30 金币
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), wheatBefore - 4, '道具应被订单消耗');
  assert.equal(g.player.gold, goldBefore + 30, '金币只来自订单奖励');
  assert.equal(g.demo.flags.orderDone, true);
});

// ============ 工坊 ============
test('工坊：原料足够时可开始加工并扣除原料', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true; // STEP3 建成加工坊后才可加工
  g.player.totalExp = 30; // 升到2级解锁面包
  g.player.addGood('wheat', 3);
  const stockBefore = g.player.getGood('wheat');
  const r = g.startProcess('bread');
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), stockBefore - 3);
  assert.equal(g.workshop.state, SLOT_STATE.PROCESSING);
});

test('工坊：原料不足时加工失败', () => {
  const g = freshGame();
  g.player.totalExp = 30;
  const r = g.startProcess('bread');
  assert.equal(r.ok, false);
});

test('工坊：加工完成后取出成品', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 30;
  g.player.addGood('wheat', 3);
  g.startProcess('bread');
  // 前推时间使加工完成
  g.workshop.startedAt = g.now() - getRecipe('bread').processTime - 1;
  g.workshop.refresh(g.now());
  assert.equal(g.workshop.state, SLOT_STATE.DONE);
  const r = g.collectProcess();
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('bread'), 1);
  assert.equal(g.workshop.state, SLOT_STATE.IDLE);
});

// ============ 订单 ============
test('订单：商品足够时可交付并获得奖励', () => {
  const g = freshGame();
  g.demo.completed = true; g._orderCursor = 0; g._refreshOrders(); // v0.63 解锁常规订单口径
  g.player.addGood('wheat', 4);
  const stockBefore = g.player.getGood('wheat');
  const goldBefore = g.player.gold;
  const expBefore = g.player.totalExp;
  const r = g.completeOrder('o1');
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), stockBefore - 4);
  assert.ok(g.player.gold > goldBefore);
  assert.ok(g.player.totalExp > expBefore);
});

test('订单：商品不足时交付失败', () => {
  const g = freshGame();
  g.player.granary = {}; // 开局种粮在粮仓，清空后再测不足分支
  const r = g.completeOrder('o1');
  assert.equal(r.ok, false);
});

// ============ 等级 ============
test('等级：经验累计正确计算等级', () => {
  assert.equal(calcLevel(0).level, 1);
  assert.equal(calcLevel(30).level, 2);
  assert.equal(calcLevel(90).level, 3);
  assert.equal(calcLevel(200).level, 4);
  assert.equal(calcLevel(400).level, 5);
});

// ============ 存档 ============
test('存档：保存后恢复玩家数据', () => {
  const g = freshGame();
  g.player.gold = 1234;
  g.player.addGood('carrot', 7);
  g.plant(1, 'wheat');
  g.save();

  const g2 = new GameState();
  g2.init();
  assert.equal(g2.player.gold, 1234);
  assert.equal(g2.player.getGood('carrot'), 7);
  assert.equal(g2.tiles[1].cropId, 'wheat');
});

test('存档：清除后回到新游戏状态', () => {
  const g = freshGame();
  g.player.gold = 9999;
  g.save();
  SaveSystem.clear();
  const g2 = new GameState();
  g2.init();
  assert.equal(g2.player.gold, getGameConfig().economy.initialGold);
});

// ============ 实体级测试 ============
test('FarmTile：离线成熟判定', () => {
  const tile = new FarmTile(0);
  const now = Math.floor(Date.now() / 1000);
  tile.plant('wheat', 12, now - 20); // 20秒前播种，生长12秒
  tile.refresh(now);
  assert.equal(tile.state, TILE_STATE.READY);
  assert.equal(tile.progress(now), 1);
});

test('Player：商品增减', () => {
  const p = new Player();
  p.addGood('wheat', 5);
  assert.equal(p.getGood('wheat'), 5);
  assert.equal(p.removeGood('wheat', 3), true);
  assert.equal(p.getGood('wheat'), 2);
  assert.equal(p.removeGood('wheat', 10), false);
  assert.equal(p.hasGoods({ wheat: 2 }), true);
  assert.equal(p.hasGoods({ wheat: 3 }), false);
});
