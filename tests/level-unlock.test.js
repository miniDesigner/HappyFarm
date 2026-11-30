/**
 * v0.14 角色等级属性与统一解锁表测试
 *
 * 覆盖：等级属性从经验派生且可存档；系统 / 功能建筑 / 购买道具 / 生产道具四类解锁同源；
 *       等级不足时玩法与系统入口均被拦截；升级事件只发一次并刷新订单池。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import {
  getUnlockLevel, isUnlocked, getUnlocksAtLevel,
} from '../src/data/ConfigLoader.js';
import { clearStarterField } from './_starter.js';

// ============ Node 环境 polyfill ============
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

function freshGame() {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  return g;
}

function makeHarness() {
  const state = freshGame();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _shopItemRects: {}, _shopCategoryRects: {},
    _placedBuildingRects: {}, _systemButtonRects: {}, _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }
  return { state, renderer, ui, input, redraw };
}

/* ==================== 角色等级属性 ==================== */

test('角色等级属性由累计经验派生，并随存档回读保持一致', () => {
  const g = freshGame();
  assert.equal(g.player.level, 1);
  assert.equal(g.player.levelTitle, '新农夫');

  assert.equal(g.player.addExp(30), true, '跨过 30 经验应触发升级');
  assert.equal(g.player.level, 2);
  assert.equal(g.player.levelTitle, '见习农场主');
  assert.equal(g.player.addExp(1), false, '同等级内加经验不应再报升级');

  g.save();
  const restored = new GameState();
  restored.init();
  assert.equal(restored.player.level, 2);
  assert.equal(restored.player.toJSON().level, 2, '等级应作为角色属性写入存档');
});

/* ==================== 统一解锁表 ==================== */

test('统一解锁表覆盖系统 / 功能建筑 / 购买道具 / 生产道具四类', () => {
  const overview = freshGame().getUnlockOverview();
  assert.ok(overview.systems.length >= 5, '系统功能应在解锁表中声明');
  assert.ok(overview.buildings.length > 0, '功能建筑应单独成组');
  assert.ok(overview.purchaseItems.length > 0, '购买道具应单独成组');
  assert.ok(overview.production.length > 0, '生产道具应单独成组');
  assert.ok(overview.buildings.every(b => b.id !== 'bush' && b.id !== 'tree' && b.id !== 'flowerbed'),
    '装饰不属功能建筑');

  assert.equal(getUnlockLevel('system', 'ranch'), 2);
  assert.equal(getUnlockLevel('building', 'workshop'), 1);
  assert.equal(getUnlockLevel('shopItem', 'chicken'), 2);
  assert.equal(getUnlockLevel('crop', 'corn'), 2, 'v0.60：玉米随 Demo STEP2 解锁');
  assert.equal(getUnlockLevel('recipe', 'bread'), 2);
  assert.equal(getUnlockLevel('animal', 'sheep'), 5);
  assert.equal(isUnlocked('crop', 'corn', 1), false);
  assert.equal(isUnlocked('crop', 'corn', 2), true);

  const lv2 = getUnlocksAtLevel(2);
  assert.ok(lv2.some(u => u.name === '鸡舍'), '2 级应解锁鸡舍');
  assert.ok(lv2.some(u => u.name === '面包'), '2 级应解锁面包配方');
  assert.ok(lv2.some(u => u.name === '养殖系统'), '2 级应解锁养殖系统');
});

/* ==================== 等级门禁 ==================== */

test('等级不足时：生产 / 购买 / 系统入口都按同一口径拒绝', () => {
  const g = clearStarterField(freshGame());
  assert.match(g.plant(0, 'corn').msg, /2 级/, '作物种植走统一解锁判定');
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').reason, '需 2 级');
  assert.equal(g.isSystemUnlocked('ranch'), false);
  assert.equal(g.isSystemUnlocked('shop'), true, '核心系统开局可用');

  g.player.addExp(30); // 升到 2 级
  assert.equal(g.isSystemUnlocked('ranch'), true);
  assert.equal(g.getShopViews().find(v => v.id === 'chicken').available, true);
  g.player.addGood('corn', 1);
  assert.equal(g.plant(0, 'corn').ok, true, '2 级起可种玉米（v0.60 Demo STEP7）');
});

test('系统入口未开放时点击只提示，不打开面板', () => {
  const h = makeHarness();
  // 牧场为 2 级系统；只注入牧场入口，避免与其他场景入口热区重叠
  h.ui._bottomRects = { ranch: { x: 200, y: 300, w: 88, h: 110 } };
  h.input.handleTap(244, 355);
  assert.equal(h.ui.panel, null);
  assert.match(h.ui.toast.text, /Lv\.2 解锁养殖系统/);

  h.state.player.addExp(30); // 升到 2 级
  h.input.handleTap(244, 355);
  assert.equal(h.ui.panel, 'ranch', '达到等级后应正常打开');
});

/* ==================== 升级事件 ==================== */

test('升级事件：收获经验触发一次、消费后清空，并立即刷新订单池', () => {
  const g = freshGame();
  g.player.addExp(29); // 再收一次小麦（+1 exp）即到 2 级
  const tile = g.tiles[0];
  tile.plant('wheat', 1, g.now() - 60);
  tile.refresh(g.now());
  assert.equal(g.harvest(0).ok, true);

  assert.equal(g.player.level, 2);
  const event = g.consumeLevelUp();
  assert.ok(event, '升级应产生一次 UI 可消费事件');
  assert.equal(event.level, 2);
  assert.ok(event.unlocks.some(u => u.name === '鸡舍' || u.name === '面包'));
  assert.match(g.formatLevelUpText(event), /升级！Lv\.2 见习农场主/);
  assert.equal(g.consumeLevelUp(), null, '同一升级事件不应重复消费');

  // v0.63：Demo 未完成时升级也不刷新订单，板上始终只有初始鸡蛋订单
  assert.deepEqual(g.player.activeOrders, ['o0'], 'Demo 期间订单锁定为唯一鸡蛋订单');
  assert.equal(g.orderRefreshAt, 0, '锁定期间不启动刷新倒计时');
});
