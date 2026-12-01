/**
 * v0.29 场景精简白名单测试
 *
 * 口径：默认场景只保留「玩家住房、粮仓、仓库、订单板、种植地块」五类内容；
 *      水面/地面散草/定稿装饰/障碍/加工坊固定入口先隐藏，代码与开关保留；
 *      v0.30 起 T 形土路与石径（road）已还原显示；玩家从商店购买落地的建筑继续显示。
 *
 * 运行：node --test tests/*.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';
import {
  SCENE_SHOW, setSceneShow, resetSceneShow,
  getSceneArtObjects, drawSceneBackground,
} from '../src/utils/sceneArt.js';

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

/** 记录背景层实际用到的颜色，用于验证道路是否真的绘制 */
function createRecordingCtx() {
  const styles = new Set();
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) {
      if (prop === 'strokeStyle' || prop === 'fillStyle') styles.add(value);
      target[prop] = value;
      return true;
    },
  });
  return { ctx, styles };
}

function makeHarness() {
  resetSceneShow();
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const ctx = createMockCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null,
    _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {},
  };
  return { state, ctx, renderer, ui };
}

test('默认开关：只留五类核心内容，装饰与道路/水面/障碍关闭', () => {
  resetSceneShow();
  assert.equal(SCENE_SHOW.artHouse, true, '住房保留');
  assert.equal(SCENE_SHOW.granary, true, '粮仓保留');
  assert.equal(SCENE_SHOW.warehouse, true, '仓库保留');
  assert.equal(SCENE_SHOW.orderBoard, true, '订单板保留');
  assert.equal(SCENE_SHOW.placedBuildings, true, '玩家购买的建筑保留');
  assert.equal(SCENE_SHOW.artOther, false, '其余定稿装饰隐藏');
  assert.equal(SCENE_SHOW.obstacles, false, '障碍视觉隐藏');
  assert.equal(SCENE_SHOW.road, true, 'T 形土路与石径已还原');
  assert.equal(SCENE_SHOW.water, false, '水面隐藏');
  assert.equal(SCENE_SHOW.groundDecor, false, '地面草花纹理隐藏');
  assert.equal(SCENE_SHOW.ground, true, '地面基底保留');
  assert.equal(SCENE_SHOW.groundPatches, false, 'v0.42：地面明暗色块斑块已清理');
});

test('v0.42：地面明暗色块默认不绘制，开关可恢复，基底与道路不受影响', () => {
  resetSceneShow();
  const patchColors = ['#79BB48', '#66A638', '#74B844', '#6AA83A'];

  const off = createRecordingCtx();
  drawSceneBackground(off.ctx);
  for (const c of patchColors) assert.ok(!off.styles.has(c), `默认不应绘制色块 ${c}`);
  assert.ok(off.styles.has('#6FAE3F'), '地面基底仍在');
  assert.ok(off.styles.has('#D9C08A'), '土路仍在');
  assert.ok(off.styles.has('#4E8C2A'), '地面外框仍在');

  setSceneShow({ groundPatches: true });
  const on = createRecordingCtx();
  drawSceneBackground(on.ctx);
  for (const c of patchColors) assert.ok(on.styles.has(c), `开启开关后应恢复色块 ${c}`);

  resetSceneShow();
  const again = createRecordingCtx();
  drawSceneBackground(again.ctx);
  assert.ok(!again.styles.has('#79BB48'), 'reset 后色块再次消失');
});

test('v0.30：T 形土路与主屋门口石径实际绘制在背景层，关闭开关后消失', () => {
  resetSceneShow();
  const on = createRecordingCtx();
  drawSceneBackground(on.ctx);
  assert.ok(on.styles.has('#D9C08A'), '土路主体色应实际绘制');
  assert.ok(on.styles.has('#E4DAC0'), '主屋门口石径应实际绘制');

  setSceneShow({ road: false });
  const off = createRecordingCtx();
  drawSceneBackground(off.ctx);
  assert.ok(!off.styles.has('#D9C08A'), '关闭 road 后土路不应绘制');
  assert.ok(!off.styles.has('#E4DAC0'), '关闭 road 后石径不应绘制');
  resetSceneShow();
});

test('默认定稿美术物件只剩玩家住房一件', () => {
  const h = makeHarness();
  const objs = getSceneArtObjects(0);
  assert.equal(objs.length, 1, `精简场景应只有住房一件美术物件，实际 ${objs.length}`);
  const cfg = getGameConfig();
  assert.ok(Math.abs(objs[0].depth - cfg.layout.sceneProps.house.cy) < 0.001,
    '保留的应是主屋（深度与配置锚点一致）');
  objs[0].draw(h.ctx); // 仍可正常绘制
  drawSceneBackground(h.ctx); // 精简背景仍可正常绘制
});

test('默认深度队列只包含住房 / 粮仓 / 仓库 / 订单 / 摊位 / 地块 + 长线障碍（+ 玩家建筑）', () => {
  const h = makeHarness();
  const props = getGameConfig().layout.sceneProps;
  const queue = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  const depths = queue.map(o => o.depth);
  // v0.78 P0-B：长线障碍 110 个是玩法物件（可点击清理），默认入队；
  // Demo 的 3 个清障障碍仍不入队（走 expandLand 一次性清理，不单独绘制）。
  const longTermCount = h.state.getRemainingLongTermObstacles().length;

  // v0.82：新增 10 栋功能建筑（邮报/6 渠道/繁华/成就/图鉴）
  assert.equal(queue.length, 1 + 4 + 10 + h.state.tiles.length + longTermCount,
    `队列应为 1住房 + 4默认入口 + 10功能建筑 + ${h.state.tiles.length}地块 + ${longTermCount}长线障碍`);
  assert.ok(depths.includes(props.house.cy), '住房入队');
  for (const p of [props.granary, props.barn, props.orderBoard, props.stall]) {
    assert.ok(depths.includes(p.cy), `${p.id} 入队`);
  }
  for (const o of getPlacementConfig().clearableObstacles || []) {
    assert.ok(!depths.includes(o.cy), `Demo 障碍 ${o.id} 不入队`);
  }
  for (const tile of h.state.tiles) assert.ok(depths.includes(tile.cy), `地块 ${tile.index} 入队`);
});

test('商店购买的建筑仍显示且保留长按重摆热区', () => {
  const h = makeHarness();
  const placed = h.state.placeBuilding('bush', 180, 420);
  assert.equal(placed.ok, true, '测试前置：建筑应放置成功');
  h.renderer._buildSceneQueue(h.ctx, h.state, h.ui);
  const uid = h.state.placedBuildings[0].uid;
  assert.ok(h.ui._movableRects[`p:${uid}`], '玩家建筑热区仍在，长按移动功能不受影响');
  assert.equal(h.ui._movableRects[`p:${uid}`].kind, 'placed');
});

test('开关可恢复完整场景，resetSceneShow 可回到精简口径', () => {
  const h = makeHarness();
  setSceneShow({ artOther: true, obstacles: true });
  assert.ok(getSceneArtObjects(0).length > 40, '恢复后定稿物件应回到 40+ 件');

  // v0.77：玩家落地的加工坊属于玩法产物，不受场景精简开关影响
  h.state.placedBuildings.push({ uid: 9005, shopId: 'workshop', cx: 300, cy: 580 });
  const full = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui).map(o => o.depth);
  assert.ok(full.includes(580), '玩家放置的加工坊入队');
  const obs = getPlacementConfig().clearableObstacles[0];
  assert.ok(full.includes(obs.cy), '障碍恢复入队');

  resetSceneShow();
  const slim = h.renderer._buildSceneQueue(h.ctx, h.state, h.ui).map(o => o.depth);
  assert.ok(slim.includes(580), '重置开关不影响玩家建筑');
  assert.equal(getSceneArtObjects(0).length, 1, '重置后只剩住房');
});
