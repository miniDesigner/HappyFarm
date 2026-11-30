/**
 * v0.56 玩家摊位 8 槽专项测试
 *
 * 覆盖：8 槽/默认 6 解锁/钻石解锁后两槽、上架数量与总价双重上限校验、
 *       库存扣除与整槽取回、仓容不足保护、售出回执结算、存档往返与旧档兼容、
 *       场景摊位 → 8 槽弹窗 → 上架配置 → 确认 → 取回的完整 UI 热区链路。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getStallSlotConfig, getStallItemConfig } from '../src/data/ConfigLoader.js';

const SAVE_KEY = 'happyfarm_save_v1';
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
  return { state, renderer, ui, input, redraw };
}

// ============ 配置与槽位 ============

test('v0.56：摊位配置为 8 槽 / 默认 6 解锁 / 后两槽钻石价 15、30', () => {
  const cfg = getStallSlotConfig();
  assert.equal(cfg.total, 8);
  assert.equal(cfg.free, 6);
  assert.deepEqual(cfg.unlockDiamonds, [15, 30]);

  const g = freshGame();
  const view = g.getStallView();
  assert.equal(view.length, 8);
  assert.deepEqual(view.map(s => s.unlocked), [true, true, true, true, true, true, false, false]);
  assert.deepEqual(view.map(s => s.index), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('道具摊位规则：默认价/最高价/堆叠上限可查，未登记道具按 sellPrice 推导', () => {
  assert.deepEqual(getStallItemConfig('wheat'), { defaultPrice: 3, maxPrice: 6, maxStack: 20 });
  assert.deepEqual(getStallItemConfig('egg'), { defaultPrice: 6, maxPrice: 12, maxStack: 20 });
  assert.deepEqual(getStallItemConfig('carrotcake'), { defaultPrice: 45, maxPrice: 90, maxStack: 8 });
  const fallback = getStallItemConfig('unknown_good');
  assert.deepEqual(fallback, { defaultPrice: 1, maxPrice: 2, maxStack: 10 });
});

test('可上架列表同时包含粮仓作物与仓库道具，并受持有量与堆叠上限约束', () => {
  const g = freshGame();
  g.player.addGood('wheat', 25);
  g.player.addGood('egg', 3);
  const list = g.listStallGoodsForSale();
  const wheat = list.find(i => i.goodId === 'wheat');
  const egg = list.find(i => i.goodId === 'egg');
  assert.equal(wheat.store, 'granary');
  assert.equal(wheat.available, 20, '小麦持有 25 但堆叠上限 20');
  assert.equal(egg.store, 'warehouse');
  assert.equal(egg.available, 3);
});

// ============ 上架校验 ============

test('上架成功：从仓储扣除并锁定到槽位，单价由总价÷数量派生', () => {
  const g = freshGame();
  g.player.addGood('wheat', 10);
  const r = g.listStallGood(0, 'wheat', 3, 18); // 上限 = 6 × 3 = 18
  assert.equal(r.ok, true);
  assert.equal(g.player.getGood('wheat'), 7);
  const slot = g.getStallView()[0];
  assert.equal(slot.goodId, 'wheat');
  assert.equal(slot.qty, 3);
  assert.equal(slot.price, 18);
  assert.equal(slot.unitPrice, 6);
  assert.equal(slot.maxPrice, 18);
});

test('数量上限：不得超过堆叠上限，也不得超过实际持有量，失败不扣货', () => {
  const g = freshGame();
  g.player.addGood('wheat', 25);
  const tooMany = g.listStallGood(0, 'wheat', 21, 10);
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.msg, /堆叠上限 20/);
  assert.equal(g.player.getGood('wheat'), 25, '校验失败不扣库存');

  const noStock = g.listStallGood(1, 'carrot', 1, 8);
  assert.equal(noStock.ok, false);
  assert.match(noStock.msg, /数量不足/);
  assert.equal(g.getStallView()[1].goodId, null);
});

test('总价上限：不得超过「最高价值 × 数量」，边界值可通过', () => {
  const g = freshGame();
  g.player.addGood('wheat', 10);
  const over = g.listStallGood(0, 'wheat', 3, 19);
  assert.equal(over.ok, false);
  assert.match(over.msg, /总价不得超过 18/);
  assert.equal(g.player.getGood('wheat'), 10, '超价失败不扣库存');
  assert.equal(g.getStallView()[0].goodId, null);

  assert.equal(g.listStallGood(0, 'wheat', 3, 18).ok, true, '恰好等于上限允许');
});

test('v0.58：总价下限统一为 1 金币，高价道具和多份商品都能 1 金出售', () => {
  const g = freshGame();
  g.player.addGood('carrotcake', 3);
  g.player.addGood('wheat', 5);

  const cake = g.listStallGood(0, 'carrotcake', 3, 1); // 默认单价 45，仍可 1 金打包出售
  assert.equal(cake.ok, true, cake.msg);
  assert.equal(g.getStallView()[0].price, 1);

  const wheat = g.listStallGood(1, 'wheat', 5, 1);
  assert.equal(wheat.ok, true, wheat.msg);
  assert.equal(g.getStallView()[1].price, 1);
  assert.equal(g.getStallView()[1].unitPrice, 0, '整金折算字段保持旧口径');
  assert.equal(g.getStallView()[1].unitPriceText, '0.20', '面板展示保留两位小数，避免显示单价 0');

  assert.equal(g.listStallGood(2, 'wheat', 1, 0).ok, false, '0 金仍被拒绝');
});

test('槽位状态校验：空槽拒绝未知道具，未解锁槽拒绝上架，已占槽拒绝重复上架', () => {
  const g = freshGame();
  g.player.addGood('wheat', 10);
  assert.equal(g.listStallGood(0, 'nonexistent', 1, 1).ok, false);
  assert.equal(g.listStallGood(6, 'wheat', 1, 3).ok, false, '锁定槽不可上架');
  assert.equal(g.listStallGood(0, 'wheat', 1, 3).ok, true);
  const dup = g.listStallGood(0, 'egg', 1, 6);
  assert.equal(dup.ok, false);
  assert.match(dup.msg, /请先取下/);
  assert.equal(g.player.getGood('wheat'), 9, '重复上架失败不影响已上架库存');
});

// ============ 解锁与取回 ============

test('钻石解锁：第 7 槽 15 钻、第 8 槽 30 钻；钻石不足不扣款', () => {
  const g = freshGame();
  g.player.diamonds = 10;
  const poor = g.unlockStallSlot(6);
  assert.equal(poor.ok, false);
  assert.match(poor.msg, /钻石不足/);
  assert.equal(g.player.diamonds, 10);
  assert.equal(g.getStallView()[6].unlocked, false);

  g.player.diamonds = 40;
  const first = g.unlockStallSlot(6);
  assert.equal(first.ok, true);
  assert.equal(first.cost, 15);
  assert.equal(g.player.diamonds, 25);
  assert.equal(g.getStallView()[6].unlocked, true);
  assert.equal(g.unlockStallSlot(6).ok, false, '已解锁槽不可重复购买');

  const second = g.unlockStallSlot(7);
  assert.equal(second.ok, false, '第 8 槽需 30 钻，25 钻不足');
  assert.match(second.msg, /钻石不足/);
  assert.equal(g.player.diamonds, 25, '解锁失败不扣钻石');
});

test('钻石充足时按顺序解锁两槽；默认槽不扣钻且不可购买', () => {
  const g = freshGame();
  g.player.diamonds = 60;
  const goldBefore = g.player.gold;
  assert.equal(g.unlockStallSlot(0).ok, false, '默认解锁槽无需也不允许花钻');
  assert.equal(g.unlockStallSlot(6).ok, true);
  assert.equal(g.unlockStallSlot(7).ok, true);
  assert.equal(g.player.diamonds, 60 - 15 - 30);
  assert.equal(g.player.gold, goldBefore, '解锁只消耗钻石');
  assert.deepEqual(g.getStallView().map(s => s.unlocked), Array(8).fill(true));
});

test('取下：整槽返还仓储；仓容不足时拒绝且不丢失道具', () => {
  const g = freshGame();
  g.player.addGood('wheat', 6);
  assert.equal(g.listStallGood(0, 'wheat', 4, 12).ok, true);
  assert.equal(g.player.getGood('wheat'), 2);

  const cap = getGameConfig().economy.granaryCapacity;
  g.player.granary.carrot = cap - 2; // 剩余空间恰好 2，不足返还 4 件
  const blocked = g.takeStallGood(0);
  assert.equal(blocked.ok, false);
  assert.match(blocked.msg, /仓储空间不足/);
  assert.equal(g.getStallView()[0].goodId, 'wheat', '取回失败时槽位保持原状');

  delete g.player.granary.carrot;
  const ok = g.takeStallGood(0);
  assert.equal(ok.ok, true);
  assert.equal(g.player.getGood('wheat'), 6);
  assert.equal(g.getStallView()[0].goodId, null);
  assert.equal(g.takeStallGood(0).ok, false, '空槽不可重复取回');
});

test('售出回执：云端回调按总价结算金币并累计售出，售空后槽位清空', () => {
  const g = freshGame();
  g.player.addGood('egg', 4);
  assert.equal(g.listStallGood(1, 'egg', 4, 40).ok, true); // 单价上限 12 × 4 = 48
  const gold = g.player.gold;
  const r = g.recordStallSale(1, 2);
  assert.equal(r.ok, true);
  assert.equal(r.income, 20, '总价 40 / 4 件 = 单价 10，售 2 件得 20');
  assert.equal(g.player.gold, gold + 20);
  assert.equal(g.getStallView()[1].sold, 2);
  assert.equal(g.getStallView()[1].qty, 2);
  g.recordStallSale(1, 2);
  assert.equal(g.getStallView()[1].goodId, null);
});

// ============ 存档兼容 ============

test('摊位存档往返：上架道具、价格与解锁态全部恢复', () => {
  const g = freshGame();
  g.player.addGood('wheat', 8);
  g.player.diamonds = 20;
  g.listStallGood(0, 'wheat', 5, 25);
  g.unlockStallSlot(6);
  g.save();

  const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
  assert.equal(raw.social.stallSlots.length, 8);
  assert.equal(raw.social.stallSlots[0].price, 25);

  const restored = new GameState().init();
  const view = restored.getStallView();
  assert.equal(view[0].goodId, 'wheat');
  assert.equal(view[0].qty, 5);
  assert.equal(view[0].price, 25);
  assert.equal(view[6].unlocked, true);
  assert.equal(restored.player.diamonds, 5);
  assert.equal(restored.player.getGood('wheat'), 3, '上架扣货随存档保留');
});

test('旧档无 stallSlots：自动补 8 槽且前 6 槽解锁，异常槽数据被清理', () => {
  const g = freshGame();
  g.save();
  const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
  delete raw.social.stallSlots;
  localStorage.setItem(SAVE_KEY, JSON.stringify(raw));
  const restored = new GameState().init();
  assert.equal(restored.getStallView().length, 8);
  assert.equal(restored.getStallView().filter(s => s.unlocked).length, 6);

  // 异常档：空槽残留数量/价格，或道具 ID 无效
  restored.social.stallSlots = [
    { index: 0, unlocked: true, goodId: null, qty: 9, price: 50, sold: 2 },
    { index: 1, unlocked: true, goodId: 'no_such_good', qty: 3, price: 10, sold: 0 },
  ];
  restored._ensureStallSlots();
  assert.equal(restored.social.stallSlots[0].qty, 0);
  assert.equal(restored.social.stallSlots[0].price, 0);
  assert.equal(restored.social.stallSlots[1].goodId, null);
  assert.equal(restored.getStallView().length, 8);
});

// ============ UI 热区链路 ============

test('完整链路：场景摊位 → 8 槽弹窗 → 选道具 → 设数量/总价 → 确认 → 取下', () => {
  const h = makeHarness();
  h.state.player.addGood('wheat', 10);
  h.ui.panel = null;
  h.redraw();

  const stallRect = h.ui._bottomRects.stall;
  assert.ok(stallRect, '场景中摊位默认建筑注册热区');
  const w = h.renderer.worldToDesign(stallRect.x + stallRect.w / 2, stallRect.y + stallRect.h / 2);
  h.input.handleTap(w.x, w.y);
  assert.equal(h.ui.panel, 'stall');
  h.redraw();
  assert.equal(Object.keys(h.ui._stallSlotRects).length, 6, '6 个已解锁槽可点击');
  assert.equal(Object.keys(h.ui._stallUnlockRects).length, 2, '2 个锁定槽展示解锁热区');

  const slot = h.ui._stallSlotRects[0];
  h.input.handleTap(slot.x + 12, slot.y + 12);
  assert.equal(h.ui.panel, 'stallSetup');
  assert.equal(h.ui.stallSetupStep, 'goods');
  h.redraw();
  assert.ok(h.ui._stallGoodRects.wheat, '有存货的小麦可选');

  const goodRect = h.ui._stallGoodRects.wheat;
  h.input.handleTap(goodRect.x + 10, goodRect.y + 10);
  assert.equal(h.ui.stallSetupStep, 'price');
  h.redraw();
  assert.ok(h.ui._stallQtyPlusRect && h.ui._stallPricePlusRect, '数量与总价各有加减热区');

  h.input.handleTap(h.ui._stallQtyPlusRect.x + 10, h.ui._stallQtyPlusRect.y + 10);
  h.redraw();
  assert.equal(h.ui.stallSetupQty, 2);
  h.input.handleTap(h.ui._stallPricePlusRect.x + 10, h.ui._stallPricePlusRect.y + 10);
  h.redraw();
  assert.equal(h.ui.stallSetupPrice, 4, 'v0.58：总价每次只加 1 金币（默认价 3 → 4）');

  h.input.handleTap(h.ui._stallConfirmRect.x + 10, h.ui._stallConfirmRect.y + 10);
  assert.equal(h.ui.panel, 'stall', '确认后回到摊位主界面');
  const listed = h.state.getStallView()[0];
  assert.equal(listed.goodId, 'wheat');
  assert.equal(listed.qty, 2);
  assert.equal(listed.price, 4);
  assert.equal(h.state.player.getGood('wheat'), 8);

  h.redraw();
  h.input.handleTap(h.ui._stallTakeRects[0].x + 10, h.ui._stallTakeRects[0].y + 10);
  assert.equal(h.state.getStallView()[0].goodId, null);
  assert.equal(h.state.player.getGood('wheat'), 10);
});

test('v0.58 UI：总价每次只减 1，可一路减到 1 金并成功上架', () => {
  const h = makeHarness();
  h.state.player.addGood('carrotcake', 2); // 默认价 45 的高价道具
  h.ui.panel = 'stall';
  h.redraw();
  h.input.handleTap(h.ui._stallSlotRects[0].x + 10, h.ui._stallSlotRects[0].y + 10);
  h.redraw();
  h.input.handleTap(h.ui._stallGoodRects.carrotcake.x + 10, h.ui._stallGoodRects.carrotcake.y + 10);
  h.redraw();
  assert.equal(h.ui.stallSetupPrice, 45, '默认价只是初始值');

  h.input.handleTap(h.ui._stallPriceMinusRect.x + 10, h.ui._stallPriceMinusRect.y + 10);
  h.redraw();
  assert.equal(h.ui.stallSetupPrice, 44, '每次只减 1');
  for (let i = 0; i < 50; i += 1) {
    h.input.handleTap(h.ui._stallPriceMinusRect.x + 10, h.ui._stallPriceMinusRect.y + 10);
  }
  h.redraw();
  assert.equal(h.ui.stallSetupPrice, 1, '下限为 1 金，不会变成 0 或负数');

  h.input.handleTap(h.ui._stallConfirmRect.x + 10, h.ui._stallConfirmRect.y + 10);
  assert.equal(h.ui.panel, 'stall');
  assert.equal(h.state.getStallView()[0].price, 1, '1 金上架成功');
});

test('UI 解锁链路：点锁定槽花钻解锁；上架配置关闭后回到摊位', () => {
  const h = makeHarness();
  h.state.player.diamonds = 15;
  h.ui.panel = 'stall';
  h.redraw();
  const unlockRect = h.ui._stallUnlockRects[6];
  assert.ok(unlockRect);
  h.input.handleTap(unlockRect.x + 10, unlockRect.y + 10);
  assert.equal(h.state.getStallView()[6].unlocked, true);
  assert.equal(h.state.player.diamonds, 0);

  h.redraw();
  h.input.handleTap(h.ui._stallSlotRects[0].x + 10, h.ui._stallSlotRects[0].y + 10);
  assert.equal(h.ui.panel, 'stallSetup');
  h.input.handleTap(h.ui._modalClose.x + 10, h.ui._modalClose.y + 10);
  assert.equal(h.ui.panel, 'stall', '关闭上架配置回到摊位而不是直接退出');
});
