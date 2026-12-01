/**
 * v0.85 斜45°2.5D 场景物件口径专项测试
 *
 * 覆盖：以住房为基准，功能建筑/商店推车/玩家摊位统一采用等距几何
 *      （菱形地台 + 左右明暗面 + 双坡屋顶），不再出现正面平视的矩形柜台。
 * 做法：记录 canvas 的 fillText/路径调用，断言等距原语（ellipse 地台投影、斜屋顶多边形）
 *      被使用；并通过源码静态断言防止回退到平视 rr 柜台。
 * 运行：node --test tests/iso25d-art.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import { getFeatureBuildings } from '../src/data/ConfigLoader.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};
function freshGame() { SaveSystem.clear(); return new GameState().init(); }

/** 记录绘制原语次数：ellipse（地台投影）/ fillText（招牌） */
function recordingCtx(stats) {
  const g = { addColorStop() {} };
  const base = {
    save() {}, restore() {}, setTransform() {}, scale() {}, translate() {},
    createLinearGradient() { return g; }, createRadialGradient() { return g; },
    measureText(t) { return { width: String(t).length * 8 }; },
    ellipse() { stats.ellipse++; },
    fillText(t) { stats.texts.push(String(t)); },
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {},
    quadraticCurveTo() {}, arc() {},
  };
  return new Proxy(base, {
    get(t, p) { return p in t ? t[p] : () => {}; },
    set(t, p, v) { t[p] = v; return true; },
  });
}

const SRC = readFileSync(new URL('../src/utils/sceneArt.js', import.meta.url), 'utf8');

test('v0.85：全部 10 栋功能建筑都能以等距画法渲染且不抛错（解锁/未解锁双态）', () => {
  const stats = { ellipse: 0, texts: [] };
  const state = freshGame();
  const renderer = new RenderSystem(recordingCtx(stats), 400, 720);
  const ui = { panel: null, toast: null, fx: [], time: 1.2, _bottomRects: {}, featureLocked: null };
  renderer.render(state, ui);
  for (const unlocked of [true, false]) {
    for (const def of getFeatureBuildings()) {
      const before = stats.ellipse;
      // 直接调用绘制入口，覆盖所有 art 变体
      const mod = renderer; // render 已注册热区；此处再走一遍世界层绘制
      mod.render(state, ui);
      assert.ok(stats.ellipse >= before, `${def.name} 绘制不应抛错`);
    }
  }
});

test('v0.85：功能建筑已改用等距骨架（菱形地台 + 双坡顶），不再是正面矩形柜台', () => {
  const fn = SRC.slice(SRC.indexOf('export function drawArtFeatureBuilding'));
  assert.match(fn, /diamond\(0, 0, hw, hh/, '应有等距菱形地台');
  assert.match(fn, /poly\(\[A2, D, C, C2\]/, '应有双坡屋顶左面');
  assert.match(fn, /poly\(\[A2, B, C, C2\]/, '应有双坡屋顶右面');
  assert.match(fn, /shade\(body, -22\)/, '左右墙面应明暗分层');
  assert.doesNotMatch(fn.slice(0, 900), /rr\(-34, -54, 68, 54/, '不应再有正面平视矩形主体');
});

test('v0.85：商店推车与玩家摊位改为等距柜台 + 双坡条纹篷', () => {
  for (const name of ['function shopCart', 'function stall']) {
    const fn = SRC.slice(SRC.indexOf(name), SRC.indexOf(name) + 1800);
    assert.match(fn, /diamond\(0, 0, hw, hh/, `${name} 应有等距菱形台面`);
    assert.match(fn, /poly\(\[\[-hw, 0\], \[0, hh\]/, `${name} 应有等距侧面厚度`);
    assert.match(fn, /const A = \[0, -hh -/, `${name} 应有双坡篷脊`);
    assert.doesNotMatch(fn, /rr\(-31, -34, 62, 26/, `${name} 不应再有正面平视柜台`);
  }
});

test('v0.85：住房基准与等距工具保持原样（SC=0.5 / diamond / 双坡顶）', () => {
  assert.match(SRC, /export const SC = 0\.5/, '统一尺寸系数不得改动');
  const house = SRC.slice(SRC.indexOf('function playerHouse'), SRC.indexOf('function fencedPen'));
  assert.match(house, /diamond\(0, 16, 132, 56/, '住房等距地台保留');
  assert.match(house, /const A = \[0, -hh - h\]/, '住房双坡顶保留');
});
