/**
 * v0.40 顶部资源框等级胶囊专项测试
 *
 * 覆盖：
 *  1. 资源框显示等级数值、徽章底图图标与金币/钻石，布局不重叠
 *  2. 经验进度随累计经验增长，升级后按新等级重新计进度
 *  3. 满级时进度条封顶，不留空槽
 *  4. 顶部数据与 state.getLevelInfo() / player.totalExp 同源
 *
 * 运行：node --test tests/topbar-level.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getLevels } from '../src/data/ConfigLoader.js';

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** 记录 fillText 与 roundRectPath 的填充矩形，用于断言等级胶囊内容 */
function createRecordingCtx() {
  const texts = [];
  const fills = [];
  let path = null;
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === 'fillText') return (t, x, y) => texts.push({ text: String(t), x, y });
      if (prop === 'beginPath') return () => { path = { x: null, y: null, maxX: null }; };
      if (prop === 'moveTo') return (x, y) => {
        if (path) { path.x = x; path.y = y; path.maxX = x; }
      };
      if (prop === 'lineTo') return (x) => {
        if (path) path.maxX = Math.max(path.maxX ?? x, x);
      };
      if (prop === 'fill') return () => {
        if (path && path.x !== null) {
          fills.push({ style: ctx.fillStyle, x: path.x, y: path.y, w: (path.maxX ?? path.x) - path.x });
        }
      };
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return { ctx, texts, fills };
}

function makeHarness() {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const rec = createRecordingCtx();
  const renderer = new RenderSystem(rec.ctx, 400, 720);
  const draw = () => {
    rec.texts.length = 0;
    rec.fills.length = 0;
    renderer._drawTopBar(rec.ctx, state);
  };
  draw();
  return { state, renderer, rec, draw };
}

const textsOf = (rec) => rec.texts.map(t => t.text);
const expBars = (rec) => rec.fills.filter(f => f.y === 38 && f.style === '#7A8B69');

/* ==================== 等级胶囊内容 ==================== */

test('资源框显示等级数值与徽章图标，金币钻石仍在原位右侧', () => {
  const h = makeHarness();
  const labels = textsOf(h.rec);
  assert.ok(labels.includes('Lv.1'), '显示当前等级数值');
  assert.ok(labels.includes('🌾'), '显示徽章底图图标');
  assert.ok(labels.includes('🪙') && labels.includes('💎'), '金币与钻石未被挤掉');

  // 等级胶囊 18..122、金币 130..198、钻石 206..274，互不重叠
  const badge = h.rec.fills.find(f => f.y === 22 && f.style === '#FFF4DC');
  const gold = h.rec.fills.find(f => f.y === 22 && f.style === '#FFF8E7' && f.x < 200);
  const diamond = h.rec.fills.find(f => f.y === 22 && f.style === '#FFF8E7' && f.x > 200);
  assert.ok(badge && gold && diamond, '三个胶囊底图均已绘制');
  assert.ok(badge.x + badge.w <= gold.x, '等级胶囊不与金币胶囊重叠');
  assert.ok(gold.x + gold.w <= diamond.x, '金币胶囊不与钻石胶囊重叠');
});

test('经验进度随累计经验增长，升级后按新等级重新计算', () => {
  const h = makeHarness();
  assert.equal(expBars(h.rec).length, 0, '0 经验时不画前景进度条');

  h.state.player.addExp(15); // Lv1: 0/30 → 15/30
  h.draw();
  const half = expBars(h.rec)[0];
  assert.ok(half, '有经验后画出前景进度条');
  assert.ok(half.w > 0, '前景条宽度为正');

  h.state.player.addExp(10); // 25/30，比半程更满
  h.draw();
  const far = expBars(h.rec)[0];
  assert.ok(far.w > half.w, '经验增加时进度条变长');

  h.state.player.addExp(5); // 跨 30 → Lv2，进度归零重算
  h.draw();
  assert.ok(textsOf(h.rec).includes('Lv.2'), '升级后等级数值更新');
  assert.equal(expBars(h.rec).length, 0, '刚升级时本级进度归零');
});

test('满级时经验进度条封顶，不留空槽', () => {
  const h = makeHarness();
  // v0.78：等级上限 5→60，满级门槛从 LEVELS 动态读取，不再写死 400 exp
  const maxExp = getLevels().at(-1).expNeeded;
  h.state.player.addExp(maxExp);
  h.draw();
  const info = h.state.getLevelInfo();
  assert.equal(info.next, null, '已达满级');
  assert.ok(textsOf(h.rec).includes(`Lv.${info.level}`), '显示满级数值');
  const full = expBars(h.rec)[0];
  assert.ok(full, '满级仍绘制前景条');
  assert.ok(full.w >= 50, '满级进度条接近整条宽度');
});

test('顶部等级数值与玩家等级数据源一致', () => {
  const h = makeHarness();
  assert.ok(textsOf(h.rec).includes(`Lv.${h.state.getLevelInfo().level}`));
  h.state.player.addExp(35);
  h.draw();
  assert.equal(h.state.player.level, 2);
  assert.ok(textsOf(h.rec).includes('Lv.2'), '经验变化后顶部数值同步更新');
});
