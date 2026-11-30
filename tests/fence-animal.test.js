/**
 * v0.46 围栏养殖专项测试
 *
 * 覆盖：一栏 7 只容量、稳定散开的个体位置、四阶段循环（move→producing→nesting→resting）、
 *       趴窝必须喂养才起身、底部栏双操作卡、拖拽划过多只动物逐只执行、存档往返。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { ANIMAL_STAGE } from '../src/entity/AnimalHabitat.js';
import { penAnimalOffset } from '../src/utils/sceneArt.js';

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
  g.player.totalExp = 400;
  g.player.gold = 2000;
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

function buildPen(h, x = 180, y = 420) {
  assert.equal(h.state.placeBuilding('chicken', x, y).ok, true);
  return h.state.habitats[0];
}

function addChickens(h, count, x = 180, y = 420) {
  for (let i = 0; i < count; i++) assert.equal(h.state.placeBuilding('chick', x, y).ok, true);
}

function openRanch(h) {
  h.ui.selectedHabitat = 0;
  h.ui.panel = 'ranch';
  h.ui.toast = null;
  h.redraw();
}

function animalDesignPoint(h, uid) {
  const r = h.ui._penAnimalRects[uid];
  assert.ok(r, `动物 ${uid} 应有世界命中矩形`);
  return h.renderer.worldToDesign(r.x + r.w / 2, r.y + r.h / 2);
}

/* ==================== 容量与个体位置 ==================== */

test('鸡舍围栏最多 7 只，个体位置确定且不重叠', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 7);
  assert.equal(pen.animals.length, 7);
  assert.equal(new Set(pen.animals.map(a => a.uid)).size, 7);
  const spots = pen.animals.map(a => {
    const p = penAnimalOffset(a, 0);
    return `${Math.round(p.dx)},${Math.round(p.dy)}`;
  });
  assert.equal(new Set(spots).size, 7, '7 只鸡的初始落点应彼此分开');
  // 同一只鸡在同一时刻位置一致（不用 Math.random，读档不跳位）
  assert.deepEqual(penAnimalOffset(pen.animals[0], 3.5), penAnimalOffset(pen.animals[0], 3.5));
  assert.equal(h.state.placeBuilding('chick', 180, 420).ok, false);
});

/* ==================== 四阶段循环 ==================== */

test('阶段循环：移动 → 喂养生产 → 蹲下有蛋 → 收取趴窝 → 再喂养才起身', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 1);
  const a = pen.animals[0];
  assert.equal(a.stage, ANIMAL_STAGE.MOVE);

  h.state.player.addGood('chickenFeed', 4);
  assert.equal(h.state.feedAnimalByUid(a.uid).ok, true);
  assert.equal(a.stage, ANIMAL_STAGE.PRODUCING, '喂养后继续走动=开始产蛋');
  assert.equal(h.state.player.getGood('chickenFeed'), 3, '喂养扣 1 份饲料');

  a.producedAt = h.state.now() - 100;
  pen.refresh(h.state.now());
  assert.equal(a.stage, ANIMAL_STAGE.NESTING, '产蛋完成后蹲下');
  const eggs = h.state.player.getGood('egg');
  assert.equal(h.state.collectAnimalByUid(a.uid).ok, true);
  assert.equal(a.stage, ANIMAL_STAGE.RESTING, '收取后趴窝');
  assert.equal(h.state.player.getGood('egg'), eggs + 2, '每只鸡产 2 个蛋');

  pen.refresh(h.state.now() + 1000);
  assert.equal(a.stage, ANIMAL_STAGE.RESTING, '趴窝不会随时间自动起身');
  assert.equal(h.state.collectAnimalByUid(a.uid).ok, false, '趴窝时不能再收');

  assert.equal(h.state.feedAnimalByUid(a.uid).ok, true);
  assert.equal(a.stage, ANIMAL_STAGE.PRODUCING, '再次喂养才重新移动生产');
});

/* ==================== 底部栏与热区 ==================== */

test('围栏底部栏注册喂养/收取双操作卡，并为每只动物注册命中矩形', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 3);
  h.state.player.addGood('chickenFeed', 5);
  pen.animals[0].stage = ANIMAL_STAGE.NESTING;
  pen.refresh(h.state.now());
  openRanch(h);

  assert.ok(h.ui._habitatActionRects.feed, '喂养操作卡应可拖出');
  assert.ok(h.ui._habitatActionRects.collect, '收取操作卡应可拖出');
  assert.equal(Object.keys(h.ui._penAnimalRects).length, 3, '每只动物都有独立命中矩形');
  const view = h.state.getHabitatViews()[0];
  assert.equal(view.capacity, 7);
  assert.equal(view.stageCounts.nesting, 1);
});

/* ==================== 拖拽逐只执行 ==================== */

test('拖出「喂养」划过多只鸡：逐只喂养、扣饲料、uid 去重', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 3);
  h.state.player.addGood('chickenFeed', 5);
  openRanch(h);
  const card = h.ui._habitatActionRects.feed;
  const before = h.state.player.getGood('chickenFeed');

  h.fire('touchstart', card.x + card.w / 2, card.y + card.h / 2);
  for (const a of pen.animals) {
    const p = animalDesignPoint(h, a.uid);
    h.fire('touchmove', p.x, p.y);
  }
  h.fire('touchend', 0, 0);

  assert.equal(pen.animals.every(a => a.stage === ANIMAL_STAGE.PRODUCING), true);
  assert.equal(h.state.player.getGood('chickenFeed'), before - 3, '每只鸡各扣 1 份饲料');
  assert.equal(h.ui.panel, null, '拖出后操作栏收起，露出围栏');
});

test('拖出「收取」划过有蛋的鸡：逐只收蛋后全部趴窝', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 2);
  pen.animals.forEach(a => { a.stage = ANIMAL_STAGE.NESTING; });
  pen.refresh(h.state.now());
  const eggs = h.state.player.getGood('egg');
  openRanch(h);
  const card = h.ui._habitatActionRects.collect;

  h.fire('touchstart', card.x + card.w / 2, card.y + card.h / 2);
  for (const a of pen.animals) {
    const p = animalDesignPoint(h, a.uid);
    h.fire('touchmove', p.x, p.y);
  }
  h.fire('touchend', 0, 0);

  assert.equal(h.state.player.getGood('egg'), eggs + 4, '2 只鸡各 2 个蛋');
  assert.equal(pen.animals.every(a => a.stage === ANIMAL_STAGE.RESTING), true);
});

test('轻点操作卡：对当前围栏全部可执行动物执行', () => {
  const h = makeHarness();
  const pen = buildPen(h);
  addChickens(h, 2);
  const eggs = h.state.player.getGood('egg');
  pen.animals.forEach(a => { a.stage = ANIMAL_STAGE.NESTING; });
  pen.refresh(h.state.now());
  openRanch(h);
  const card = h.ui._habitatActionRects.collect;

  h.fire('touchstart', card.x + card.w / 2, card.y + card.h / 2);
  h.fire('touchend', card.x + card.w / 2, card.y + card.h / 2);

  assert.equal(h.state.player.getGood('egg'), eggs + 4);
  assert.equal(pen.animals.every(a => a.stage === ANIMAL_STAGE.RESTING), true);
});

/* ==================== 存档 ==================== */

test('存档往返：多只动物的 uid、阶段、位置与趴窝状态完整恢复', () => {
  const g = freshGame();
  g.placeBuilding('chicken', 180, 420);
  for (let i = 0; i < 4; i++) g.placeBuilding('chick', 180, 420);
  g.player.addGood('chickenFeed', 4);
  const pen = g.habitats[0];
  g.feedAnimalByUid(pen.animals[0].uid);
  pen.animals[1].stage = ANIMAL_STAGE.NESTING;
  pen.animals[2].stage = ANIMAL_STAGE.RESTING;
  g.save();

  const restored = new GameState();
  restored.init();
  const rp = restored.habitats[0];
  assert.equal(rp.animals.length, 4);
  assert.deepEqual(rp.animals, pen.animals, '个体状态无损');
  assert.equal(rp.animals[2].stage, ANIMAL_STAGE.RESTING, '趴窝读档后仍趴窝');
});
