/**
 * v0.59 农场邮报专项测试
 *
 * 覆盖：配置与等级门槛来源、云端/本地邮报的等级过滤与 40 条整理、
 *       本地兜底农场快照可直接参观、邮报不污染好友列表与存档、
 *       v0.82 场景邮报亭 → 分页浏览 → 点条目参观并定位摊位的完整链路。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import FriendService from '../src/services/FriendService.js';
import {
  getGameConfig, getNewspaperConfig, getGoodUnlockLevel, getUnlocks, getFeatureBuilding,
} from '../src/data/ConfigLoader.js';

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

// ============ 配置与等级口径 ============

test('v0.82：邮报配置 40 条 / 每页 8 条，入口改为场景邮报亭（1 级解锁）', () => {
  assert.deepEqual(getNewspaperConfig(), { count: 40, pageSize: 8, action: 'newspaper' });
  assert.equal(getGameConfig().layout.systemButtons.newspaper, undefined, '左下角不再有邮报按钮');
  const post = getFeatureBuilding('fbPost');
  assert.ok(post, '邮报亭建筑配置存在');
  assert.equal(post.kind, 'newspaper');
  assert.equal(post.unlockLevel, 1);
  assert.equal(getUnlocks().systems.newspaper.level, 1);
});

test('道具可拥有等级沿用生产链配置，不另设第二套数值', () => {
  assert.equal(getGoodUnlockLevel('wheat'), 1);
  assert.equal(getGoodUnlockLevel('bread'), 2);
  assert.equal(getGoodUnlockLevel('egg'), 2);
  assert.equal(getGoodUnlockLevel('corn'), 2, 'v0.60：玉米随 STEP2 奖励同步到 2 级');
  assert.equal(getGoodUnlockLevel('carrotcake'), 4);
  assert.equal(getGoodUnlockLevel('milk'), 4);
  assert.equal(getGoodUnlockLevel('wool'), 5);
  assert.equal(getGoodUnlockLevel('wood'), 1, '无生产链道具按 1 级开放');
});

test('等级过滤：高等级道具被剔除，数量/价格/ownerId 非法条目不进邮报', () => {
  const rows = [
    { ownerId: 'a', goodId: 'wheat', qty: 2, price: 6 },
    { ownerId: 'b', goodId: 'bread', qty: 1, price: 20 },
    { ownerId: 'c', goodId: 'corn', qty: 2, price: 30 },
    // 玉米 2 级可拥有， wool 仍 5 级，应被过滤
  { ownerId: 'd', goodId: 'wool', qty: 2, price: 44 },
    { ownerId: '', goodId: 'wheat', qty: 2, price: 6 },
    { ownerId: 'e', goodId: 'unknown', qty: 2, price: 6 },
    { ownerId: 'f', goodId: 'wheat', qty: 0, price: 6 },
    { ownerId: 'g', goodId: 'wheat', qty: 2, price: 0 },
  ];
  const result = FriendService.filterNewspaperListings(rows, 2, 10);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(r => r.goodId).sort(), ['bread', 'corn', 'wheat']);
});

// ============ 云端 / 本地兜底 ============

test('云端邮报：callFunction(newspaper) 返回结果按等级过滤后再随机取样', async () => {
  const g = freshGame();
  const savedCloud = { ...getGameConfig().social.cloud };
  const savedWx = globalThis.wx;
  const listings = [];
  for (let i = 0; i < 30; i += 1) {
    listings.push({
      ownerId: `cloud_${i % 6}`, ownerName: `云端农户${i % 6}`, ownerAvatar: '🌱',
      ownerLevel: 3, goodId: i % 2 ? 'wheat' : 'bread', qty: 2, price: 12,
    });
    listings.push({ ownerId: `cloud_${i % 6}`, goodId: i % 2 ? 'corn' : 'wool', qty: 2, price: 30 });
  }
  globalThis.wx = {
    cloud: {
      init() {},
      callFunction: async () => ({ result: { listings } }),
    },
  };
  Object.assign(getGameConfig().social.cloud, { enabled: true, env: 'test-env', functionName: 'hfSocial' });
  try {
    const data = await FriendService.getNewspaper(2, 10);
    assert.equal(data.source, 'cloud');
    assert.equal(data.listings.length, 10);
    assert.ok(data.listings.every(l => getGoodUnlockLevel(l.goodId) <= 2));
    assert.ok(Object.keys(data.owners).length > 0);
  } finally {
    Object.assign(getGameConfig().social.cloud, savedCloud);
    if (savedWx === undefined) delete globalThis.wx;
    else globalThis.wx = savedWx;
  }
  assert.equal(g.player.level, 1, '邮报读取不改变玩家进度');
});

test('本地兜底：无云端也能整理 40 条，全部符合当前等级且带可参观农场快照', async () => {
  const g = freshGame();
  const view = await g.refreshNewspaper();
  assert.equal(view.source, 'local');
  assert.equal(view.listings.length, 40);
  assert.equal(view.count, 40);
  assert.ok(view.listings.every(l => l.unlockLevel <= 1), '1 级玩家只见 Lv.1 可拥有的道具');
  assert.ok(view.listings.every(l => l.ownerId && l.price > 0 && l.qty > 0));

  const owners = g.social.newspaper.owners;
  for (const l of view.listings) {
    const owner = owners[l.ownerId];
    assert.ok(owner?.friend, `邮报条目 ${l.ownerId} 有对应玩家`);
    assert.ok(owner.farm.stall.some(g => g.goodId === l.goodId), '对应农场摊位确实挂着这件道具');
  }
  assert.equal(g.getFriendViews().length, 1, '邮报玩家不污染好友列表');
  assert.equal(g.getSocialSaveData().newspaper, undefined, '邮报缓存不写入存档');
});

test('高等级玩家可看到高等级道具（胡萝卜蛋糕 / 羊毛）', async () => {
  const g = freshGame();
  g.player.totalExp = 500; // Lv.5
  assert.equal(g.player.level, 5);
  const view = await g.refreshNewspaper();
  assert.equal(view.listings.length, 40);
  assert.ok(view.listings.every(l => l.unlockLevel <= 5));
  const highLevel = view.listings.filter(l => l.unlockLevel >= 4);
  assert.ok(highLevel.length > 0, '5 级邮报应包含高等级道具样本');
});

// ============ 参观链路 ============

test('完整链路：场景邮报亭 → 分页 → 点条目 → 整屏参观对应玩家农场并定位摊位', async () => {
  const h = makeHarness();
  const post = h.ui._featureBuildingRects.fbPost;
  assert.ok(post, '场景邮报亭注册热区');
  const p = h.renderer.worldToDesign(post.x + post.w / 2, post.y + post.h / 2);
  h.input.handleTap(p.x, p.y);
  assert.equal(h.ui.panel, 'newspaper');
  await tick(); await tick();
  h.redraw();

  assert.equal(h.state.getNewspaperView().listings.length, 40);
  assert.equal(Object.keys(h.ui._newspaperRects).length, 8, '每页 8 条');
  assert.ok(h.ui._newspaperPageNextRect, '40 条可翻页');

  h.input.handleTap(h.ui._newspaperPageNextRect.x + 10, h.ui._newspaperPageNextRect.y + 10);
  assert.equal(h.ui.newspaperPage, 1);
  h.redraw();
  h.input.handleTap(h.ui._newspaperPagePrevRect.x + 10, h.ui._newspaperPagePrevRect.y + 10);
  assert.equal(h.ui.newspaperPage, 0);
  h.redraw();

  const first = h.ui._newspaperRects[0];
  h.input.handleTap(first.x + 10, first.y + 10);
  await tick(); await tick();
  assert.equal(h.ui.panel, null, '参观 = 整屏好友农场场景');
  assert.equal(h.state.social.visiting.friendId, first.ownerId);
  assert.deepEqual(h.renderer.camera, { x: -302, y: -176 }, '相机对准好友摊位附近');

  const farmView = h.state.getFriendFarmView();
  assert.ok(farmView.stall.length > 0);
  assert.equal(farmView.friendId, first.ownerId);
});

test('过期/非法 ownerId 不进入参观态', async () => {
  const g = freshGame();
  const r = await g.visitNewspaperOwner('no_such_owner');
  assert.equal(r.ok, false);
  assert.match(r.msg, /过期/);
  assert.equal(g.social.visiting, null);
});
