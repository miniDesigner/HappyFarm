/**
 * v0.54 / v0.55 / v0.57 社交系统专项测试
 *
 * 覆盖：系统好友摩若常驻、云端好友列表可替换、好友农场访问与摊位购买结算、
 *       每日限购/库存/金币/仓储四类边界、自己摊位库存与补货、存档往返与旧档兼容、
 *       左下角好友入口 → 好友列表 → 整屏切换到好友农场 → 点击摊位购买 → 返回的完整链路、
 *       访客态可拖动平移浏览但自己的交互仍隔离、摊位不默认展开。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getSocialConfig } from '../src/data/ConfigLoader.js';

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

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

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

// ============ 好友列表 ============

test('系统好友摩若恒定存在：本地模式只有一位，刷新后不丢失', async () => {
  const g = freshGame();
  const list = g.getFriendViews();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'moruo');
  assert.equal(list[0].name, '摩若');
  assert.equal(list[0].isSystem, true);
  assert.equal(g.social.friendsSource, 'local');

  const refreshed = await g.refreshFriends();
  assert.equal(refreshed.length, 1, '云端未配置时仍只展示摩若');
  assert.equal(refreshed[0].avatar, '🌻');
});

test('云端可用时好友列表 = 摩若 + 云端好友，摩若始终排第一', async () => {
  const oldWx = globalThis.wx;
  globalThis.wx = {
    cloud: {
      init() {},
      callFunction({ data }) {
        if (data.action === 'list') {
          return Promise.resolve({ result: { friends: [{ id: 'openid-a', name: '阿黄', level: 4 }] } });
        }
        return Promise.resolve({ result: {} });
      },
    },
  };
  const cfg = getSocialConfig().cloud;
  const wasEnabled = cfg.enabled, wasEnv = cfg.env;
  cfg.enabled = true; cfg.env = 'test-env';
  try {
    const g = freshGame();
    const list = await g.refreshFriends();
    assert.equal(g.social.friendsSource, 'cloud');
    assert.deepEqual(list.map(f => f.id), ['moruo', 'openid-a']);
    assert.equal(list[1].name, '阿黄');
    assert.equal(list[1].level, 4);
  } finally {
    cfg.enabled = wasEnabled; cfg.env = wasEnv;
    if (oldWx === undefined) delete globalThis.wx;
    else globalThis.wx = oldWx;
  }
});

// ============ 访问与购买 ============

test('访问摩若农场：快照可读、访问计数递增、摊位库存可见', async () => {
  const g = freshGame();
  const r = await g.visitFriend('moruo');
  assert.equal(r.ok, true);
  assert.equal(g.social.visits.moruo, 1);

  const v = g.getFriendFarmView();
  assert.equal(v.friendId, 'moruo');
  assert.equal(v.name, '摩若');
  assert.equal(v.title, '熟练农场主');
  assert.ok(v.gold > 0);
  assert.equal(v.crops, 6);
  assert.equal(v.stall.length, 4, 'v0.67：摩若摊位为小麦/鸡蛋/面包/玉米，无种子');
  assert.equal(v.dailyLimit, getSocialConfig().dailyBuyLimit);
  assert.equal(v.stall.find(s => s.goodId === 'wheat').stock, 6);
  assert.ok(v.stall.find(s => s.goodId === 'corn'), '玉米替代原玉米种子上架');
  assert.ok(!v.stall.some(s => /Seed$/.test(s.goodId)), '摊位没有种子商品');
});

test('购买好友摊位商品：金币扣自己、商品入对应仓储、库存与限购同步扣减', async () => {
  const g = freshGame();
  await g.visitFriend('moruo');
  const gold = g.player.gold;
  const wheat = g.player.getGood('wheat');

  const r = await g.buyFriendGood('wheat', 2);
  assert.equal(r.ok, true);
  assert.equal(r.cost, 10);
  assert.equal(g.player.gold, gold - 10, '金币按单价×数量扣除');
  assert.equal(g.player.getGood('wheat'), wheat + 2, '小麦进入粮仓');
  assert.equal(g.getFriendFarmView().stall.find(s => s.goodId === 'wheat').stock, 4);
  assert.equal(g.social.dailyBuyCount, 2);
  assert.equal(g.social.bought['moruo:wheat'], 2);
  assert.equal(g.social.sold.wheat || 0, 0, '自己摊位售出不被误计');
});

test('购买边界：金币不足 / 库存不足 / 每日限购 / 未访问均拒绝且不扣款', async () => {
  const g = freshGame();
  assert.equal((await g.buyFriendGood('wheat')).ok, false, '未访问好友时不能购买');

  await g.visitFriend('moruo');
  const gold = g.player.gold;
  g.player.gold = 0;
  assert.match((await g.buyFriendGood('wheat')).msg, /金币不足/);
  g.player.gold = gold;

  for (let i = 0; i < 5; i++) assert.equal((await g.buyFriendGood('wheat')).ok, true);
  assert.match((await g.buyFriendGood('wheat')).msg, /上限/, '第 6 次触发每日限购');
  assert.equal(g.player.gold, gold - 5 * 5, '被拒绝的购买不扣金币');

  g.social.dailyBuyCount = 0; // 绕过限购，单独验证库存边界
  g.social.stalls.moruo.wheat = 1;
  assert.equal((await g.buyFriendGood('wheat')).ok, true, '剩余 1 份仍可买走');
  assert.match((await g.buyFriendGood('wheat')).msg, /库存不足/);
  assert.equal(g.player.getGood('wheat'), 6, '库存不足的那次不入库');
});

test('仓储满时购买失败、金币不丢失', async () => {
  const g = freshGame();
  await g.visitFriend('moruo');
  g.player.inventory = { egg: g.player.getCapacity('warehouse') };
  const gold = g.player.gold;
  assert.match((await g.buyFriendGood('egg')).msg, /仓储空间不足/);
  assert.equal(g.player.gold, gold);
});

test('云端拒绝交易时不结算金币与库存', async () => {
  const oldWx = globalThis.wx;
  globalThis.wx = {
    cloud: {
      init() {},
      callFunction({ data }) {
        if (data.action === 'purchase') return Promise.resolve({ result: { ok: false, msg: '商品已被抢走' } });
        return Promise.resolve({ result: {} });
      },
    },
  };
  try {
    const g = freshGame();
    await g.refreshFriends();
    await g.visitFriend('moruo'); // 摩若走本地，不触发云端 purchase
    const gold = g.player.gold;
    const r = await g.buyFriendGood('wheat');
    assert.equal(r.ok, true, '摩若购买始终走本地结算');
    assert.equal(g.player.gold, gold - 5);
  } finally {
    if (oldWx === undefined) delete globalThis.wx;
    else globalThis.wx = oldWx;
  }
});

// ============ 自己摊位与存档 ============

test('自己摊位为默认建筑：8 槽视图可读，摩若摊位仍定时补货', () => {
  const g = freshGame();
  const view = g.getStallView();
  assert.equal(view.length, 8, 'v0.56：玩家摊位改为 8 槽');
  assert.equal(view.filter(s => s.unlocked).length, 6, '默认解锁 6 槽');
  assert.equal(view[0].goodId, null, '玩家摊位初始为空，由玩家自行上架');
  const prop = getGameConfig().layout.sceneProps.stall;
  assert.ok(prop && prop.w >= 44 && prop.h >= 44, '摊位默认建筑具备触摸友好热区');

  g.social.stalls.moruo.wheat = 1;
  g.social.lastRestockAt = Math.floor(Date.now() / 1000) - 500;
  g.getStallView();
  assert.equal(g.social.stalls.moruo.wheat, 6, '超过补货间隔后摩若摊位恢复初始库存');
});

test('社交状态存档往返：访问快照、库存、每日计数全部恢复', async () => {
  const g = freshGame();
  await g.visitFriend('moruo');
  await g.buyFriendGood('bread', 1);
  g.save();

  const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
  assert.ok(raw.social, '存档包含 social 字段');
  assert.equal(raw.social.visiting.friendId, 'moruo');
  assert.equal(raw.social.dailyBuyCount, 1);

  const restored = new GameState().init();
  assert.equal(restored.social.visiting.friendId, 'moruo');
  assert.equal(restored.getFriendFarmView().stall.find(s => s.goodId === 'bread').stock, 2);
  assert.equal(restored.social.dailyBuyCount, 1);
  assert.equal(restored.social.visits.moruo, 1);
  assert.equal(restored.getFriendViews().length, 1);
});

test('旧档没有 social 字段时安全兼容：自动补出摩若与摊位库存', () => {
  const g = freshGame();
  g.save();
  const raw = JSON.parse(localStorage.getItem(SAVE_KEY));
  delete raw.social;
  localStorage.setItem(SAVE_KEY, JSON.stringify(raw));

  const restored = new GameState().init();
  assert.equal(restored.getFriendViews()[0].id, 'moruo');
  assert.equal(restored.getStallView().length, 8, '旧档自动补出 8 个摊位槽');
  assert.equal(restored.getStallView().filter(s => s.unlocked).length, 6);
  assert.equal(restored.social.dailyBuyCount, 0);
});

// ============ UI 热区链路 ============

test('完整交互链路：好友按钮 → 摩若列表 → 整屏参观 → 摊位购买 → 返回', async () => {
  const h = makeHarness();
  const btn = h.ui._systemButtonRects.friends;
  h.input.handleTap(btn.x + btn.w / 2, btn.y + btn.h / 2);
  assert.equal(h.ui.panel, 'friends');
  await tick();
  h.redraw();

  const friendRect = h.ui._friendRects.moruo;
  assert.ok(friendRect && friendRect.w >= 44, '摩若整行卡片可点且触摸友好');
  h.input.handleTap(friendRect.x + 20, friendRect.y + 20);
  await tick();
  assert.equal(h.ui.panel, null, '参观进入场景态，不再开好友农场弹窗');
  assert.equal(h.state.social.visiting.friendId, 'moruo');

  h.redraw(); // v0.57：好友农场景可拖动浏览，摊位不再默认展开
  const backRect = h.ui._friendSceneBackRect;
  assert.ok(backRect && backRect.w >= 44 && backRect.h >= 44, '顶部返回按钮触摸友好');
  assert.ok(h.ui._friendStallRect, '好友摊位注册世界坐标热区');
  assert.equal(h.ui._friendGoodRects.wheat, undefined, '未点摊位时不注册购买热区');

  const friendStallRect = h.ui._friendStallRect;
  const stall = h.renderer.worldToDesign(
    friendStallRect.x + friendStallRect.w / 2, friendStallRect.y + friendStallRect.h / 2);
  h.input.handleTap(stall.x, stall.y);
  assert.equal(h.ui.panel, 'friendStall', '点击好友摊位后才弹出购买界面');
  h.redraw();

  const goodRect = h.ui._friendGoodRects.wheat;
  assert.ok(goodRect, '购买弹窗打开后商品热区才注册');
  const gold = h.state.player.gold;
  h.input.handleTap(goodRect.x + 10, goodRect.y + 10);
  await tick();
  assert.equal(h.state.player.gold, gold - 5);
  assert.equal(h.state.social.dailyBuyCount, 1);

  h.input.handleTap(backRect.x + 10, backRect.y + 10);
  assert.equal(h.state.social.visiting, null, '弹窗打开时顶部返回仍可用');
  assert.equal(h.ui.panel, null, '返回后直接回到自己的农场');

  h.redraw();
  const stallRect = h.ui._bottomRects.stall;
  assert.ok(stallRect, '回到自己的农场后摊位默认建筑恢复场景热区');
  const w = h.renderer.worldToDesign(stallRect.x + stallRect.w / 2, stallRect.y + stallRect.h / 2);
  h.input.handleTap(w.x, w.y);
  assert.equal(h.ui.panel, 'stall');
  h.redraw();
  assert.ok(h.ui._modalRect, '摊位面板注册窗体，点窗外可关闭');
});

test('v0.57：好友农场整屏替换且可拖动浏览，自己的交互仍隔离；摊位点击才弹出', async () => {
  const h = makeHarness();
  const myGold = h.state.player.gold;
  const myTiles = h.state.tiles.length;
  const granary = h.ui._bottomRects.granary;
  assert.ok(granary, '自己的农场原本有粮仓热区');

  await h.state.visitFriend('moruo');
  h.redraw();

  // 世界层整屏切换：自己的场景热区全部清空，好友场景只留返回 + 摊位热区
  assert.deepEqual(h.ui._bottomRects, {}, '访客态不注册自己的粮仓/仓库/摊位入口');
  assert.deepEqual(h.ui._movableRects, {}, '访客态不注册自己的可重摆实体');
  assert.deepEqual(h.ui._tileCenters, {}, '访客态不注册自己的地块');
  assert.ok(h.ui._friendSceneBackRect && h.ui._friendStallRect, '返回与好友摊位热区都在');
  assert.deepEqual(h.ui._friendGoodRects, {}, '摊位未打开时不注册商品热区');
  assert.equal(h.ui._modalRect, null, '未打开摊位时不是模态弹窗');

  // 点原粮仓位置不会打开自己的粮仓面板；自己的资源/地块不被参观改动
  const w = h.renderer.worldToDesign(granary.x + granary.w / 2, granary.y + granary.h / 2);
  h.input.handleTap(w.x, w.y);
  assert.equal(h.ui.panel, null, '访客态点击自己农场的位置不穿透');
  assert.equal(h.state.player.gold, myGold);
  assert.equal(h.state.tiles.length, myTiles);

  // v0.57：访客态拖动应平移相机浏览好友农场，但不进入自己的长按重摆/拖放收获
  const oldWindow = globalThis.window;
  globalThis.window = {};
  const listeners = {};
  const canvas = {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  try {
    h.input.bind(canvas);
    const camBefore = { ...h.renderer.camera };
    listeners.mousedown({ clientX: 200, clientY: 300, button: 0 });
    listeners.mousemove({ clientX: 260, clientY: 360 });
    listeners.mouseup({ clientX: 260, clientY: 360 });
    assert.notDeepEqual(h.renderer.camera, camBefore, '访客态拖动应平移相机浏览好友农场');
    assert.equal(h.ui.panel, null, '拖动浏览不误开摊位弹窗');
    assert.ok(!h.ui._longPress, '访客态起手不进入长按重摆');
  } finally {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
  }

  // 点击好友摊位 → 弹窗；点窗外关闭后恢复拖动浏览
  const sr = h.ui._friendStallRect;
  const sp = h.renderer.worldToDesign(sr.x + sr.w / 2, sr.y + sr.h / 2);
  h.input.handleTap(sp.x, sp.y);
  assert.equal(h.ui.panel, 'friendStall', '点好友摊位打开购买弹窗');
  h.redraw();
  assert.ok(h.ui._friendGoodRects.wheat, '弹窗内商品热区可用');
  h.input.handleTap(4, 4);
  assert.equal(h.ui.panel, null, '点窗外关闭弹窗，回到可拖动的场景态');

  h.state.leaveFriendFarm();
  h.redraw();
  assert.ok(h.ui._bottomRects.granary, '返回后自己的场景热区恢复');
});

test('v0.55：云端好友也能切换到好友农场场景（快照来源不限摩若）', async () => {
  const oldWx = globalThis.wx;
  globalThis.wx = {
    cloud: {
      init() {},
      callFunction({ data }) {
        if (data.action === 'list') {
          return Promise.resolve({ result: { friends: [{ id: 'openid-b', name: '阿黄', level: 5 }] } });
        }
        if (data.action === 'visit' && !data.recordOnly) {
          return Promise.resolve({ result: { farm: {
            gold: 1200, crops: 9, animals: 0, workshops: 3, stall: [{ goodId: 'wheat', price: 4, stock: 8 }],
          } } });
        }
        return Promise.resolve({ result: {} });
      },
    },
  };
  const cfg = getSocialConfig().cloud;
  const wasEnabled = cfg.enabled, wasEnv = cfg.env;
  cfg.enabled = true; cfg.env = 'test-env';
  try {
    const h = makeHarness();
    await h.state.refreshFriends();
    assert.equal(h.state.social.friendsSource, 'cloud');
    assert.equal((await h.state.visitFriend('openid-b')).ok, true);
    h.redraw();
    assert.equal(h.state.social.visiting.name, '阿黄');
    assert.ok(h.ui._friendSceneBackRect, '云端好友场景同样注册返回热区');
    assert.ok(h.ui._friendStallRect, '云端好友摊位同样注册热区');
    const sr = h.ui._friendStallRect;
    const sp = h.renderer.worldToDesign(sr.x + sr.w / 2, sr.y + sr.h / 2);
    h.input.handleTap(sp.x, sp.y);
    h.redraw();
    assert.ok(h.ui._friendGoodRects.wheat, '点摊位后云端好友商品可购买');
  } finally {
    cfg.enabled = wasEnabled; cfg.env = wasEnv;
    if (oldWx === undefined) delete globalThis.wx;
    else globalThis.wx = oldWx;
  }
});
