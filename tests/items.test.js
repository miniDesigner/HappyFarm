/**
 * 道具分类与双仓储系统测试（GDD v0.6 §4.10）
 *
 * 覆盖：六类道具定义、按类型路由到粮仓/仓库、双容量上限与溢出截断、
 *       生产/加工/订单跨仓调用、满仓提示、旧存档迁移、两面板热区隔离。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import Player from '../src/entity/Player.js';
import RenderSystem from '../src/system/RenderSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { TILE_STATE } from '../src/entity/FarmTile.js';
import { getItemTypes, getItemType, getStoreOf, getGoods, getGameConfig } from '../src/data/ConfigLoader.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function freshGame() {
  SaveSystem.clear();
  return new GameState().init();
}

function makeCtx() {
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

// ============ 类型定义 ============
test('六类道具定义完整，农作物进粮仓、其余五类进仓库（v0.67 移除种子）', () => {
  const types = getItemTypes();
  assert.deepEqual(Object.keys(types).sort(),
    ['byproduct', 'crop', 'feed', 'material', 'product', 'tool']);
  assert.equal(types.crop.store, 'granary');
  for (const id of ['byproduct', 'feed', 'material', 'product', 'tool']) {
    assert.equal(types[id].store, 'warehouse', `${id} 应存仓库`);
  }
  assert.match(types.crop.desc, /种植生产/);
  assert.match(types.byproduct.desc, /畜牧业/);
  assert.match(types.tool.desc, /扩充地块/);
  assert.match(types.feed.desc, /喂养动物/);
  assert.match(types.material.desc, /升级建筑/);
  assert.match(types.product.desc, /生产出来/);
  assert.equal(types.seed, undefined, 'v0.67 种子类型已移除');
});

test('所有商品都有合法类型，且示例覆盖六类', () => {
  const types = getItemTypes();
  const covered = new Set();
  for (const [id, meta] of Object.entries(getGoods())) {
    assert.ok(types[meta.type], `${id} 的类型 ${meta.type} 未定义`);
    assert.ok(meta.name, `${id} 缺名称`);
    covered.add(meta.type);
  }
  assert.equal(covered.size, 6, '六类都应有对应商品实例');
  assert.equal(getItemType('wheat').name, '农作物');
  assert.equal(getItemType('bread').name, '加工品');
  assert.equal(getItemType('wheatSeed'), null, '种子道具已移除');
  assert.equal(getItemType('cornSeed'), null);
  assert.equal(getItemType('not_exist'), null);
  assert.equal(getStoreOf('not_exist'), 'warehouse', '未知道具默认进仓库');
});

// ============ 路由与容量 ============
test('入库按类型分流：农作物进粮仓，副产品/加工品/材料进仓库', () => {
  const p = new Player();
  assert.equal(p.addGood('wheat', 4), 4);
  assert.equal(p.addGood('egg', 2), 2);
  assert.equal(p.addGood('bread', 1), 1);
  assert.equal(p.addGood('wood', 3), 3);
  assert.deepEqual(p.granary, { wheat: 4 });
  assert.deepEqual(p.inventory, { egg: 2, bread: 1, wood: 3 });
  assert.equal(p.getGood('wheat'), 4, '查询应自动找到对应仓');
  assert.equal(p.getGood('bread'), 1);
});

test('双容量独立计算：粮仓 60 件、仓库 40 件，超出部分不入库', () => {
  const cfg = getGameConfig().economy;
  const p = new Player();
  assert.equal(p.getCapacity('granary'), cfg.granaryCapacity);
  assert.equal(p.getCapacity('warehouse'), cfg.warehouseCapacity);

  assert.equal(p.addGood('wheat', cfg.granaryCapacity + 5), cfg.granaryCapacity, '粮仓只收容量内部分');
  assert.equal(p.addGood('egg', 5), 5, '粮仓满不影响仓库');
  assert.equal(p.addGood('bread', cfg.warehouseCapacity), cfg.warehouseCapacity - 5);
  assert.equal(p.addGood('wood', 1), 0, '仓库满后新增入库为 0');
  assert.equal(p.getUsedCapacity('granary'), cfg.granaryCapacity);
  assert.equal(p.getUsedCapacity('warehouse'), cfg.warehouseCapacity);
  assert.equal(p.getRoom('granary'), 0);
});

test('出库按类型扣对应仓，库存不足不扣', () => {
  const p = new Player();
  p.addGood('wheat', 3);
  p.addGood('egg', 3);
  assert.equal(p.removeGood('wheat', 1), true);
  assert.equal(p.removeGood('egg', 2), true);
  assert.equal(p.removeGood('wheat', 5), false, '超出粮仓库存不应扣');
  assert.equal(p.getGood('wheat'), 2);
  assert.equal(p.getGood('egg'), 1);
});

// ============ 玩法链路 ============
test('收获入粮仓，满仓时给出损失提示且不超容量', () => {
  const g = freshGame();
  const cap = g.player.getCapacity('granary');
  g.player.granary = { wheat: cap };
  g.tiles[0].plant('wheat', 1, g.now() - 60);
  g.tiles[0].refresh(g.now());
  assert.equal(g.tiles[0].state, TILE_STATE.READY);

  // 固定随机数，避免 5% 暴击偶发把「2 件未入库」变成「4 件未入库」
  const realRandom = Math.random;
  Math.random = () => 0.5;
  let r;
  try {
    r = g.harvest(0);
  } finally {
    Math.random = realRandom;
  }
  assert.equal(r.ok, true);
  assert.match(r.msg, /粮仓已满/);
  assert.match(r.msg, /2 件未入库/);
  assert.equal(g.player.getGood('wheat'), cap, '满仓不应超容量');
});

test('加工原料从粮仓扣、加工品进仓库', () => {
  const g = freshGame();
  g.demo.flags.builtWorkshop = true;
  g.player.totalExp = 30;
  g.player.addGood('wheat', 3);
  assert.equal(g.player.getGood('wheat'), 3, '粮仓开局为空 + 新增 3');
  assert.equal(g.startProcess('bread').ok, true);
  assert.equal(g.player.getGood('wheat'), 0, '小麦从粮仓扣除');
  g.workshop.startedAt = g.now() - 60;
  g.workshop.refresh(g.now());
  assert.equal(g.collectProcess().ok, true);
  assert.equal(g.player.getGood('bread'), 1);
  assert.equal(g.player.getStoreOf('bread'), 'warehouse', '面包应进仓库');
});

test('订单可跨仓交付：粮食从粮仓、加工品从仓库扣除', () => {
  const g = freshGame();
  g.demo.completed = true; g._orderCursor = 0; g._refreshOrders(); // v0.63 解锁常规订单口径
  g.player.addGood('wheat', 4); // 开局粮仓为空，先收割开局麦田或补齐 4 份
  g.player.addGood('bread', 2);
  assert.equal(g.player.getStoreOf('wheat'), 'granary');
  assert.equal(g.player.getStoreOf('bread'), 'warehouse');
  const r = g.completeOrder('o1'); // 需小麦 ×4
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), 0);
  assert.equal(g.player.getGood('bread'), 2, '仓库的加工品不应被误扣');
});

// ============ 存档与 UI ============
test('旧存档迁移：单一 inventory 与更早的种子袋按类型分流', () => {
  const p = Player.fromJSON({
    inventory: { wheat: 2, egg: 3, bread: 1 },
    seeds: { carrot: 1 },
  });
  assert.deepEqual(p.granary, { wheat: 2, carrot: 1 }, '农作物与种子袋进粮仓');
  assert.deepEqual(p.inventory, { egg: 3, bread: 1 }, '其他道具留仓库');
  assert.equal(p.getGood('carrot'), 1);
});

test('新存档回读：granary 与 inventory 各自还原', () => {
  const p = Player.fromJSON({
    granary: { wheat: 5 },
    inventory: { egg: 2 },
  });
  assert.deepEqual(p.granary, { wheat: 5 });
  assert.deepEqual(p.inventory, { egg: 2 });
});

test('六类道具均有价值参考定价，但道具不可出售、只能经订单消耗', () => {
  const g = freshGame();
  g.demo.completed = true; g._orderCursor = 0; g._refreshOrders(); // v0.63 解锁常规订单口径
  for (const meta of Object.values(getGoods())) {
    assert.ok(meta.sellPrice > 0, `${meta.name} 应有订单定价参考价`);
  }
  assert.equal(typeof g.sell, 'undefined', 'v0.9 起不应存在出售接口');
  g.player.addGood('wheat', 4); // 开局粮仓为空
  const wheatBefore = g.player.getGood('wheat');
  assert.equal(g.completeOrder('o1').ok, true);
  assert.equal(g.player.getGood('wheat'), wheatBefore - 4, '道具只能通过订单消耗');
});

test('界面无出售热区：粮仓/仓库面板只展示库存，道具消耗走订单/任务/好友交易', () => {
  const g = freshGame();
  g.player.addGood('egg', 2);
  g.player.addGood('bread', 1);
  const ui = { panel: null, fx: [], time: 0, toast: null };
  const renderer = new RenderSystem(makeCtx(), 400, 720);

  ui.panel = 'granary';
  renderer.render(g, ui);
  assert.equal(ui._sellRects, undefined, '粮仓面板不应注册出售热区');

  ui.panel = 'inventory';
  renderer.render(g, ui);
  assert.equal(ui._sellRects, undefined, '仓库面板不应注册出售热区');
});

test('v0.12：双仓面板不显示金币与分类标题，仓库无商店跳转按钮', () => {
  const g = freshGame();
  g.player.addGood('egg', 2);
  const texts = [];
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop === 'fillText' || prop === 'strokeText') return (t) => texts.push(String(t));
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  const ui = { panel: null, fx: [], time: 0, toast: null };
  const renderer = new RenderSystem(ctx, 400, 720);

  ui.panel = 'granary';
  renderer.render(g, ui);
  assert.ok(texts.some(t => t.includes('粮仓')), '粮仓标题应保留');
  assert.ok(!texts.some(t => /^金币/.test(t)), '粮仓面板不应显示金币');
  assert.ok(!texts.some(t => t.includes('农作物（')), '粮仓列表上方不应显示分类标题');

  texts.length = 0;
  ui.panel = 'inventory';
  renderer.render(g, ui);
  assert.ok(texts.some(t => t.includes('仓库')), '仓库标题应保留');
  assert.ok(!texts.some(t => /^金币/.test(t)), '仓库面板不应显示金币');
  assert.ok(!texts.some(t => t.includes('道具（')), '仓库列表上方不应显示分类标题');
  assert.ok(!texts.some(t => t.includes('前往商店')), '仓库不应显示商店跳转按钮');
  assert.equal(ui._buildEntryRect, undefined, '仓库不应注册商店跳转热区');
});
