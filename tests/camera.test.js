/**
 * 场景相机 / 关卡环境 / 拖拽平移测试
 *
 * 运行：node --test tests/*.test.js
 * 覆盖：
 *   - 玩家角色已移除、扩展环境绘制部件存在
 *   - 相机边界夹紧、屏幕↔世界坐标换算
 *   - 相机移动不改变世界层热区坐标，UI 层热区仍是屏幕坐标
 *   - 拖动场景平移相机且抬手不误派发点击
 *   - 平移后点击建筑/地块仍能正确命中
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';
import * as scene from '../src/utils/scene.js';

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

const W = 400, H = 720;

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  // v0.77：固定工坊入口已移除，用商店落地实物覆盖「建成后」五入口场景
  state.placedBuildings.push({ uid: 9001, shopId: 'workshop', cx: 300, cy: 580 });
  state.demo.flags.builtWorkshop = true;
  // v0.26 开局只有 4 块；这里补齐到 9 块以覆盖扩展区地块的世界坐标热区
  state._appendTiles(9 - state.tiles.length);
  const renderer = new RenderSystem(createMockCtx(), W, H);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {},
    _recipeRects: {}, _modalClose: null, _welcomeBtn: null, _orderPreviewRect: null,
    _toastRect: null, _tileCenters: {}, fx: [], time: 0, _pressed: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw();
  return { state, renderer, ui, input, redraw };
}

/** 绑定一个最小 canvas，返回事件派发器（renderer 为 400×720，坐标 1:1） */
function bindMockCanvas(h) {
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try {
    h.input.bind(canvas);
  } finally {
    if (!hadWindow) delete globalThis.window;
  }
  const fire = (type, x, y, extra = {}) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, ...extra });
    }
  };
  const fireTouch = (type, x, y) => fire(type, x, y, { changedTouches: [{ clientX: x, clientY: y }] });
  return { fire, fireTouch, listeners };
}

// ============ 角色移除 / 环境部件 ============
test('农场角色已移除，扩展关卡环境绘制部件齐备', () => {
  assert.equal(scene.drawFarmer, undefined, '不应再导出玩家角色绘制函数');
  assert.equal(scene.drawScarecrow, undefined, '不应再绘制人形稻草人，避免与角色混淆');
  assert.equal(typeof RenderSystem.prototype._drawPlayer, 'undefined', '渲染层不应再绘制玩家角色');
  for (const fn of ['drawOrchardTree', 'drawWindmill', 'drawHayBale', 'drawCropRow',
    'drawBeehive', 'drawStream']) {
    assert.equal(typeof scene[fn], 'function', `应提供环境绘制部件 ${fn}`);
  }
});

test('世界尺寸大于视口，建筑入口热区互不重叠', () => {
  const { world } = getGameConfig();
  assert.ok(world.width > W && world.height > H, '世界应大于 400×720 视口才可拖动查看');
  const h = makeHarness();
  const rects = Object.values(h.ui._bottomRects);
  assert.equal(rects.length, 5, 'Demo 建成加工坊后场景应有粮仓/仓库/工坊/订单/摊位五个入口（商店在左下角 UI）');
  assert.ok(h.ui._systemButtonRects.shop, '商店按钮热区不随相机移动，应始终存在');
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.ok(!overlap, `建筑热区 ${i}/${j} 不应重叠`);
    }
  }
});

// ============ 相机基础 ============
test('相机边界夹紧到世界范围，初始视角为定稿主屋区', () => {
  const h = makeHarness();
  const w = getGameConfig().world;
  assert.deepEqual(h.renderer.camera, { x: 0, y: 0 }, '初始相机对应定稿标注视口左上角');
  assert.deepEqual(h.renderer.setCamera(-9999, -9999), { x: w.minX, y: w.minY },
    '不允许拖出定稿世界左上角（可到负坐标查看果园/牧场）');
  assert.deepEqual(h.renderer.setCamera(9999, 9999), {
    x: w.minX + w.width - W,
    y: w.minY + w.height - H,
  }, '不允许拖出右下角');
});

test('屏幕坐标与世界坐标换算包含相机偏移', () => {
  const h = makeHarness();
  h.renderer.setCamera(120, 80);
  assert.deepEqual(h.renderer.screenToWorld(100, 200), { x: 220, y: 280 });
  assert.deepEqual(h.renderer.screenToDesign(100, 200), { x: 100, y: 200 },
    'screenToDesign 不含相机，仅做视口映射');
});

test('相机移动不改变世界层热区，Toast 等 UI 热区保持屏幕坐标', () => {
  const h = makeHarness();
  const beforeRect = { ...h.ui._bottomRects.orders };
  const beforeTile = { ...h.ui._tileCenters[4] };
  h.ui.toast = { text: '测试', remaining: 1 };
  h.redraw();
  const toastBefore = { ...h.ui._toastRect };

  h.renderer.setCamera(160, 100);
  h.redraw();
  assert.deepEqual(h.ui._bottomRects.orders, beforeRect, '建筑热区始终是世界坐标');
  assert.deepEqual(h.ui._tileCenters[4], beforeTile, '地块中心始终是世界坐标');
  assert.deepEqual(h.ui._toastRect, toastBefore, 'Toast 固定在视口，不随相机移动');
});

// ============ 拖拽平移 ============
test('左键拖动场景会平移相机，抬手不误派发点击', () => {
  const h = makeHarness();
  const { fire } = bindMockCanvas(h);
  let dispatched = 0;
  h.input._dispatch = () => { dispatched++; };

  // (300,420) 位于主农场与建筑区之间的空地，不属于成熟地块
  fire('mousedown', 300, 420);
  fire('mousemove', 250, 400); // 手指向左上拖 → 相机向右下移动
  fire('mouseup', 250, 400);

  assert.deepEqual(h.renderer.camera, { x: 50, y: 20 }, '相机应随拖动位移反向移动');
  assert.equal(dispatched, 0, '拖动抬手不得派发点击');
  assert.equal(h.ui.panel, null, '拖动不应误开面板');
});

test('轻点（位移小于阈值）仍按点击处理，相机不动', () => {
  const h = makeHarness();
  const { fire } = bindMockCanvas(h);
  let dispatched = 0;
  h.input._dispatch = () => { dispatched++; };

  fire('mousedown', 300, 420);
  fire('mousemove', 303, 422);
  fire('mouseup', 303, 422);

  assert.deepEqual(h.renderer.camera, { x: 0, y: 0 }, '微小位移不触发平移');
  assert.equal(dispatched, 1, '轻点应派发一次点击');
});

test('单指触摸拖动同样可平移场景', () => {
  const h = makeHarness();
  const { fireTouch } = bindMockCanvas(h);
  fireTouch('touchstart', 120, 460);
  fireTouch('touchmove', 90, 430);
  fireTouch('touchend', 90, 430);
  assert.deepEqual(h.renderer.camera, { x: 30, y: 30 });
});

// ============ 平移后的命中 ============
test('相机平移后，点击建筑仍能命中对应面板（世界热区→屏幕坐标换算）', () => {
  const h = makeHarness();
  // v0.33 默认布局把订单板移到左上区，相机需向左上平移才能让它留在视口内
  h.renderer.setCamera(-100, -60);
  h.redraw();
  const r = h.ui._bottomRects.orders;
  const sx = r.x + r.w / 2 - h.renderer.camera.x;
  const sy = r.y + r.h / 2 - h.renderer.camera.y;
  assert.ok(sx >= 0 && sx <= W && sy >= 0 && sy <= H, '换算后的点击点应落在视口内');
  h.input.handleTap(sx, sy);
  assert.equal(h.ui.panel, 'orders', '平移后订单板仍应可点');
});

test('相机平移到扩展区后，主农场地块点击命中依然正确', () => {
  const h = makeHarness();
  h.renderer.setCamera(240, 280); // 最大平移，主农场部分移出视口
  h.redraw();
  const center = h.ui._tileCenters[4];
  const sx = center.x - 240, sy = center.y - 280;
  if (sx >= 0 && sx <= W && sy >= 0 && sy <= H) {
    h.input.handleTap(sx, sy);
    assert.equal(h.ui.panel, 'plant', '视口内的地块仍应可点击播种');
  } else {
    // 相机推到极限时中心地块可能移出视口，此分支仅校验坐标换算本身
    assert.ok(sx < 0 || sy < 0, '中心地块此时应在视口之外');
  }
});

test('弹窗打开时禁止拖动场景', () => {
  const h = makeHarness();
  const { fire } = bindMockCanvas(h);
  h.ui.panel = 'orders';
  h.redraw();
  fire('mousedown', 300, 420);
  fire('mousemove', 200, 380);
  fire('mouseup', 200, 380);
  assert.deepEqual(h.renderer.camera, { x: 0, y: 0 }, '弹窗期间相机不应移动');
});
