/**
 * v0.35 关闭「订单板 + 玩家住房」抓取重摆回归测试
 *
 * 文件名沿用 v0.32 的临时开放专项，内容已改为关闭后的回归口径：
 *  1. 两项移出白名单，固定锚点保持 v0.33 玩家当前布局
 *  2. getMovables / moveByKey 不再暴露这两项，粮仓等仍可重摆
 *  3. 旧存档残留的 propPositions 覆盖被忽略（惰性数据），存档往返后仍回到配置位置
 *  4. 渲染层：静态主屋重新入队，不注册两项热区，订单入口固定在配置位置
 *  5. 真机手势链路：长按两项不再进入进度环/重摆预览，也不写入位置覆盖
 *  6. 主屋禁放圈固定，不随其他可重摆建筑移动
 *
 * 运行：node --test tests/*.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';
import { getSceneArtObjects, resetSceneShow } from '../src/utils/sceneArt.js';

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

function makeHarness() {
  resetSceneShow();
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null, _longPress: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }
  const redraw = () => renderer.render(state, ui);
  redraw();
  const fire = (type, x, y) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
    }
  };
  const at = (wx, wy) => renderer.worldToDesign(wx, wy);
  return { state, renderer, ui, input, redraw, fire, at };
}

test('v0.35 白名单已关闭订单板与住房，固定锚点保持玩家当前布局', () => {
  const movable = getPlacementConfig().movableSceneProps;
  assert.ok(!movable.includes('orderBoard'), '订单板已移出白名单');
  assert.ok(!movable.includes('house'), '住房已移出白名单');
  const props = getGameConfig().layout.sceneProps;
  assert.deepEqual([props.house.cx, props.house.cy], [196, 122], '住房仍为 v0.33 标定位置');
  assert.deepEqual([props.orderBoard.cx, props.orderBoard.cy], [-80, 351], '订单板仍为 v0.33 标定位置');
  assert.equal((getPlacementConfig().noBuild || []).find(z => z.owner === 'house')?.x, 196, '主屋禁放圈同步固定');
});

test('统一可移动视图与 moveByKey：两项不再可抓取，粮仓仍可重摆', () => {
  const h = makeHarness();
  const keys = h.state.getMovables().map(m => m.key);
  assert.ok(!keys.includes('s:orderBoard'), 'getMovables 不含订单板');
  assert.ok(!keys.includes('s:house'), 'getMovables 不含住房');
  assert.equal(h.state.moveByKey('s:orderBoard', 420, 620).ok, false, '订单板不可重摆');
  assert.equal(h.state.moveByKey('s:house', 500, 180).ok, false, '住房不可重摆');
  assert.equal(h.state.moveByKey('s:granary', 400, 300).ok, true, '粮仓重摆不受影响');
});

test('旧存档残留的位置覆盖被忽略，固定建筑回到配置初始位置', () => {
  const h = makeHarness();
  const props = getGameConfig().layout.sceneProps;
  h.state.propPositions.orderBoard = { cx: 420, cy: 620 };
  h.state.propPositions.house = { cx: 500, cy: 180 };
  assert.deepEqual(
    [h.state.getPropPosition('orderBoard').cx, h.state.getPropPosition('orderBoard').cy],
    [props.orderBoard.cx, props.orderBoard.cy], '订单板忽略旧档覆盖');
  assert.deepEqual(
    [h.state.getPropPosition('house').cx, h.state.getPropPosition('house').cy],
    [props.house.cx, props.house.cy], '住房忽略旧档覆盖');

  h.state.propPositions.granary = { cx: 400, cy: 300 };
  assert.deepEqual(
    [h.state.getPropPosition('granary').cx, h.state.getPropPosition('granary').cy],
    [400, 300], '白名单建筑仍接受覆盖');

  h.state.save();
  const loaded = new GameState();
  loaded.init();
  assert.deepEqual(
    [loaded.getPropPosition('orderBoard').cx, loaded.getPropPosition('orderBoard').cy],
    [props.orderBoard.cx, props.orderBoard.cy], '存档往返后订单板仍固定');
  assert.deepEqual(
    [loaded.getPropPosition('house').cx, loaded.getPropPosition('house').cy],
    [props.house.cx, props.house.cy], '存档往返后住房仍固定');
});

test('渲染：静态主屋恢复入队，不注册两项热区，订单入口固定在配置位置', () => {
  const h = makeHarness();
  const artHouse = getSceneArtObjects(0).find(o => o.key === 'house');
  assert.ok(artHouse, '美术层保留主屋对象');
  assert.equal(artHouse.depth, getGameConfig().layout.sceneProps.house.cy, '静态锚点跟随配置');
  const queue = h.renderer._buildSceneQueue(createMockCtx(), h.state, h.ui);
  assert.ok(queue.some(o => o.key === 'house'), '静态主屋重新进入场景队列');

  assert.equal(h.ui._movableRects['s:house'], undefined, '住房不注册抓取热区');
  assert.equal(h.ui._movableRects['s:orderBoard'], undefined, '订单板不注册抓取热区');
  const props = getGameConfig().layout.sceneProps;
  assert.deepEqual(
    [h.ui._bottomRects.orders.x, h.ui._bottomRects.orders.y],
    [props.orderBoard.cx - props.orderBoard.w / 2, props.orderBoard.cy - props.orderBoard.h / 2],
    '订单入口固定回配置位置');
  assert.equal(h.input._movableAt(props.house.cx, props.house.cy), null, '主屋中心不可命中');
  assert.equal(h.input._movableAt(props.orderBoard.cx, props.orderBoard.cy), null, '订单板中心不可命中');
});

test('真机手势：长按住房/订单板不再进入进度环或重摆预览', () => {
  const h = makeHarness();
  const realSetTimeout = globalThis.setTimeout;
  // 2 秒定时器立即触发；若对象不可抓取则根本不会注册该定时器
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 2000) { fn(...args); return 0; }
    return realSetTimeout(fn, ms, ...args);
  };
  try {
    for (const key of ['house', 'orderBoard']) {
      const prop = getGameConfig().layout.sceneProps[key];
      const p0 = h.at(prop.cx, prop.cy);
      h.fire('touchstart', p0.x, p0.y);
      assert.equal(h.ui._longPress, null, `${key} 不进入长按计时`);
      assert.equal(h.ui._reposition, null, `${key} 不进入重摆预览`);

      const p1 = h.at(prop.cx + 60, prop.cy + 40);
      h.fire('touchmove', p1.x, p1.y);
      assert.equal(h.ui._reposition, null, `${key} 拖动不被拿起`);
      h.fire('touchend', p1.x, p1.y);
      assert.equal(h.state.propPositions[key], undefined, `${key} 不写入位置覆盖`);
    }
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test('主屋禁放圈固定，不随其他可重摆建筑移动', () => {
  const h = makeHarness();
  const props = getGameConfig().layout.sceneProps;
  assert.equal(h.state.canPlaceAt(props.house.cx, props.house.cy), false, '主屋原位仍禁建');
  assert.equal(h.state.moveByKey('s:granary', 400, 300).ok, true);
  assert.equal(h.state.canPlaceAt(props.house.cx, props.house.cy), false, '粮仓移动不影响主屋禁放圈');
});
