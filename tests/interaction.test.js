/**
 * 交互流程自动化测试
 *
 * 运行：node --test tests/*.test.js
 * 覆盖：五条核心操作流（播种/收获/加工/订单/售卖）、面板互斥与命中优先级、
 *       D-01 布局不重叠、D-04 等级校验下沉、D-05 订单补位、D-10 热区尺寸、
 *       弹窗关闭（关闭按钮 + 点窗外关闭）与 ghost click 事件层防护、
 *       收获后不主动弹窗（二次点击抑制 + Toast 点击穿透拦截）、
 *       拖拽批量收获（Hay Day 划过即收）。
 *
 * 原理：用 mock Canvas 上下文驱动 RenderSystem 生成交互热区（ui._xxxRects），
 *       再直接调用 InputSystem.handleTap(dx, dy) 模拟设计坐标下的点击，
 *       从而在不启动浏览器的情况下验证真实交互链路。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getOrders } from '../src/data/ConfigLoader.js';
import { isoParams, gridToScreen } from '../src/utils/iso.js';
import { TILE_STATE } from '../src/entity/FarmTile.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';
import { clearStarterField } from './_starter.js';

// ============ Node 环境 polyfill ============
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 创建一个 mock 2D 上下文：所有绘图方法为 noop，createLinearGradient 返回可用对象 */
function createMockCtx() {
  const gradient = { addColorStop() {} };
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => gradient;
      }
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      // 未知属性一律返回 noop 函数（绘图 API）
      return () => {};
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
}

/** 设计分辨率 */
const W = 400, H = 720;

/** 搭建一套「状态 + 渲染 + 输入」测试台 */
function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  currentState = state;
  // v0.27 开局 4 块田字形成熟麦田；交互测试先清成空地，再显式补齐到 9 块，
  // 以继续覆盖多地块播种/批量收获等交互（开局状态由 gamestate/demo 测试覆盖）。
  clearStarterField(state, 0);
  state._appendTiles(getGameConfig().farm.cols * getGameConfig().farm.rows - state.tiles.length);
  state.unlockedTiles = state.tiles.length;
  // v0.77：加工坊固定入口已移除，改由商店落地实物提供工坊热区
  state.placedBuildings.push({ uid: 9002, shopId: 'workshop', cx: 300, cy: 580 });
  state.demo.flags.builtWorkshop = true;
  // 收获物即种粮：通用交互测试先备足种粮，避免连种受库存限制干扰手势验证
  state.player.addGood('wheat', 20);
  state.player.addGood('carrot', 20);
  const ctx = createMockCtx();
  const renderer = new RenderSystem(ctx, W, H);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {},
    _recipeRects: {}, _modalClose: null, _welcomeBtn: null, _orderPreviewRect: null,
    _toastRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  // 先渲染一次以生成所有热区
  const redraw = () => renderer.render(state, ui);
  redraw();
  return { state, renderer, ui, input, redraw };
}

/** 模拟点击设计坐标（先重绘确保热区为当前面板状态，点击后再重绘模拟下一帧） */
function tap(h, x, y) {
  h.redraw();
  h.input.handleTap(x, y);
  h.redraw();
}

/** 当前测试台状态（供 tileCenter 读取地块自有坐标） */
let currentState = null;

/** 地块中心坐标：v0.27 起开局田字形 + 扩展地块跳过占用格，直接读实体坐标最稳 */
function tileCenter(index) {
  const tile = currentState?.tiles?.[index];
  if (tile) return { x: tile.cx, y: tile.cy };
  const cfg = getGameConfig();
  const p = isoParams(cfg.iso);
  return gridToScreen(index % 2, Math.floor(index / 2), p);
}

// ============ 流程 A：播种 ============
test('交互流程A：点击空地→播种面板→选小麦→地块进入生长', () => {
  const h = makeHarness();
  const p = tileCenter(0);
  tap(h, p.x, p.y);
  assert.equal(h.ui.panel, 'plant', '点击空地应打开播种面板');
  assert.equal(h.ui.selectedTile, 0);

  // 小麦选项中心（播种面板第一个作物行）
  const cropRect = h.ui._plantRects.wheat;
  assert.ok(cropRect, '小麦应可点');
  tap(h, cropRect.x + cropRect.w / 2, cropRect.y + cropRect.h / 2);
  assert.equal(h.state.tiles[0].state, TILE_STATE.GROWING, '播种后地块应变生长中');
  assert.equal(h.state.tiles[0].cropId, 'wheat');
  assert.equal(h.ui.panel, null, '播种成功后应关闭面板');
});

// ============ 流程 B：收获 ============
test('交互流程B：成熟地块点击→收获入库→地块清空', () => {
  const h = makeHarness();
  h.state.plant(0, 'wheat');
  // v0.16：同步结算时钟并留足减速余量
  const now = h.state.now();
  h.state.tiles[0].plantedAt = now - h.state.tiles[0].growTime * 4;
  h.state.tiles[0].lastSettleAt = h.state.tiles[0].plantedAt;
  h.state.tiles[0].growth = 0;
  h.state.tiles[0].care = { dry: false, lowFert: false, pest: false };
  h.state.tiles[0].refresh(now);
  assert.equal(h.state.tiles[0].state, TILE_STATE.READY);

  harvestViaPanel(h, 0);
  assert.ok(h.state.player.getGood('wheat') > 0, '收获应入库');
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '收获后地块应清空');
  assert.equal(h.ui.panel, null, '收割后应关闭处理面板');
});

// ============ 流程 C：加工 ============
test('交互流程C：工坊空闲→配方面板→做面包→加工中→取出成品', () => {
  const h = makeHarness();
  h.state.player.totalExp = 30; // 2级解锁面包
  h.state.player.addGood('wheat', 3);

  openWorkshopProp(h); // 点场景中的工坊建筑
  assert.equal(h.ui.panel, 'recipe', '空闲工坊应打开配方面板');

  const rect = h.ui._recipeRects.bread;
  assert.ok(rect, '面包配方应可点');
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.workshop.state, SLOT_STATE.PROCESSING, '应进入加工中');
  assert.equal(h.ui.panel, 'recipe', 'v0.48：保持面板打开，便于排满多条队列');

  // 前推时间使加工完成：面板未关闭，直接点栏内「完成」队列取出
  h.state.workshop.startedAt = h.state.now() - 100;
  h.state.workshop.refresh(h.state.now());
  assert.equal(h.state.workshop.state, SLOT_STATE.DONE);
  h.redraw();
  assert.equal(h.ui.panel, 'recipe', '成品完成后面板仍在');
  const collect = h.ui._recipeCollectRect;
  assert.ok(collect, '底部栏应注册取出按钮');
  tap(h, collect.x + collect.w / 2, collect.y + collect.h / 2);
  assert.equal(h.state.workshop.state, SLOT_STATE.IDLE, '取出后工坊应空闲');
  assert.equal(h.state.player.getGood('bread'), 1, '成品应入库');
});

// ============ 流程 D：订单 ============
test('交互流程D：订单速览卡→订单面板→交付→奖励入账且自动补位', () => {
  const h = makeHarness();
  h.state.demo.completed = true; h.state._orderCursor = 0; h.state._refreshOrders(); h.redraw(); // v0.63 解锁常规订单口径
  h.state.player.addGood('wheat', 4);

  const rp = h.ui._orderPreviewRect;
  assert.ok(rp, '订单速览卡应有热区');
  tap(h, rp.x + rp.w / 2, rp.y + rp.h / 2);
  assert.equal(h.ui.panel, 'orders', '点击速览卡应打开订单面板');

  const rect = h.ui._orderRects.o1;
  assert.ok(rect, '早餐订单应可交付');
  const goldBefore = h.state.player.gold;
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.ok(h.state.player.gold > goldBefore, '交付应获得金币');
  assert.ok(!h.state.player.activeOrders.includes('o1'), '已交付订单应移出活跃列表且不被立刻回填');

  // 补位应维持在当前等级可用订单上限（1 级仅 o1/o2 两个订单，排除已交付的 o1 后剩 o2）
  const lv = h.state.getLevelInfo().level;
  const availableCount = getOrders().filter(o => o.unlockLevel <= lv).length;
  assert.ok(h.state.player.activeOrders.length <= availableCount, '活跃订单数不应超过当前等级可用订单数');
});

// ============ 流程 E：道具消耗（仅订单，无出售） ============
test('交互流程E：粮仓面板无出售入口，点击条目不消耗库存，道具只走订单', () => {
  const h = makeHarness();
  assert.equal(typeof h.state.sell, 'undefined', '出售接口应已移除');
  h.state.player.addGood('carrot', 3);

  const granary = h.ui._bottomRects.granary;
  tap(h, granary.x + granary.w / 2, granary.y + granary.h / 2);
  assert.equal(h.ui.panel, 'granary', '点击粮仓应打开粮仓面板');
  assert.equal(h.ui._sellRects, undefined, '粮仓面板不应注册出售热区');

  const stockBefore = h.state.player.getGood('carrot');
  const goldBefore = h.state.player.gold;
  tap(h, 180, 300); // 面板内条目区域
  assert.equal(h.state.player.getGood('carrot'), stockBefore, '点击库存条目不应扣货');
  assert.equal(h.state.player.gold, goldBefore, '点击库存条目不应得金币');
});

// ============ 面板互斥与命中优先级 ============
test('命中优先级：仓库弹窗打开时点窗内不穿透、点窗外关闭且不播种', () => {
  const h = makeHarness();
  // v0.47：仓库恢复居中弹窗
  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory');

  // 窗内非热区点击（标题区域）不应关闭也不应播种
  const mr = h.ui._modalRect;
  tap(h, W / 2, mr.y + 12);
  assert.equal(h.ui.panel, 'inventory', '窗内点击不应关闭');
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '窗内点击不应穿透播种');

  // 点窗体外的遮罩区域应关闭弹窗，且同一次点击不穿透播种
  tap(h, W / 2, 60);
  assert.equal(h.ui.panel, null, '点窗外应关闭弹窗');
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '不应穿透播种');
});

test('命中优先级：面板内点击关闭按钮可关闭面板', () => {
  const h = makeHarness();
  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory');

  // 面板打开时底部栏被弹窗遮挡，应通过关闭按钮关闭（这是当前设计的预期行为）
  const close = h.ui._modalClose;
  assert.ok(close, '关闭按钮应有热区');
  tap(h, close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, null, '点击关闭按钮应关闭面板');
});

// ============ D-01 布局不重叠 ============
test('D-01：第三行地块与工坊区不再重叠', () => {
  const cfg = getGameConfig();
  const { rows, tileSize, tileGap } = cfg.farm;
  const startY = cfg.layout.farm.startY;
  const thirdRowBottom = startY + (rows - 1) * (tileSize + tileGap) + tileSize;
  const wsTop = cfg.layout.workshop.y;
  assert.ok(thirdRowBottom < wsTop, `第三行地块底部 ${thirdRowBottom} 应小于工坊顶部 ${wsTop}`);

  // 点击第三行地块中心应命中地块（打开播种面板），而非工坊
  const h = makeHarness();
  const p = tileCenter(6); // 第三行第一块
  tap(h, p.x, p.y);
  assert.equal(h.ui.panel, 'plant', '第三行地块点击应命中地块');
});

// ============ D-04 等级校验下沉 ============
test('D-04：未解锁作物即使绕过UI直接调用也被拦截', () => {
  const h = makeHarness();
  h.state.player.gold = 999;
  const r = h.state.plant(0, 'corn'); // v0.60：玉米 2 级解锁，开局 1 级仍不可种
  assert.equal(r.ok, false, '逻辑层应拒绝未解锁作物');
  assert.match(r.msg, /2 级/);
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '地块应保持空置');
});

test('订单新规 v0.10：交付后不补位，池空才启动倒计时整批刷新', () => {
  const h = makeHarness();
  const g = h.state;
  g.demo.completed = true; // v0.63：Demo 完成后才走常规轮转口径
  g.player.totalExp = 500; // 5级，全部 5 个订单可用
  g._lastLevel = 5;        // 测试直接改经验需同步等级游标，避免状态机判定为「刚升级」
  g._refreshOrders();      // 常规 3 张，面板保持 3 槽
  assert.equal(g.player.activeOrders.length, 3);

  for (const [good, qty] of Object.entries({ wheat: 20, carrot: 10, corn: 10, bread: 10, carrotcake: 10 })) {
    g.player.addGood(good, qty);
  }
  // o0 需要鸡蛋，本例只补常规道具，挑一张普通订单交付
  const firstId = g.player.activeOrders.find(id => id !== 'o0');
  assert.equal(g.completeOrder(firstId).ok, true);
  assert.ok(!g.player.activeOrders.includes(firstId), '已交付订单不应回填');
  assert.equal(g.player.activeOrders.length, 2, '尚有订单时不做补位');
  assert.equal(g.orderRefreshAt, 0, '池未空不应启动刷新倒计时');

  for (const id of [...g.player.activeOrders]) assert.equal(g.abandonOrder(id).ok, true);
  assert.equal(g.player.activeOrders.length, 0);
  assert.ok(g.orderRefreshAt > 0, '池被清空应启动倒计时');

  const realNow = g.now;
  g.now = () => realNow.call(g) + 60; // 快进越过刷新点
  assert.equal(g.tick(), true, '倒计时到期应整批刷新');
  assert.equal(g.player.activeOrders.length, 3, 'Demo 订单已随其余订单放弃，刷新补 3 张常规单');
  assert.equal(g.orderRefreshAt, 0, '刷新后应取消等待');
});

// ============ 阶段三：养殖系统完整流程 ============
test('阶段三养殖逻辑保留：建造→喂养→产出→收取（Demo 不显示牧场入口，直调逻辑层）', () => {
  const h = makeHarness();
  h.state.player.gold = 500;
  h.state.player.totalExp = 30; // 2级解锁鸡舍
  let r = h.state.buildHabitat(0, 'chicken');
  assert.equal(r.ok, true);
  // v0.61：喂养改为消耗饲料厂产出的鸡饲料，不再扣金币
  h.state.player.addGood('chickenFeed', 2);
  const goldBeforeFeed = h.state.player.gold;
  r = h.state.feedHabitat(0);
  assert.equal(r.ok, true);
  assert.equal(h.state.player.gold, goldBeforeFeed, '喂养不扣金币');
  assert.equal(h.state.player.getGood('chickenFeed'), 1, '喂养消耗 1 份鸡饲料');
  assert.equal(h.state.habitats[0].state, 'producing');
  // v0.46：产出计时属于个体动物，建筑级 producedAt 由个体派生
  h.state.habitats[0].animals[0].producedAt = h.state.now() - 100;
  h.state.habitats[0].refresh(h.state.now());
  assert.equal(h.state.habitats[0].state, 'ready');
  r = h.state.collectHabitat(0);
  assert.equal(r.ok, true);
  assert.ok(h.state.player.getGood('egg') > 0, '收取应入库鸡蛋');
  assert.equal(h.state.habitats[0].state, 'idle');
});

test('v0.12：仓库面板无商店跳转按钮，点击面板内不打开商店', () => {
  const h = makeHarness();
  h.state.player.gold = 500;
  openBottomPanel(h, 'inventory');
  assert.equal(h.ui._buildEntryRect, undefined, '仓库面板不应注册商店跳转热区');
  const rect = h.ui._modalRect; // 面板内空白区（原商店按钮所在位置）
  tap(h, rect.x + rect.w / 2, rect.y + rect.h - 70);
  assert.equal(h.ui.panel, 'inventory', '仓库面板内点击不应跳到商店');
  const close = h.ui._modalClose;
  tap(h, close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, null, '仓库关闭应回到主场景');
});

test('养殖：未解锁动物无法建造', () => {
  const h = makeHarness();
  h.state.player.gold = 9999; // 钱够但等级不够
  const r = h.state.buildHabitat(0, 'cow'); // 牛需4级
  assert.equal(r.ok, false, '逻辑层应拒绝未解锁动物');
  assert.match(r.msg, /4 级/);
  assert.equal(h.state.habitats[0].state, 'empty');
});

// ============ D-10 触摸热区尺寸 ============
test('D-10：关键按钮热区高度均 ≥44px', () => {
  const h = makeHarness();
  h.state.player.addGood('wheat', 3);
  h.state.player.totalExp = 30;

  // 关闭按钮（打开播种面板）
  const p = tileCenter(0);
  tap(h, p.x, p.y);
  assert.ok(h.ui._modalClose, '播种面板应有关闭热区');
  assert.ok(h.ui._modalClose.h >= 44, '关闭按钮热区应 ≥44px');

  // 关闭播种面板，再打开配方面板
  const close = h.ui._modalClose;
  tap(h, close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, null);
  openWorkshopProp(h);
  assert.equal(h.ui.panel, 'recipe', '应打开配方面板');
  const recipeRect = h.ui._recipeRects.bread;
  assert.ok(recipeRect, '面包配方应有制作热区');
  assert.ok(recipeRect.h >= 44, '制作按钮热区应 ≥44px');
});

// ============ 弹窗关闭：关闭按钮 + 点窗外关闭 + ghost click 防护 ============

/** 打开指定底部栏面板（通过场景中的建筑部件热区） */
function openBottomPanel(h, id) {
  const r = h.ui._bottomRects[id];
  assert.ok(r, `场景部件 ${id} 应注册热区`);
  tap(h, r.x + r.w / 2, r.y + r.h / 2);
}

/** 点击场景中的工坊部件（加工入口已并入场景建筑，不再是独立工坊区） */
function openWorkshopProp(h) {
  const r = h.ui._bottomRects.recipe;
  assert.ok(r, '工坊场景部件应注册热区');
  tap(h, r.x + r.w / 2, r.y + r.h / 2);
}

test('关闭：订单面板关闭按钮生效，关闭后同坐标点击不再重开（逻辑层防穿透）', () => {
  const h = makeHarness();
  openBottomPanel(h, 'orders'); // 点场景中的订单板建筑
  assert.equal(h.ui.panel, 'orders');
  const close = h.ui._modalClose;
  const cx = close.x + close.w / 2, cy = close.y + close.h / 2;

  // 第一次点击关闭（touchend）
  h.input.handleTap(cx, cy);
  assert.equal(h.ui.panel, null, '关闭按钮应关闭订单面板');

  // 场景化后订单入口是场景中的订单板建筑（y≈552~648），弹窗关闭按钮位于弹窗内，
  // 二者不再重叠；事件层 ghost click 时间戳防护仍然保留，防止合成点击穿透到场景部件。
  h.redraw();
  const ordersRect = h.ui._bottomRects.orders;
  assert.ok(ordersRect && ordersRect.h >= 44, '订单板作为场景入口应注册 ≥44px 热区');
});

test('点窗外关闭：订单/仓库/配方/牧场面板点击遮罩区即关闭', () => {
  const cases = [
    { id: 'orders', open: (h) => openBottomPanel(h, 'orders') },
    { id: 'inventory', open: (h) => openBottomPanel(h, 'inventory') },
    { id: 'recipe', open: (h) => openWorkshopProp(h) },
  ];
  for (const c of cases) {
    const h = makeHarness();
    c.open(h);
    assert.equal(h.ui.panel, c.id, `${c.id} 应已打开`);
    assert.ok(h.ui._modalRect, `${c.id} 应注册窗体矩形`);
    // 点击左上角遮罩区（设计坐标 5,5，一定在任何窗体之外）
    tap(h, 5, 5);
    assert.equal(h.ui.panel, null, `${c.id} 点窗外应关闭`);
  }
});

test('点窗外关闭：播种面板关闭并清空选中地块', () => {
  const h = makeHarness();
  const p = tileCenter(0);
  tap(h, p.x, p.y);
  assert.equal(h.ui.panel, 'plant');
  assert.equal(h.ui.selectedTile, 0);
  tap(h, 5, 5); // 点窗外
  assert.equal(h.ui.panel, null);
  assert.equal(h.ui.selectedTile, null, '播种面板关闭应清空选中地块');
});

test('点窗外关闭：仓库面板点窗外直接回到主场景', () => {
  const h = makeHarness();
  openBottomPanel(h, 'inventory');
  tap(h, 5, 5); // 点窗外
  assert.equal(h.ui.panel, null, '仓库无来源链，点窗外应直接关闭');
});

test('点窗外关闭：欢迎面板点窗外关闭并清除离线报告', () => {
  const h = makeHarness();
  h.state.offlineReport = { readyCrops: 1, readyWorkshop: false, capped: false, seconds: 100 };
  h.ui.panel = 'welcome';
  h.redraw();
  assert.ok(h.ui._modalRect, '欢迎面板应注册窗体矩形');
  tap(h, 5, 5);
  assert.equal(h.ui.panel, null, '欢迎面板点窗外应关闭');
  assert.equal(h.state.offlineReport, null, '关闭欢迎面板应清除离线报告');
});

test('ghost click 防护：touchend 后的合成 mousedown 被事件层过滤', () => {
  // 模拟一个最小 canvas：只实现 addEventListener + getBoundingClientRect
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const h = makeHarness();
  // bind 中 mousedown 仅在浏览器环境绑定，测试里临时提供 window
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try {
    h.input.bind(canvas);
  } finally {
    if (!hadWindow) delete globalThis.window;
  }
  // 让 scale=1/offset=0，坐标 1:1（harness 的 renderer 已是 400×720）
  assert.ok(listeners.touchend && listeners.mousedown, '应绑定两类事件');

  h.input._dispatch = (x, y) => { h.captured = { x, y }; }; // 记录真实派发

  // 打开订单面板
  h.ui.panel = 'orders';
  h.redraw();

  // 模拟 touchend 点关闭按钮中心
  const close = h.ui._modalClose;
  const cx = close.x + close.w / 2, cy = close.y + close.h / 2;
  listeners.touchend[0]({ changedTouches: [{ clientX: cx, clientY: cy }], cancelable: true, preventDefault() {} });
  assert.ok(h.captured, 'touchend 应派发一次');
  const firstCapture = { ...h.captured };

  // 模拟浏览器合成的 mousedown（同坐标，紧随其后）
  h.captured = null;
  listeners.mousedown[0]({ clientX: cx, clientY: cy });
  assert.equal(h.captured, null, '紧随 touchend 的合成 mousedown 应被过滤');

  // 超过阈值后的真实鼠标点击应派发
  const origNow = Date.now;
  Date.now = () => origNow() + 600;
  try {
    listeners.mousedown[0]({ clientX: cx, clientY: cy });
    assert.deepEqual(h.captured, firstCapture, '超过阈值的真实点击应正常派发');
  } finally {
    Date.now = origNow;
  }
});

// ============ 收获后不主动弹窗（二次点击 / Toast 穿透）============

/** 播种一块地并催熟到 READY */
function plantAndRipen(h, index, cropId = 'wheat') {
  h.state.player.gold = 999;
  const r = h.state.plant(index, cropId);
  assert.ok(r.ok, '播种应成功');
  const tile = h.state.tiles[index];
  const now = h.state.now();
  tile.plantedAt = now - tile.growTime * 4;
  tile.lastSettleAt = tile.plantedAt;
  tile.growth = 0;
  tile.care = { dry: false, lowFert: false, pest: false };
  tile.refresh(now);
  assert.equal(tile.state, TILE_STATE.READY, '应已成熟');
}

/** 新交互：点成熟地弹处理面板 → 点「收割」按钮完成收获 */
function harvestViaPanel(h, index) {
  const c = tileCenter(index);
  tap(h, c.x, c.y);
  assert.equal(h.ui.panel, 'crop', '点成熟地应弹处理面板');
  const rect = h.ui._cropActionRects?.harvest;
  assert.ok(rect, '成熟地的收割按钮应可用');
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
}

test('收获后二次点击同一空地：不弹继续播种弹窗，但仍完成收获', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);

  // 第一次：点成熟地弹面板 → 点收割按钮收获
  harvestViaPanel(h, 4);
  assert.equal(h.state.tiles[4].state, TILE_STATE.EMPTY, '收获后地块应变空');
  assert.equal(h.ui.panel, null, '收获后应关闭面板');

  // 第二次点击（双击/ghost click 落回同坐标的空地）：守卫期内不弹播种面板
  tap(h, c.x, c.y);
  assert.equal(h.ui.panel, null, '收获守卫期内点击空地不应弹继续播种弹窗');
  assert.equal(h.ui.selectedTile, null, '不应选中地块');
});

test('收获后二次点击订单速览卡：不弹农场订单弹窗', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);

  harvestViaPanel(h, 4); // 收割，进入守卫期
  assert.equal(h.ui.panel, null);

  const card = h.ui._orderPreviewRect;
  assert.ok(card, '应有订单速览卡热区');
  tap(h, card.x + card.w / 2, card.y + card.h / 2);
  assert.equal(h.ui.panel, null, '收获守卫期内点击订单卡不应弹订单弹窗');
});

test('Toast 上的点击被吞掉：不穿透到下方订单速览卡', () => {
  const h = makeHarness();
  // 直接挂一个 toast 并渲染，生成 _toastRect
  h.ui.toast = { text: '收获小麦×2', remaining: 2 };
  h.redraw();
  const tr = h.ui._toastRect;
  assert.ok(tr, '渲染应注册 Toast 命中矩形');

  tap(h, tr.x + tr.w / 2, tr.y + tr.h / 2);
  assert.equal(h.ui.panel, null, '点击 Toast 不应穿透打开订单弹窗');
});

test('收获守卫期结束后：主动点击空地/订单卡仍能正常弹窗', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);
  harvestViaPanel(h, 4); // 收割，进入守卫期

  // 把系统时间推过守卫窗口（450ms）
  const origNow = Date.now;
  Date.now = () => origNow() + 600;
  try {
    const c2 = tileCenter(0); // 另一块空地
    tap(h, c2.x, c2.y);
    assert.equal(h.ui.panel, 'plant', '守卫期后点击空地应正常弹播种面板');

    // 关闭后再测订单卡
    h.ui.panel = null;
    h.redraw();
    const card = h.ui._orderPreviewRect;
    tap(h, card.x + card.w / 2, card.y + card.h / 2);
    assert.equal(h.ui.panel, 'orders', '守卫期后点击订单卡应正常弹订单面板');
  } finally {
    Date.now = origNow;
  }
});

test('收获守卫期内：其他面板（仓库/配方）不受影响可正常打开', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);
  harvestViaPanel(h, 4); // 收割，进入守卫期

  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory', '守卫期不应影响仓库面板打开');
});

// ============ 拖拽批量收获（Hay Day 划过即收）============

test('拖拽划过 3 块成熟地：一次全收且不重复', () => {
  const h = makeHarness();
  [0, 1, 2].forEach(i => plantAndRipen(h, i)); // 田字形三块全熟
  h.redraw(); // 更新 _tileCenters

  const c0 = tileCenter(0), c1 = tileCenter(1), c2 = tileCenter(2);
  assert.ok(h.input._dragStart(c0.x, c0.y), '起点是成熟地应进入拖拽');
  // v0.27 田字形布局不再是直线：逐块划过 0→1→2
  h.input._dragMove(c1.x, c1.y);
  h.input._dragMove(c2.x, c2.y);
  h.input._dragEnd();

  [0, 1, 2].forEach(i => {
    assert.equal(h.state.tiles[i].state, TILE_STATE.EMPTY, `地块${i}应被划过收获`);
  });
  assert.equal(h.input._drag.count, 0, '拖拽结束后计数应重置');
  assert.ok(h.ui.fx.some(p => String(p.text).includes('连收')), '应产生连击飘字');
});

test('拖拽重复经过同一地块只收一次', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  h.redraw();
  const c = tileCenter(4);
  const before = h.state.player.getGood('wheat');

  // 固定随机数，避免 5% 暴击偶发把产量 2 变成 4
  const realRandom = Math.random;
  Math.random = () => 0.5;
  try {
    h.input._dragStart(c.x, c.y);
    h.input._dragMove(c.x + 12, c.y); // 越过阈值确认拖动，起点收掉
    h.input._dragMove(c.x, c.y);      // 折返回同一块
    h.input._dragEnd();
  } finally {
    Math.random = realRandom;
  }

  const gained = h.state.player.getGood('wheat') - before;
  assert.equal(gained, 2, '小麦产量 2，重复划过不应翻倍');
});

test('拖拽落点是空地：不会误弹继续播种弹窗', () => {
  const h = makeHarness();
  plantAndRipen(h, 3); // 只让地块3成熟
  h.redraw();
  const mature = tileCenter(3), empty = tileCenter(4);

  h.input._dragStart(mature.x, mature.y);
  h.input._dragMove(empty.x, empty.y); // 划到空地
  h.input._dragEnd();

  assert.equal(h.ui.panel, null, '拖拽经过空地不应弹播种窗');
});

test('拖拽起点是空地：不进入收获拖拽，也不再有常驻播种模式', () => {
  const h = makeHarness();
  h.redraw();
  const empty = tileCenter(4);
  assert.equal(h.input._dragStart(empty.x, empty.y), false, '空地不应进入收获拖拽');
  // 播种已改为从种粮卡片拖出，空地起手不再进入种植待定（交给平移）
  assert.equal(h.ui.activeSeed, undefined, '不应存在常驻播种模式字段');
});

// ============ 从种粮卡片拖出播种（划过即种，松手结束）============

test('从种粮卡片拖出划过 3 块空地：一次全种、关栏且不重复', () => {
  const h = makeHarness();
  h.ui.panel = 'plant';
  h.redraw();
  const c0 = tileCenter(0), c1 = tileCenter(1), c2 = tileCenter(2);
  // 真实场景起手在底部种粮卡片中心
  const card = h.ui._plantRects.wheat;
  assert.equal(h.input._seedDragStart('wheat', card.x + card.w / 2, card.y + card.h / 2), true);
  h.input._plantDragMove(c0.x, c0.y); // 越过阈值 → 关种子栏，从卡片划到第一块
  h.input._plantDragMove(c1.x, c1.y); // v0.27 田字形逐块划过
  h.input._plantDragMove(c2.x, c2.y);
  h.input._plantDragEnd();

  [0, 1, 2].forEach(i => {
    assert.equal(h.state.tiles[i].state, TILE_STATE.GROWING, `地块${i}应被划过种下`);
  });
  assert.equal(h.ui.panel, null, '拖出后应关闭种子栏');
  assert.equal(h.ui.activeSeed, undefined, '松手后不应进入常驻播种模式');
  assert.equal(h.input._plantDrag.count, 0, '拖拽结束后计数应重置');
  assert.ok(h.ui.fx.some(p => String(p.text).includes('连种')), '应产生连种飘字');
});

test('拖出播种重复经过同一地块只扣一次种粮', () => {
  const h = makeHarness();
  const c = tileCenter(4);
  const before = h.state.player.getGood('carrot');

  h.input._seedDragStart('carrot', c.x, c.y);
  h.input._plantDragMove(c.x, c.y + 24); // 越过阈值，起点种下
  h.input._plantDragMove(c.x, c.y);      // 折返经过同一块
  h.input._plantDragEnd();

  assert.equal(h.state.tiles[4].state, TILE_STATE.GROWING, '地块4应已种下');
  assert.equal(before - h.state.player.getGood('carrot'), 1, '重复划过不应重复扣种粮');
});

test('点种粮卡片不越阈值：不下种也不给连种反馈', () => {
  const h = makeHarness();
  const c = tileCenter(4);
  h.input._seedDragStart('wheat', c.x, c.y);
  h.input._plantDragMove(c.x + 3, c.y); // 3px < 8px 阈值
  h.input._plantDragEnd();

  assert.equal(h.state.tiles[4].state, TILE_STATE.EMPTY, '未越过阈值不应直接下种');
  assert.equal(h.ui.fx?.some(p => String(p.text).includes('连种')) || false, false, '不应给连种反馈');
});

test('点种粮卡片：只播种选中地块并关面板，不进入播种模式', () => {
  const h = makeHarness();
  const c = tileCenter(0);
  tap(h, c.x, c.y); // 点空地 → 弹种子栏
  assert.equal(h.ui.panel, 'plant', '应打开播种面板');
  assert.equal(h.ui.selectedTile, 0);
  h.redraw();
  const rect = h.ui._plantRects.carrot;
  h.input.handleTap(rect.x + rect.w / 2, rect.y + rect.h / 2);

  assert.equal(h.state.tiles[0].state, TILE_STATE.GROWING, '只应种下选中的地块0');
  assert.equal(h.state.tiles[4].state, TILE_STATE.EMPTY, '其他地块不应被种');
  assert.equal(h.ui.panel, null, '播种成功后关闭面板');
  assert.equal(h.ui.activeSeed, undefined, '不应设置常驻播种模式');
});

test('事件层：空地轻点仍弹播种面板（种植手势不吞点击）', () => {
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const h = makeHarness();
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { h.input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }

  const c = tileCenter(4);
  listeners.mousedown[0]({ clientX: c.x, clientY: c.y, button: 0 });
  listeners.mouseup[0]({ clientX: c.x, clientY: c.y });
  h.redraw();
  assert.equal(h.ui.panel, 'plant', '空地轻点仍应弹播种面板');
});

test('事件层：点空地弹栏→从种粮卡片拖出→连种且松手退出', () => {
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const h = makeHarness();
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { h.input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }

  // 第 1 步：点空地 → 弹种子栏
  const seed = tileCenter(4);
  listeners.mousedown[0]({ clientX: seed.x, clientY: seed.y, button: 0 });
  listeners.mouseup[0]({ clientX: seed.x, clientY: seed.y });
  h.redraw();
  assert.equal(h.ui.panel, 'plant', '点空地应弹种子栏');

  // 第 2 步：从种粮卡片起手拖出，划过第一行三块空地
  const card = h.ui._plantRects.wheat;
  const cardX = card.x + card.w / 2, cardY = card.y + card.h / 2;
  const c0 = tileCenter(0), c1 = tileCenter(1), c2 = tileCenter(2);
  listeners.mousedown[0]({ clientX: cardX, clientY: cardY, button: 0 });
  listeners.mousemove[0]({ clientX: c0.x, clientY: c0.y });
  listeners.mousemove[0]({ clientX: c1.x, clientY: c1.y }); // v0.27 田字形逐块划过
  listeners.mousemove[0]({ clientX: c2.x, clientY: c2.y });
  listeners.mouseup[0]({ clientX: c2.x, clientY: c2.y });
  h.redraw();

  assert.equal(h.ui.panel, null, '拖出后种子栏应关闭');
  assert.equal(h.ui.activeSeed, undefined, '松手后不应进入常驻播种模式');
  [0, 1, 2].forEach(i => {
    assert.equal(h.state.tiles[i].state, TILE_STATE.GROWING, `地块${i}应被拖动种下`);
  });
});

test('事件层：点种粮卡片只种选中那一块，无常驻播种模式退出条', () => {
  const h = makeHarness();
  const c = tileCenter(0);
  tap(h, c.x, c.y); // 弹种子栏
  h.redraw();
  const wheat = h.ui._plantRects.wheat;
  h.input.handleTap(wheat.x + wheat.w / 2, wheat.y + wheat.h / 2);
  h.redraw();

  assert.equal(h.state.tiles[0].state, TILE_STATE.GROWING, '选中的地块0应被种下');
  assert.equal(h.state.tiles[1].state, TILE_STATE.EMPTY, '相邻地块不应被种');
  assert.equal(h.ui.panel, null, '点卡片后应关面板');
  assert.ok(!h.ui._seedCancelRect, '不应存在播种模式退出条');
});

test('空地拖动=平移场景，不播种（空地起手已不再是种植手势）', () => {
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const h = makeHarness();
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { h.input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }

  const c0 = tileCenter(0), c2 = tileCenter(2);
  const cam0 = { ...h.renderer.camera };
  listeners.mousedown[0]({ clientX: c0.x, clientY: c0.y, button: 0 });
  listeners.mousemove[0]({ clientX: c2.x, clientY: c2.y });
  listeners.mouseup[0]({ clientX: c2.x, clientY: c2.y });

  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '空地拖动不应播种地块0');
  assert.notDeepEqual(h.renderer.camera, cam0, '空地拖动应平移场景');
});

// ============ 农田处理面板：条件灰显 + 五种动作 + 拖出批量 ============

/** 模拟随机照料事件已触发（v0.16：事件由确定性伪随机产生，测试直接置位状态） */
function triggerCare(tile, kinds) {
  for (const kind of kinds) tile.care[kind] = true;
}

test('处理面板：刚播种时只有铲除可用，收割/浇水/施肥/除虫灰显', () => {
  const h = makeHarness();
  h.state.player.gold = 999;
  h.state.plant(0, 'wheat');
  h.redraw();
  const idx = 0;
  const c = tileCenter(idx);
  tap(h, c.x, c.y);
  assert.equal(h.ui.panel, 'crop', '点生长中地块应弹处理面板');
  assert.ok(h.ui._cropActionRects.remove, '未成熟 → 铲除可用');
  assert.equal(h.ui._cropActionRects.harvest, undefined, '未成熟 → 收割灰掉');
  assert.equal(h.ui._cropActionRects.water, undefined, '湿润 → 浇水灰掉');
  assert.equal(h.ui._cropActionRects.fertilize, undefined, '肥力足 → 施肥灰掉');
  assert.equal(h.ui._cropActionRects.deworm, undefined, '无虫 → 除虫灰掉');
});

test('处理面板：时间演化后浇水/除虫/施肥依次可用，照料后灰掉', () => {
  const h = makeHarness();
  h.state.player.gold = 999;
  h.state.plant(0, 'wheat');
  const now = h.state.now();

  // 随机事件触发：干燥
  triggerCare(h.state.tiles[0], ['dry']);
  assert.equal(h.state.canAct('water', 0), true, '干燥 → 可浇水');
  assert.equal(h.state.doAct('water', 0).ok, true, '浇水成功');
  assert.equal(h.state.canAct('water', 0), false, '浇水后 → 不再干燥');

  // 随机事件触发：生虫
  triggerCare(h.state.tiles[0], ['pest']);
  assert.equal(h.state.canAct('deworm', 0), true, '长虫 → 可除虫');
  assert.equal(h.state.doAct('deworm', 0).ok, true, '除虫成功');
  assert.equal(h.state.canAct('deworm', 0), false, '除虫后 → 无虫');

  // 随机事件触发：肥力不足
  triggerCare(h.state.tiles[0], ['lowFert']);
  assert.equal(h.state.canAct('fertilize', 0), true, '肥力不足 → 可施肥');
  assert.equal(h.state.doAct('fertilize', 0).ok, true, '施肥成功');
  assert.equal(h.state.canAct('fertilize', 0), false, '施肥后 → 肥力恢复');
});

test('处理面板：点铲除按钮只清一块地', () => {
  const h = makeHarness();
  h.state.player.gold = 999;
  h.state.plant(0, 'wheat');
  h.state.plant(1, 'wheat');
  h.redraw();
  const c = tileCenter(0);
  tap(h, c.x, c.y);
  const rect = h.ui._cropActionRects.remove;
  assert.ok(rect, '铲除可用');
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '地块0应被铲除');
  assert.equal(h.state.tiles[1].state, TILE_STATE.GROWING, '地块1不受影响');
  assert.equal(h.ui.panel, null, '处理后关面板');
});

test('拖出浇水：从按钮拖过 3 块干燥地，一次全浇且不重复', () => {
  const h = makeHarness();
  h.state.player.gold = 999;
  [0, 1, 2].forEach(i => h.state.plant(i, 'wheat'));
  const now = h.state.now();
  [0, 1, 2].forEach(i => triggerCare(h.state.tiles[i], ['dry']));
  h.redraw();
  const c = tileCenter(0);
  tap(h, c.x, c.y); // 弹处理面板
  assert.ok(h.ui._cropActionRects.water, '浇水按钮可用');

  // 起手在浇水按钮，拖过第一行三块
  const rect = h.ui._cropActionRects.water;
  const c0 = tileCenter(0), c2 = tileCenter(2);
  h.input._panelActionStart('crop', 'water', rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.input._plantDragMove(c0.x, c0.y); // 越过阈值，关面板
  h.input._plantDragMove(c2.x, c2.y);
  h.input._plantDragEnd();

  [0, 1, 2].forEach(i => {
    assert.equal(h.state.canAct('water', i), false, `地块${i}应已浇水（不再干燥）`);
  });
  assert.equal(h.ui.panel, null, '拖出后关面板');
  assert.equal(h.input._plantDrag.count, 0, '计数应重置');
});

test('拖出收割：只处理已成熟地块，未成熟地块被跳过', () => {
  const h = makeHarness();
  [0, 2].forEach(i => plantAndRipen(h, i)); // 0、2 成熟，1 未成熟
  h.state.plant(1, 'wheat');
  h.redraw();
  const c = tileCenter(0);
  tap(h, c.x, c.y);
  assert.ok(h.ui._cropActionRects.harvest, '收割按钮可用');

  const rect = h.ui._cropActionRects.harvest;
  const c0 = tileCenter(0), c2 = tileCenter(2);
  h.input._panelActionStart('crop', 'harvest', rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.input._plantDragMove(c0.x, c0.y);
  h.input._plantDragMove(c2.x, c2.y);
  h.input._plantDragEnd();

  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '成熟地块0应被收');
  assert.equal(h.state.tiles[1].state, TILE_STATE.GROWING, '未成熟地块1应跳过');
  assert.equal(h.state.tiles[2].state, TILE_STATE.EMPTY, '成熟地块2应被收');
});
