/**
 * v0.77 摊位固定位置回归测试（v0.76 曾开放摆放，本版已关闭）
 *
 * 覆盖：摊位退出可移动白名单、默认位置改为实机存档坐标、getMovables 不含摊位、
 *       moveByKey 不能重摆、旧档 propPositions.stall 变惰性数据、
 *       点击热区保留且跟随新默认位置、长按不再拿到摊位、好友场景摊位坐标独立。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';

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

// 微信开发者工具实机存档原值（savedAt 2026-11-26 20:19:30），配置取两位小数
const REAL_STALL = { cx: 189.54759907518698, cy: 492.75387181991186 };
const DEFAULT_STALL = { cx: 189.55, cy: 492.75 };

test('v0.77：摊位已退出可移动建筑白名单', () => {
  const cfg = getPlacementConfig();
  assert.ok(!(cfg.movableSceneProps || []).includes('stall'), '白名单不含 stall');
  assert.ok((cfg.movableSceneProps || []).includes('granary'), '不影响原有粮仓/仓库');
  assert.ok((cfg.movableSceneProps || []).includes('barn'));
  assert.ok(!(cfg.movableSceneProps || []).includes('workshop'), '遗留固定工坊入口已一并清理');
});

test('v0.77：摊位默认位置已改为实机存档坐标', () => {
  const cfgPos = getGameConfig().layout.sceneProps.stall;
  assert.equal(cfgPos.cx, DEFAULT_STALL.cx, '默认 cx 取实机存档坐标两位小数');
  assert.equal(cfgPos.cy, DEFAULT_STALL.cy, '默认 cy 取实机存档坐标两位小数');
  assert.ok(Math.abs(cfgPos.cx - REAL_STALL.cx) < 0.01 && Math.abs(cfgPos.cy - REAL_STALL.cy) < 0.01,
    '取整值仍贴合实机存档原值');
  const g = freshGame();
  const pos = g.getPropPosition('stall');
  assert.equal(pos.cx, cfgPos.cx, '未重摆时读配置值');
  assert.equal(pos.cy, cfgPos.cy);
  assert.deepEqual(g.propPositions, {}, '初始无位置覆盖');
});

test('v0.77：getMovables 不再包含摊位', () => {
  const g = freshGame();
  assert.equal(g.getMovables().find(m => m.key === 's:stall'), undefined, '摊位不可抓取');
});

test('v0.77：moveByKey 无法重摆摊位', () => {
  const g = freshGame();
  const before = g.getPropPosition('stall');
  const r = g.moveByKey('s:stall', 400, 300);
  assert.equal(r.ok, false, '关闭后拒绝重摆');
  assert.equal(r.msg, '对象不存在');
  assert.equal(g.propPositions.stall, undefined, '不写入覆盖');
  assert.equal(g.getPropPosition('stall').cx, before.cx);
  assert.equal(g.getPropPosition('stall').cy, before.cy);
});

test('v0.77：旧档残留 propPositions.stall 变为惰性数据', () => {
  const g = freshGame();
  g.propPositions.stall = { cx: 400, cy: 300 };
  assert.equal(g.getPropPosition('stall').cx, DEFAULT_STALL.cx, '覆盖被忽略，回配置默认值');
  g.save();
  const loaded = new GameState();
  loaded.init();
  assert.equal(loaded.getPropPosition('stall').cx, DEFAULT_STALL.cx, '读档后仍用新默认位置');
  assert.equal(loaded.getPropPosition('stall').cy, DEFAULT_STALL.cy);
});

test('v0.77：渲染保留点击热区，不注册长按可移动热区', () => {
  const h = makeHarness();
  assert.ok(h.ui._bottomRects.stall, '点击摊位开面板的热区仍在');
  assert.equal(h.ui._movableRects['s:stall'], undefined, '长按重摆热区已撤销');
  const rect = h.ui._bottomRects.stall;
  assert.equal(rect.x, DEFAULT_STALL.cx - rect.w / 2, '热区跟随新默认位置');
  assert.equal(rect.y, DEFAULT_STALL.cy - rect.h / 2);
});

test('v0.77：摊位中心不再命中任何可移动实体', () => {
  const h = makeHarness();
  const rect = h.ui._bottomRects.stall;
  const key = h.input._movableAt(rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.notEqual(key, 's:stall', '长按拿不到摊位');
});

test('v0.77：短按摊位仍能进入摊位面板', () => {
  const h = makeHarness();
  const rect = h.ui._bottomRects.stall;
  const p = h.renderer.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.input.handleTap(p.x, p.y);
  assert.equal(h.ui.panel, 'stall', '点击热区仍有响应');
});

test('v0.77：好友场景摊位坐标为独立硬编码，不受玩家默认值影响', () => {
  const h = makeHarness();
  const savedVisiting = h.state.social.visiting;
  h.state.social.visiting = { friendId: 'moruo' };
  h.redraw();
  assert.ok(h.ui._friendStallRect, '好友摊位热区存在');
  assert.equal(h.ui._friendStallRect.x + h.ui._friendStallRect.w / 2, -102, '好友摊位 cx 独立于玩家场景');
  h.state.social.visiting = savedVisiting;
});
