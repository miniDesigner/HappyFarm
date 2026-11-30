/**
 * v0.25 场景图层与深度排序测试
 *
 * 口径：
 *   - 地面 / T 形道路 / 贴地水面属于背景图层，永远最先绘制，不参与排序；
 *   - 其余场景物件（定稿美术物件、障碍、地块、入口建筑、商店建筑）
 *     统一以「地面锚点的世界 y」为深度，按画家算法排序后绘制。
 *
 * 运行：node --test tests/*.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';
import {
  getSceneArtObjects, drawSceneBackground, drawSceneArt, setSceneShow,
} from '../src/utils/sceneArt.js';

// v0.29：深度排序口径覆盖全部物件类型，显式恢复完整场景（默认只保留 5 类核心内容）
setSceneShow({ artOther: true, obstacles: true, road: true, water: true, groundDecor: true });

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

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  // v0.77：固定工坊入口已移除，用玩家落地建筑覆盖工坊入队场景
  state.placedBuildings.push({ uid: 9004, shopId: 'workshop', cx: 300, cy: 580 });
  state.demo.flags.builtWorkshop = true;
  const ctx = createMockCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = { panel: null, selectedTile: null, toast: null, _bottomRects: {} };
  return { state, ctx, renderer, ui };
}

// ============ 图层拆分 ============

test('背景图层与场景物件已拆分，兼容入口仍可一次画完', () => {
  assert.equal(typeof drawSceneBackground, 'function', '背景层应有独立绘制入口');
  assert.equal(typeof drawSceneArt, 'function', '旧的一次性入口应保留兼容');
  const ctx = createMockCtx();
  drawSceneBackground(ctx);
  drawSceneArt(ctx, 1.5);
  for (const obj of getSceneArtObjects(1.5)) obj.draw(ctx); // 每件都应能独立绘制且不抛异常
});

test('定稿美术物件以世界 y 为深度，严格非递减', () => {
  const cfg = getGameConfig();
  const objs = getSceneArtObjects(0);
  assert.ok(objs.length >= 40, `应有足量场景物件，实际 ${objs.length}`);
  let prev = -Infinity;
  for (const obj of objs) {
    assert.equal(typeof obj.draw, 'function');
    assert.ok(Number.isFinite(obj.depth), '深度必须是有效世界坐标');
    assert.ok(obj.depth >= prev, `物件顺序应按 y 升序（${obj.depth} < ${prev}）`);
    prev = obj.depth;
  }
  // v0.33：主屋静态锚点跟随 layout.sceneProps.house 配置（世界坐标）
  assert.ok(objs.some(o => Math.abs(o.depth - cfg.layout.sceneProps.house.cy) < 0.001),
    '主屋应以配置中的世界坐标深度入队');
});

// ============ 统一深度队列 ============

test('深度队列同时包含地块、默认入口建筑和商店建筑，且整体按 y 升序', () => {
  const h = makeHarness();
  const placed = h.state.placeBuilding('bush', 180, 420);
  assert.equal(placed.ok, true, '测试前置：商店建筑应放置成功');

  const queue = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  const depths = queue.map(o => o.depth);

  // 开局 4 块耕地全部入队
  for (const tile of h.state.tiles) {
    assert.ok(depths.includes(tile.cy), `地块 ${tile.index} 应以自身 y=${tile.cy} 入队`);
  }
  // 默认入口建筑入队
  const props = getGameConfig().layout.sceneProps;
  for (const p of [props.granary, props.barn, props.orderBoard, props.stall]) {
    assert.ok(depths.includes(p.cy), `入口建筑 ${p.id} 应以自身 y=${p.cy} 入队`);
  }
  // 商店建筑入队（含玩家落地的加工坊）
  assert.ok(depths.includes(420), '商店建筑应以放置点 y 入队');
  assert.ok(depths.includes(580), '玩家放置的加工坊应以放置点 y 入队');

  for (let i = 1; i < depths.length; i++) {
    assert.ok(depths[i] >= depths[i - 1], `队列必须按深度升序（${depths[i]} < ${depths[i - 1]}）`);
  }
});

test('远近遮挡口径：y 小的物件先画、y 大的物件后画', () => {
  const h = makeHarness();
  const queue = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  const props = getGameConfig().layout.sceneProps;
  const idxGranary = queue.findIndex(o => o.depth === props.granary.cy);
  const idxBoard = queue.findIndex(o => o.depth === props.orderBoard.cy);
  assert.ok(idxGranary >= 0 && idxBoard >= 0);
  assert.ok(idxGranary < idxBoard, '粮仓必须先于订单板绘制（v0.33 默认 y=9 < 351）');

  // 队列顺序即绘制顺序：近处物件不得排在远处物件之前
  const tileYs = h.state.tiles.map(t => t.cy).sort((a, b) => a - b);
  const firstTileIdx = queue.findIndex(o => o.depth === tileYs[0]);
  assert.ok(firstTileIdx < idxBoard, '远处地块必须先于近处订单板绘制');
});

test('未清理障碍参与深度排序，清理后从队列移除', () => {
  const h = makeHarness();
  const obstacles = getGameConfig().placement.clearableObstacles || [];
  assert.ok(obstacles.length > 0, '测试前置：应存在可清理障碍');

  let queue = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  for (const o of obstacles) {
    assert.ok(queue.some(item => item.depth === o.cy), `障碍 ${o.id} 应按 y=${o.cy} 入队`);
  }
  h.state.clearedObstacles = obstacles.map(o => o.id);
  queue = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  for (const o of obstacles) {
    assert.ok(!queue.some(item => item.depth === o.cy), `障碍 ${o.id} 清理后不应再绘制`);
  }
});
