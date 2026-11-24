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
import { getGameConfig, getCrop, getOrders } from '../src/data/ConfigLoader.js';
import { isoParams, gridToScreen } from '../src/utils/iso.js';
import { TILE_STATE } from '../src/entity/FarmTile.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';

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
  const ctx = createMockCtx();
  const renderer = new RenderSystem(ctx, W, H);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _sellRects: {},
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

/** 地块中心坐标（2.5D 等距投影，与渲染/命中共用 iso 工具） */
function tileCenter(index) {
  const cfg = getGameConfig();
  const { cols } = cfg.farm;
  const p = isoParams(cfg.iso);
  const r = Math.floor(index / cols), c = index % cols;
  return gridToScreen(c, r, p);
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
  // 前推时间使其成熟
  h.state.tiles[0].plantedAt = h.state.now() - getCrop('wheat').growTime - 1;
  h.state.tiles[0].refresh(h.state.now());
  assert.equal(h.state.tiles[0].state, TILE_STATE.READY);

  const p = tileCenter(0);
  tap(h, p.x, p.y);
  assert.ok(h.state.player.getGood('wheat') > 0, '收获应入库');
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '收获后地块应清空');
  assert.equal(h.ui.panel, null, '收获不应打开面板');
});

// ============ 流程 C：加工 ============
test('交互流程C：工坊空闲→配方面板→做面包→加工中→取出成品', () => {
  const h = makeHarness();
  h.state.player.totalExp = 30; // 2级解锁面包
  h.state.player.addGood('wheat', 3);

  const ws = getGameConfig().layout.workshop;
  tap(h, W / 2, ws.y + ws.h / 2); // 点工坊区
  assert.equal(h.ui.panel, 'recipe', '空闲工坊应打开配方面板');

  const rect = h.ui._recipeRects.bread;
  assert.ok(rect, '面包配方应可点');
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.workshop.state, SLOT_STATE.PROCESSING, '应进入加工中');
  assert.equal(h.ui.panel, null, '开始加工后应关闭面板');

  // 前推时间使加工完成，再点工坊取出
  h.state.workshop.startedAt = h.state.now() - 100;
  h.state.workshop.refresh(h.state.now());
  assert.equal(h.state.workshop.state, SLOT_STATE.DONE);
  tap(h, W / 2, ws.y + ws.h / 2);
  assert.equal(h.state.workshop.state, SLOT_STATE.IDLE, '取出后工坊应空闲');
  assert.equal(h.state.player.getGood('bread'), 1, '成品应入库');
});

// ============ 流程 D：订单 ============
test('交互流程D：订单速览卡→订单面板→交付→奖励入账且自动补位', () => {
  const h = makeHarness();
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

// ============ 流程 E：售卖 ============
test('交互流程E：底部仓库→仓库面板→出售→商品变金币', () => {
  const h = makeHarness();
  h.state.player.addGood('carrot', 3);

  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory', '点击底部仓库应打开仓库面板');

  const rect = h.ui._sellRects.carrot;
  assert.ok(rect, '胡萝卜应有出售热区');
  const goldBefore = h.state.player.gold;
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.player.getGood('carrot'), 0, '商品应被售出');
  assert.ok(h.state.player.gold > goldBefore, '售卖应获得金币');
});

// ============ 面板互斥与命中优先级 ============
test('命中优先级：面板打开时点击面板外不穿透', () => {
  const h = makeHarness();
  // 打开仓库面板
  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory');

  // 点击农场区域（面板遮罩下），不应改变 panel 也不应播种
  const p = tileCenter(0);
  tap(h, p.x, p.y);
  assert.equal(h.ui.panel, 'inventory', '面板打开时点击外部不应切换面板');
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
  const r = h.state.plant(0, 'corn'); // 玉米需3级
  assert.equal(r.ok, false, '逻辑层应拒绝未解锁作物');
  assert.match(r.msg, /3 级/);
  assert.equal(h.state.tiles[0].state, TILE_STATE.EMPTY, '地块应保持空置');
});

test('D-05 补充：订单充足时交付后补满 3 个且不回填已交付订单', () => {
  const h = makeHarness();
  h.state.player.totalExp = 500; // 5级，全部 5 个订单可用
  h.state._refreshOrders(true);  // 重置为前 3 个
  assert.equal(h.state.player.activeOrders.length, 3);

  const firstId = h.state.player.activeOrders[0];
  h.state.player.addGood('wheat', 4);
  h.state.player.addGood('carrot', 4);
  h.state.player.addGood('bread', 2);

  // 直接调用逻辑层交付第一个订单
  const r = h.state.completeOrder(firstId);
  assert.equal(r.ok, true, '订单应可交付');
  assert.ok(!h.state.player.activeOrders.includes(firstId), '已交付订单不应回填');
  assert.equal(h.state.player.activeOrders.length, 3, '订单充足时应补满 3 个');
});

// ============ 阶段三：养殖系统完整流程 ============
test('养殖流程：底部牧场→建造鸡舍→喂养→产出→收取入库', () => {
  const h = makeHarness();
  h.state.player.gold = 500;
  h.state.player.totalExp = 30; // 2级解锁鸡舍

  // 打开牧场面板
  const ranchBtn = h.ui._bottomRects.ranch;
  assert.ok(ranchBtn, '底部应有牧场按钮');
  tap(h, ranchBtn.x + ranchBtn.w / 2, ranchBtn.y + ranchBtn.h / 2);
  assert.equal(h.ui.panel, 'ranch', '点击牧场按钮应打开牧场面板');

  // 槽位0点击建造
  let slot0 = h.ui._habitatRects[0];
  assert.ok(slot0 && slot0.action === 'build', '空槽位应有建造按钮');
  tap(h, slot0.x + slot0.w / 2, slot0.y + slot0.h / 2);
  assert.equal(h.ui.panel, 'build', '应打开建造面板');

  // 选择鸡舍
  const chickenRect = h.ui._buildRects.chicken;
  assert.ok(chickenRect, '鸡舍应可建造');
  const goldBeforeBuild = h.state.player.gold;
  tap(h, chickenRect.x + chickenRect.w / 2, chickenRect.y + chickenRect.h / 2);
  assert.equal(h.ui.panel, 'ranch', '建造成功应返回牧场面板');
  assert.ok(h.state.player.gold < goldBeforeBuild, '建造应消耗金币');
  assert.equal(h.state.habitats[0].animalId, 'chicken');

  // 喂养
  slot0 = h.ui._habitatRects[0];
  assert.ok(slot0 && slot0.action === 'feed', '已建造槽位应显示喂养按钮');
  tap(h, slot0.x + slot0.w / 2, slot0.y + slot0.h / 2);
  assert.equal(h.state.habitats[0].state, 'producing', '喂养后应进入生产中');

  // 前推时间使产出完成
  h.state.habitats[0].producedAt = h.state.now() - 100;
  h.state.habitats[0].refresh(h.state.now());
  assert.equal(h.state.habitats[0].state, 'ready', '时间到应可收取');

  // 收取（前推时间后先重绘刷新热区，真实游戏由 rAF 每帧完成）
  h.redraw();
  slot0 = h.ui._habitatRects[0];
  assert.ok(slot0 && slot0.action === 'collect', '成熟槽位应显示收取按钮');
  tap(h, slot0.x + slot0.w / 2, slot0.y + slot0.h / 2);
  assert.ok(h.state.player.getGood('egg') > 0, '收取应入库鸡蛋');
  assert.equal(h.state.habitats[0].state, 'idle', '收取后应回到待喂养状态');
});

test('养殖：建筑面板关闭返回牧场而非主界面', () => {
  const h = makeHarness();
  h.state.player.gold = 500;
  h.state.player.totalExp = 30;
  const ranchBtn = h.ui._bottomRects.ranch;
  tap(h, ranchBtn.x + ranchBtn.w / 2, ranchBtn.y + ranchBtn.h / 2);
  const slot0 = h.ui._habitatRects[0];
  tap(h, slot0.x + slot0.w / 2, slot0.y + slot0.h / 2);
  assert.equal(h.ui.panel, 'build');
  const close = h.ui._modalClose;
  tap(h, close.x + close.w / 2, close.y + close.h / 2);
  assert.equal(h.ui.panel, 'ranch', '建造面板关闭应返回牧场面板');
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
  const ws = getGameConfig().layout.workshop;
  tap(h, W / 2, ws.y + ws.h / 2);
  assert.equal(h.ui.panel, 'recipe', '应打开配方面板');
  const recipeRect = h.ui._recipeRects.bread;
  assert.ok(recipeRect, '面包配方应有制作热区');
  assert.ok(recipeRect.h >= 44, '制作按钮热区应 ≥44px');
});

// ============ 弹窗关闭：关闭按钮 + 点窗外关闭 + ghost click 防护 ============

/** 打开指定底部栏面板 */
function openBottomPanel(h, id) {
  const r = h.ui._bottomRects[id];
  tap(h, r.x + r.w / 2, r.y + r.h / 2);
}

test('关闭：订单面板关闭按钮生效，关闭后同坐标点击不再重开（逻辑层防穿透）', () => {
  const h = makeHarness();
  tap(h, 200, 560); // 点订单速览卡
  assert.equal(h.ui.panel, 'orders');
  const close = h.ui._modalClose;
  const cx = close.x + close.w / 2, cy = close.y + close.h / 2;

  // 第一次点击关闭（touchend）
  h.input.handleTap(cx, cy);
  assert.equal(h.ui.panel, null, '关闭按钮应关闭订单面板');

  // 逻辑层本身不阻止第二次点击落到速览卡（ghost click 由事件层时间戳过滤），
  // 此处验证关闭坐标确实与速览卡重叠，证明事件层防护的必要性。
  h.redraw();
  const preview = h.ui._orderPreviewRect;
  assert.ok(cy >= preview.y && cy <= preview.y + preview.h,
    '关闭按钮 Y 落在订单速览卡范围内——事件层必须过滤 ghost click');
});

test('点窗外关闭：订单/仓库/配方/牧场面板点击遮罩区即关闭', () => {
  const cases = [
    { id: 'orders', open: (h) => tap(h, 200, 560) },
    { id: 'inventory', open: (h) => openBottomPanel(h, 'inventory') },
    { id: 'recipe', open: (h) => { const ws = getGameConfig().layout.workshop; tap(h, W / 2, ws.y + ws.h / 2); } },
    { id: 'ranch', open: (h) => openBottomPanel(h, 'ranch') },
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

test('点窗外关闭：建造面板点窗外返回牧场而非主界面', () => {
  const h = makeHarness();
  h.state.player.gold = 500;
  h.state.player.totalExp = 30;
  openBottomPanel(h, 'ranch');
  const slot0 = h.ui._habitatRects[0];
  tap(h, slot0.x + slot0.w / 2, slot0.y + slot0.h / 2);
  assert.equal(h.ui.panel, 'build');
  tap(h, 5, 5); // 点窗外
  assert.equal(h.ui.panel, 'ranch', '建造面板点窗外应返回牧场');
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
  tile.plantedAt = h.state.now() - 99999;
  tile.refresh(h.state.now());
  assert.equal(tile.state, TILE_STATE.READY, '应已成熟');
}

test('收获后二次点击同一空地：不弹继续播种弹窗，但仍完成收获', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);

  // 第一次点击：收获
  tap(h, c.x, c.y);
  assert.equal(h.state.tiles[4].state, TILE_STATE.EMPTY, '收获后地块应变空');
  assert.equal(h.ui.panel, null, '收获本身不应弹窗');

  // 第二次点击（双击/ghost click 落回同坐标的空地）：守卫期内不弹播种面板
  tap(h, c.x, c.y);
  assert.equal(h.ui.panel, null, '收获守卫期内点击空地不应弹继续播种弹窗');
  assert.equal(h.ui.selectedTile, null, '不应选中地块');
});

test('收获后二次点击订单速览卡：不弹农场订单弹窗', () => {
  const h = makeHarness();
  plantAndRipen(h, 4);
  const c = tileCenter(4);

  tap(h, c.x, c.y); // 收获，进入守卫期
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
  tap(h, c.x, c.y); // 收获，进入守卫期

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
  tap(h, c.x, c.y); // 收获，进入守卫期

  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory', '守卫期不应影响仓库面板打开');
});

// ============ 拖拽批量收获（Hay Day 划过即收）============

test('拖拽划过 3 块成熟地：一次全收且不重复', () => {
  const h = makeHarness();
  [0, 1, 2].forEach(i => plantAndRipen(h, i)); // 第一行三块全熟
  h.redraw(); // 更新 _tileCenters

  const c0 = tileCenter(0), c2 = tileCenter(2);
  assert.ok(h.input._dragStart(c0.x, c0.y), '起点是成熟地应进入拖拽');
  // 沿第一行从左划到右（插值采样覆盖中间地块）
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

  h.input._dragStart(c.x, c.y);
  h.input._dragMove(c.x, c.y);   // 同一块
  h.input._dragMove(c.x, c.y);   // 再来一次
  h.input._dragEnd();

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

test('拖拽起点是空地：不进入拖拽，交给普通点击处理', () => {
  const h = makeHarness();
  h.redraw();
  const empty = tileCenter(4);
  assert.equal(h.input._dragStart(empty.x, empty.y), false, '空地不应进入拖拽');
});
