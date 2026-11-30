/**
 * v0.18 可移动实体系统测试
 *
 * 覆盖：三类可移动对象（商店建筑 / 场景默认建筑 / 单块农田）的统一视图、
 *       地块独立坐标与命中、场景默认建筑重摆、订单板不可移动、
 *       非法落点回滚、存档往返、2 秒长按门槛。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig, getPlacementConfig } from '../src/data/ConfigLoader.js';
import { hitTileAt, isoParams, gridToScreen } from '../src/utils/iso.js';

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
  const listeners = {};
  const canvas = {
    addEventListener(type, cb) { (listeners[type] ||= []).push(cb); },
    getBoundingClientRect() { return { left: 0, top: 0 }; },
  };
  const hadWindow = typeof globalThis.window !== 'undefined';
  globalThis.window = globalThis.window || {};
  try { input.bind(canvas); } finally { if (!hadWindow) delete globalThis.window; }
  const fire = (type, x, y) => {
    for (const cb of listeners[type] || []) {
      cb({ clientX: x, clientY: y, button: 0, cancelable: true, preventDefault() {}, changedTouches: [{ clientX: x, clientY: y }] });
    }
  };
  return { state, renderer, ui, input, redraw, fire };
}

test('长按门槛为 2 秒，建筑前置预备期 500ms（配置与输入层一致）', () => {
  assert.equal(getPlacementConfig().longPressMs, 2000);
  assert.equal(getPlacementConfig().longPressGuardMs, 500);
});

test('统一可移动视图：4 块地 + 默认建筑 + 商店建筑（订单板与住房已固定）', () => {
  const g = freshGame();
  const list = g.getMovables();
  const tiles = list.filter(m => m.kind === 'tile');
  assert.equal(tiles.length, 4, '开局 4 块地都算一个可移动建筑');
  assert.deepEqual(tiles.map(m => m.key), ['t:0', 't:1', 't:2', 't:3']);
  assert.ok(list.some(m => m.key === 's:granary'));
  assert.ok(list.some(m => m.key === 's:barn'));
  assert.ok(!list.some(m => m.key === 's:orderBoard'), '订单板固定不可抓取');
  assert.ok(!list.some(m => m.key === 's:house'), '住房固定不可抓取');

  g.placeBuilding('bush', 40, 180);
  const placed = g.getMovables().find(m => m.key.startsWith('p:'));
  assert.ok(placed, '商店购买的建筑进入统一视图');
});

test('地块移动：坐标更新、新位置可命中、旧位置不再命中', () => {
  const g = freshGame();
  const cfg = getGameConfig();
  const p = isoParams(cfg.iso);
  const before = { x: g.tiles[0].cx, y: g.tiles[0].cy };
  assert.deepEqual(before, gridToScreen(0, 0, p), '默认位置等于等距网格原位');

  const r = g.moveByKey('t:0', 40, 180);
  assert.equal(r.ok, true, r.msg);
  assert.deepEqual([g.tiles[0].cx, g.tiles[0].cy], [40, 180]);
  assert.equal(hitTileAt(40, 180, g.tiles, p), 0, '新位置命中地块 0');
  assert.notEqual(hitTileAt(before.x, before.y, g.tiles, p), 0, '旧位置不再命中地块 0');
});

test('地块与建筑互不压盖；道路等禁放区对地块同样生效', () => {
  const g = freshGame();
  const roadX = 200;
  const roadY = 0.5 * roadX + 433.5;
  assert.equal(g.canMoveTo('t:0', roadX, roadY), false, 'T 字横路禁放');
  assert.equal(g.moveByKey('t:0', roadX, roadY).ok, false);
  assert.deepEqual([g.tiles[0].cx, g.tiles[0].cy], [gridToScreen(0, 0, isoParams(getGameConfig().iso)).x,
    gridToScreen(0, 0, isoParams(getGameConfig().iso)).y], '非法落点保持原位');

  // 目标压在另一块地上 → 拒绝
  const other = g.tiles[1];
  assert.equal(g.canMoveTo('t:0', other.cx, other.cy), false);
});

test('场景默认建筑可重摆（订单板与住房除外）', () => {
  const g = freshGame();
  assert.equal(g.getPropPosition('granary').cx, getGameConfig().layout.sceneProps.granary.cx);
  assert.equal(g.moveByKey('s:granary', 400, 300).ok, true);
  assert.deepEqual([g.propPositions.granary.cx, g.propPositions.granary.cy], [400, 300]);
  assert.equal(g.getPropPosition('granary').cx, 400);

  assert.equal(g.moveByKey('s:orderBoard', 420, 620).ok, false, '订单板不可重摆');
  assert.equal(g.moveByKey('s:house', 500, 180).ok, false, '住房不可重摆');
  assert.equal(g.moveByKey('s:notExist', 100, 300).ok, false);
});

test('重摆位置随存档往返保留（地块 + 默认建筑）', () => {
  const g = freshGame();
  g.moveByKey('t:0', 40, 180);
  g.moveByKey('s:barn', 400, 300);
  g.save();

  const loaded = new GameState();
  loaded.init();
  assert.deepEqual([loaded.tiles[0].cx, loaded.tiles[0].cy], [40, 180]);
  assert.deepEqual([loaded.propPositions.barn.cx, loaded.propPositions.barn.cy], [400, 300]);
  // 未移动的地块仍回退到等距网格原位
  assert.deepEqual([loaded.tiles[1].cx, loaded.tiles[1].cy],
    [gridToScreen(1, 0, isoParams(getGameConfig().iso)).x, gridToScreen(1, 0, isoParams(getGameConfig().iso)).y]);
});

test('手势：地块短按拖动仍是平移；静止按住 2 秒才拿起并移动', () => {
  const h = makeHarness();
  const p = h.renderer.worldToDesign(110, 220); // 地块 0 初始中心

  // 短按：不进入重摆
  h.fire('touchstart', p.x, p.y);
  h.fire('touchend', p.x, p.y);
  assert.equal(h.ui._reposition, null, '轻点不拿起地块');
  h.ui.panel = null; // 轻点会弹播种面板，清掉再测长按

  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    // 400ms：不足门槛，不拿起
    h.fire('touchstart', p.x, p.y);
    fake += 400;
    h.fire('touchmove', p.x + 1, p.y + 1);
    assert.equal(h.ui._reposition, null, '400ms 不应拿起');
    h.fire('touchend', p.x + 1, p.y + 1);
    h.ui.panel = null;

    // 预备期 + 2 秒后：拿起地块 0 并拖到新位置（v0.41 地块不再豁免预备期）
    h.fire('touchstart', p.x, p.y);
    fake += 2600;
    h.fire('touchmove', p.x + 30, p.y - 20);
    assert.equal(h.ui._reposition?.key, 't:0', '预备期 + 2 秒后地块进入重摆预览');
    const target = h.renderer.worldToDesign(40, 180);
    h.fire('touchmove', target.x, target.y);
    h.fire('touchend', target.x, target.y);
  } finally {
    Date.now = realNow;
  }
  // v0.31：原始地块重摆同样吸附田格，手指落点 (40,180) 对齐到最近合法格 (56,192)
  assert.deepEqual([h.state.tiles[0].cx, h.state.tiles[0].cy], [56, 192]);
  assert.match(h.ui.toast?.text || '', /已对齐田格/);
  assert.equal(h.ui._reposition, null);
});

test('渲染热区：地块与默认建筑都注册到统一可移动表', () => {
  const h = makeHarness();
  assert.ok(h.ui._movableRects['t:0'], '地块 0 有热区');
  assert.ok(h.ui._movableRects['s:granary'], '粮仓有热区');
  assert.ok(h.ui._movableRects['s:barn'], '仓库有热区');
  assert.equal(h.ui._movableRects['s:orderBoard'], undefined, '订单板不注册可移动热区');
  assert.equal(h.ui._movableRects['s:house'], undefined, '住房不注册可移动热区');

  const props = getGameConfig().layout.sceneProps;
  const p = h.renderer.worldToDesign(props.granary.cx, props.granary.cy);
  const key = h.input._movableAt(props.granary.cx, props.granary.cy);
  assert.equal(key, 's:granary', '粮仓中心命中粮仓');
  assert.equal(h.input._movableAt(props.house.cx, props.house.cy), null, '主屋中心不再是抓取热区');
  assert.equal(h.input._movableAt(props.orderBoard.cx, props.orderBoard.cy), null, '订单板中心不再是抓取热区');
  assert.ok(Number.isFinite(p.x));
});
