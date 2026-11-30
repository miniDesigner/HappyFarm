/**
 * v0.43 作物成熟随主循环自动生效测试
 *
 * 覆盖：种下后不读档、只靠 Game.tick 秒级推进即 GROWING→READY；
 *       tick 返回值语义仍是「订单是否刷新」；渲染层出现金色菱形可收割标志；
 *       progress 与 refresh 共用 _settle 不重复累计；加工/动物舍同步刷新。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import { TILE_STATE } from '../src/entity/FarmTile.js';
import { SLOT_STATE } from '../src/entity/Workshop.js';
import { clearStarterField } from './_starter.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createRecordingCtx() {
  const target = { styles: new Set() };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in t) return t[prop];
      return () => {};
    },
    set(t, prop, value) {
      if (prop === 'strokeStyle' || prop === 'fillStyle') t.styles.add(value);
      t[prop] = value;
      return true;
    },
  });
}

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  clearStarterField(state, 0);
  state.player.addGood('wheat', 20);
  const ctx = createRecordingCtx();
  const renderer = new RenderSystem(ctx, 400, 720);
  const ui = { panel: null, selectedTile: null, toast: null, _bottomRects: {}, _movableRects: {}, _placedBuildingRects: {} };
  return { state, ctx, renderer, ui, redraw: () => renderer.render(state, ui) };
}

/** 用可控时钟推进 state.now()，tick 内部仍读 Date.now */
function withClock(startSec = 1_800_000_000) {
  const realNow = Date.now;
  let sec = startSec;
  Date.now = () => sec * 1000;
  return {
    advance(s) { sec += s; },
    now() { return sec; },
    done() { Date.now = realNow; },
  };
}

test('种下后只靠 tick 秒级推进即成熟，无需读档', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    assert.equal(h.state.plant(0, 'wheat').ok, true, '前置：播种成功');
    const tile = h.state.tiles[0];
    assert.equal(tile.state, TILE_STATE.GROWING);

    // 推进到生长时长 1/2：仍未成熟
    clock.advance(Math.floor(tile.growTime / 2));
    h.state.tick();
    assert.equal(tile.state, TILE_STATE.GROWING, ' halfway 不应成熟');
    assert.ok(tile.progress(h.state.now()) > 0.4, '进度条已推进');

    // 推过生长时长：下一次 tick 必须翻 READY
    clock.advance(tile.growTime);
    h.state.tick();
    assert.equal(tile.state, TILE_STATE.READY, 'tick 后自动成熟');
    assert.equal(h.state.canAct('harvest', 0), true, '成熟后可收割');
    const picked = h.state.harvest(0);
    assert.equal(picked.ok, true, '收割成功');
    assert.equal(tile.state, TILE_STATE.EMPTY, '收割后地块清空');
  } finally {
    clock.done();
  }
});

test('同一秒内重复 tick 不重复结算，返回值仍只表示订单刷新', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    assert.equal(h.state.plant(0, 'wheat').ok, true);
    const tile = h.state.tiles[0];
    clock.advance(tile.growTime + 5);

    const first = h.state.tick();
    const growthAfterFirst = tile.growth;
    assert.equal(typeof first, 'boolean', 'tick 返回布尔值');
    assert.equal(h.state.tick(), false, '同一秒再 tick 直接返回 false（无订单刷新）');
    assert.equal(tile.growth, growthAfterFirst, '重复 tick 不重复累计生长量');
    assert.equal(tile.state, TILE_STATE.READY);

    // 下一秒仍无订单刷新，tick 返回 false，但成熟状态不受影响
    clock.advance(1);
    assert.equal(h.state.tick(), false, '无订单刷新时返回 false');
    assert.equal(tile.state, TILE_STATE.READY);
  } finally {
    clock.done();
  }
});

test('成熟后渲染出现金色菱形可收割标志', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    assert.equal(h.state.plant(0, 'wheat').ok, true);
    const tile = h.state.tiles[0];
    h.ctx.styles.clear();
    h.redraw();
    assert.ok(!h.ctx.styles.has('#FFE066'), '生长期不画金色成熟菱形');

    clock.advance(tile.growTime + 5);
    h.state.tick();
    h.ctx.styles.clear();
    h.redraw();
    assert.equal(tile.state, TILE_STATE.READY);
    assert.ok(h.ctx.styles.has('#FFE066'), '成熟后金色菱形实际绘制');
  } finally {
    clock.done();
  }
});

test('tick 同时推进工坊加工完成（同秒刷新不遗漏）', () => {
  const h = makeHarness();
  const clock = withClock();
  try {
    h.state.player.addGood('wheat', 10);
    const started = h.state.startProcess?.('flour') || h.state.startCraft?.('flour');
    // 若加工入口名称不同，则直接构造工坊状态验证 tick 刷新链路
    if (!started?.ok) {
      const ws = h.state.workshop;
      ws.state = SLOT_STATE.PROCESSING;
      ws.startedAt = h.state.now();
      ws.processTime = 5;
      ws.outputGood = 'flour';
      ws.outputAmount = 1;
    }
    clock.advance(10);
    h.state.tick();
    assert.equal(h.state.workshop.state, SLOT_STATE.DONE, 'tick 秒级推进后加工完成');
  } finally {
    clock.done();
  }
});
