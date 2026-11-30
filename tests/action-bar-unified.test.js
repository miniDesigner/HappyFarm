/**
 * v0.45 建筑交互统一测试（v0.47 修订）
 *
 * 规则：工坊/饲料厂/养殖舍 = 点击建筑 → 底部操作栏 → 栏内点操作；
 *       粮仓/仓库 = v0.47 按用户要求恢复 v0.45 之前的居中弹窗；
 *       住房/订单等特殊建筑仍走居中弹窗。
 * 覆盖：底部栏矩形贴底且落在设计域内、粮仓/仓库居中弹窗形态、养殖舍逐实例热区、
 *       成品取出改为栏内按钮、关闭热区与等级门禁不受影响。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getRecipe } from '../src/data/ConfigLoader.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';
import { HABITAT_STATE } from '../src/entity/AnimalHabitat.js';

const DESIGN_W = 400, DESIGN_H = 720;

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
  const renderer = new RenderSystem(createMockCtx(), DESIGN_W, DESIGN_H);
  const ui = {
    panel: null, selectedTile: null, selectedHabitat: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _recipeRects: {}, _feedRecipeRects: {}, _habitatRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => renderer.render(state, ui);
  redraw(); // 首帧渲染生成场景热区（粮仓/仓库/订单等）
  return { state, renderer, ui, input, redraw };
}

function tap(h, x, y) {
  h.redraw();
  h.input.handleTap(x, y);
  h.redraw();
}

/** 点场景中某类建筑的世界热区中心 */
function tapSceneBuilding(h, key) {
  const rect = h.ui._bottomRects[key];
  assert.ok(rect, `场景建筑 ${key} 应注册热区`);
  // v0.46：点围栏会自动平移相机，热区是世界坐标，必须先换成设计坐标再派发点击
  const p = h.renderer.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
  tap(h, p.x, p.y);
}

// ============ 1) 形态分工：生产/养殖建筑底部栏，展示型建筑居中弹窗 ============

test('底部栏：工坊 / 饲料厂 / 养殖舍窗体矩形贴底，落在设计域内', () => {
  const h = makeHarness();
  const panels = ['recipe', 'feedmill', 'ranch'];
  for (const panel of panels) {
    h.ui.panel = panel;
    h.redraw();
    const r = h.ui._modalRect;
    assert.ok(r, `${panel} 应注册窗体矩形`);
    // 贴底：底边不超过设计高，且下沿距屏幕底 ≤ 12px
    assert.ok(r.y + r.h <= DESIGN_H, `${panel} 窗体不应越界`);
    assert.ok(DESIGN_H - (r.y + r.h) <= 12, `${panel} 窗体应贴底（实际底部留白 ${DESIGN_H - (r.y + r.h)}px）`);
    assert.ok(h.ui._modalClose, `${panel} 应注册关闭热区`);
  }
});

test('v0.47：粮仓 / 仓库恢复居中弹窗，与住房 / 订单同形态', () => {
  const h = makeHarness();
  for (const panel of ['granary', 'inventory', 'player', 'orders']) {
    h.ui.panel = panel;
    h.redraw();
    const r = h.ui._modalRect;
    assert.ok(r, `${panel} 应注册窗体矩形`);
    assert.ok(DESIGN_H - (r.y + r.h) > 40,
      `${panel} 应为居中弹窗（底部留白应 >40px，实际 ${DESIGN_H - (r.y + r.h)}px）`);
    assert.ok(h.ui._modalClose, `${panel} 应注册关闭热区`);
  }
});

test('v0.78：粮仓 / 仓库弹窗 440px 高（含升级成本提示），左右留白 16px', () => {
  const h = makeHarness();
  for (const panel of ['granary', 'inventory']) {
    h.ui.panel = panel;
    h.redraw();
    assert.deepEqual(h.ui._modalRect, { x: 16, y: 140, w: 368, h: 440 });
    assert.deepEqual(h.ui._modalClose, { x: 150, y: 532, w: 100, h: 44 });
  }
});

// ============ 2) 养殖舍逐实例热区（旧实现多栋共用 ranch 键，只最后一栋可点） ============

test('养殖舍逐实例注册 ranch:<uid>，多栋建筑都可点击并聚焦对应栏位', () => {
  const h = makeHarness();
  h.state.player.totalExp = 400;
  h.state.placeBuilding('chicken', 120, 420); // uid 1 → slot 0
  h.state.placeBuilding('cow', 220, 420);     // uid 2 → slot 1
  h.redraw();
  const uids = h.state.placedBuildings.filter(b => ['chicken', 'cow', 'sheep'].includes(b.shopId)).map(b => b.uid);
  assert.equal(uids.length, 2);
  for (const uid of uids) {
    const rect = h.ui._bottomRects[`ranch:${uid}`];
    assert.ok(rect, `养殖舍实例 ${uid} 应独立注册热区`);
    assert.equal(rect.uid, uid);
  }
  assert.equal(h.ui._bottomRects.ranch, undefined, '不再使用会被覆盖的裸 ranch 键');

  // 点第一栋鸡舍 → 聚焦 slot 0，打开底部栏
  tapSceneBuilding(h, `ranch:${uids[0]}`);
  assert.equal(h.ui.panel, 'ranch');
  assert.equal(h.ui.selectedHabitat, 0, '点鸡舍应聚焦其栏位 0');
  // 点第二栋牛棚 → 聚焦 slot 1
  h.ui.panel = null;
  tapSceneBuilding(h, `ranch:${uids[1]}`);
  assert.equal(h.ui.selectedHabitat, 1, '点牛棚应聚焦其栏位 1');
});

// ============ 3) 成品取出改为栏内按钮 ============

test('统一规则：点工坊建筑只开底部栏，成品取出在栏内点击完成', () => {
  const h = makeHarness();
  h.state.player.totalExp = 30;
  assert.equal(h.state.placeBuilding('workshop', 180, 420).ok, true);
  h.redraw();
  h.state.workshop.start(getRecipe('bread'), h.state.now());
  h.state.workshop.startedAt = h.state.now() - 100;
  h.state.workshop.refresh(h.state.now());
  assert.equal(h.state.workshop.state, SLOT_STATE.DONE);

  // 点建筑：应开栏而不是直接取出
  tapSceneBuilding(h, 'recipe');
  assert.equal(h.ui.panel, 'recipe', '成品完成时点建筑仍只开底部栏');
  assert.equal(h.state.workshop.state, SLOT_STATE.DONE, '点建筑本身不取出成品');
  const collect = h.ui._recipeCollectRect;
  assert.ok(collect, '底部栏应注册取出热区');
  tap(h, collect.x + collect.w / 2, collect.y + collect.h / 2);
  assert.equal(h.state.workshop.state, SLOT_STATE.IDLE, '栏内点取出才结算');
});

test('统一规则：点饲料厂建筑只开底部栏，成品在栏内取出', () => {
  const h = makeHarness();
  assert.equal(h.state.placeBuilding('feedmill', 180, 420).ok, true);
  h.state.player.totalExp = 100; // 鸡饲料 2 级解锁
  h.state.player.addGood('corn', 2);
  h.redraw();
  assert.equal(h.state.startFeedProcess('chickenFeed').ok, true);
  h.state.feedMill.startedAt = h.state.now() - 100;
  h.state.feedMill.refresh(h.state.now());
  assert.equal(h.state.feedMill.state, SLOT_STATE.DONE);

  tapSceneBuilding(h, 'feedmill');
  assert.equal(h.ui.panel, 'feedmill', '成品完成时点建筑仍只开底部栏');
  assert.equal(h.state.feedMill.state, SLOT_STATE.DONE);
  const collect = h.ui._feedCollectRect;
  assert.ok(collect, '底部栏应注册取出热区');
  const before = h.state.player.getGood('chickenFeed');
  tap(h, collect.x + collect.w / 2, collect.y + collect.h / 2);
  assert.equal(h.state.player.getGood('chickenFeed'), before + 4);
});

// ============ 4) 栏内操作：喂养 / 收取仍生效 ============

test('底部栏：栏内点击喂养消耗饲料并进入生产', () => {
  const h = makeHarness();
  h.state.player.totalExp = 100;
  h.state.buildHabitat(0, 'chicken');
  h.state.player.addGood('chickenFeed', 2);
  h.ui.panel = 'ranch';
  h.redraw();
  const rect = h.ui._habitatRects[0];
  assert.ok(rect && rect.action === 'feed', '饲料充足时注册喂养热区');
  const before = h.state.player.getGood('chickenFeed');
  tap(h, rect.x + rect.w / 2, rect.y + rect.h / 2);
  assert.equal(h.state.player.getGood('chickenFeed'), before - 1, '喂养消耗 1 份饲料');
  assert.equal(h.state.habitats[0].state, HABITAT_STATE.PRODUCING);
});

// ============ 5) 统一关闭：点窗体/栏外关闭当前面板 ============

test('v0.47：仓库居中弹窗点窗外即关闭', () => {
  const h = makeHarness();
  const inv = h.ui._bottomRects.inventory;
  tap(h, inv.x + inv.w / 2, inv.y + inv.h / 2);
  assert.equal(h.ui.panel, 'inventory');
  // v0.47 弹窗居中（y:160~560），点屏幕最上方空白处才是窗外
  tap(h, 200, 60);
  assert.equal(h.ui.panel, null, '点窗外应关闭弹窗');
});
