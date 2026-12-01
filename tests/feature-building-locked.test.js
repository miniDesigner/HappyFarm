/**
 * v0.83 未解锁功能建筑「打开面板 + 面板内锁定态」专项测试
 *
 * 覆盖：未解锁渠道建筑/经营馆打开对应面板但内容区锁定、
 *       「Lv.N 解锁 + 建筑名 + 还差几级」文案、锁定态无业务热区、
 *       关闭面板清除锁定态、达成等级后恢复正常面板。
 * 运行：node --test tests/feature-building-locked.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import { getLevels } from '../src/data/ConfigLoader.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};
function freshGame() { SaveSystem.clear(); return new GameState().init(); }

/** 记录所有 fillText 文案，用于断言锁定态确实画在面板上 */
function makeRecordingCtx(texts) {
  const base = {
    save() {}, restore() {}, setTransform() {}, scale() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
    fillText(t) { texts.push(String(t)); },
  };
  return new Proxy(base, {
    get(t, p) { return p in t ? t[p] : () => {}; },
    set(t, p, v) { t[p] = v; return true; },
  });
}

function harness() {
  const texts = [];
  const state = freshGame();
  const renderer = new RenderSystem(makeRecordingCtx(texts), 400, 720);
  const ui = {
    panel: null, selectedTile: null, toast: null, fx: [], time: 0,
    shopCategory: 'breeding', placement: null, _reposition: null,
    _bottomRects: {}, _plantRects: {}, _orderRects: {}, _movableRects: {},
    _shopItemRects: {}, _shopCategoryRects: {}, _placedBuildingRects: {}, _systemButtonRects: {},
    _modalClose: null, _modalRect: null,
  };
  const input = new InputSystem(state, renderer, ui);
  const redraw = () => { texts.length = 0; renderer.render(state, ui); };
  redraw();
  return { state, renderer, ui, input, redraw, texts };
}
const tapWorld = (h, rect) => {
  const p = h.renderer.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
  h.input.handleTap(p.x, p.y);
};

test('v0.83：未解锁渠道建筑照常开面板，内容区锁定并显示 Lv.N 解锁', () => {
  const h = harness();
  assert.equal(h.state.player.level, 1);
  const rect = h.ui._featureBuildingRects.fbPeddler;
  assert.equal(rect.unlocked, false, '商贩车 6 级解锁，1 级玩家未解锁');

  tapWorld(h, rect);
  assert.equal(h.ui.panel, 'businessSell', '未解锁仍打开对应渠道面板');
  assert.equal(h.ui.businessSellChannel, 'peddler');
  assert.deepEqual(h.ui.featureLocked, {
    id: 'fbPeddler', kind: 'channel', name: '商贩车', icon: '🚚',
    unlockLevel: 6, reason: '需 6 级',
  });
  assert.equal(h.ui.toast, null, '不再用 toast 拦截代替开面板');

  h.redraw();
  assert.ok(h.texts.includes('🔒 Lv.6 解锁'), `缺少解锁等级文案：${h.texts.filter(t => t.includes('Lv.')).join(' | ')}`);
  assert.ok(h.texts.includes('商贩车 尚未解锁'), '显示建筑名 + 尚未解锁');
  assert.ok(h.texts.includes('当前 Lv.1 · 还差 5 级'), '显示当前等级与差距');
  assert.ok(h.texts.some(t => t.includes('提升角色等级后')), '给出解锁指引');
  assert.equal(Object.keys(h.ui._businessSellRects).length, 0, '锁定态不注册任何出售热区');
});

test('v0.83：锁定态面板点内容区不触发出售，关闭后锁定态清空', () => {
  const h = harness();
  tapWorld(h, h.ui._featureBuildingRects.fbPeddler);
  h.redraw();
  // 面板中央点击：锁定态无热区，不应有任何业务反应
  h.input.handleTap(200, 360);
  assert.equal(h.ui.panel, 'businessSell');
  assert.equal(h.ui.featureLocked?.id, 'fbPeddler');
  assert.equal(h.ui.toast, null);

  h.input._closeTopPanel();
  assert.equal(h.ui.panel, null);
  assert.equal(h.ui.featureLocked, null, '关闭面板清除锁定态');
});

test('v0.83：繁华/成就/图鉴馆在锁定态同样渲染专属面板的锁定内容', () => {
  const cases = [
    { panel: 'business', tab: 'prosperity', title: '🏆 农场经营', lock: {
      id: 'fbProsperity', kind: 'prosperity', name: '繁华钟楼', icon: '🏆',
      unlockLevel: 10, reason: '需 10 级',
    }, rects: '_businessRects' },
    { panel: 'business', tab: 'achievements', title: '🏆 农场经营', lock: {
      id: 'fbAchievement', kind: 'achievement', name: '成就馆', icon: '🎖️',
      unlockLevel: 20, reason: '需 20 级',
    }, rects: '_businessRects' },
    { panel: 'business', tab: 'codex', title: '🏆 农场经营', lock: {
      id: 'fbCodex', kind: 'codex', name: '图鉴馆', icon: '📖',
      unlockLevel: 15, reason: '需 15 级',
    }, rects: '_businessRects' },
  ];
  for (const c of cases) {
    const h = harness();
    h.ui.panel = c.panel;
    h.ui.businessTab = c.tab;
    h.ui.featureLocked = c.lock;
    h.redraw();
    assert.ok(h.texts.includes(c.title), `${c.lock.name} 面板标题保留`);
    assert.ok(h.texts.includes(`🔒 Lv.${c.lock.unlockLevel} 解锁`), `${c.lock.name} 显示解锁等级`);
    assert.ok(h.texts.includes(`${c.lock.name} 尚未解锁`), `${c.lock.name} 显示建筑名`);
    assert.equal(Object.keys(h.ui[c.rects]).length, 0, `${c.lock.name} 锁定态无业务热区`);
  }
});

test('v0.83：邮报亭锁定态不拉数据，面板内无邮报热区', () => {
  const h = harness();
  const rect = h.ui._featureBuildingRects.fbPost;
  // 邮报亭配置 1 级，正常态不应锁定
  assert.equal(rect.unlocked, true);
  tapWorld(h, rect);
  assert.equal(h.ui.featureLocked, null, '1 级玩家打开邮报亭为正常态');
  assert.equal(h.ui.panel, 'newspaper');

  // 人为构造邮报亭锁定态（例如未来上调门槛），验证面板渲染与热区隔离
  const h2 = harness();
  h2.ui.panel = 'newspaper';
  h2.ui.featureLocked = {
    id: 'fbPost', kind: 'newspaper', name: '邮报亭', icon: '🗞️',
    unlockLevel: 8, reason: '需 8 级',
  };
  h2.redraw();
  assert.ok(h2.texts.includes('🔒 Lv.8 解锁'));
  assert.equal(Object.keys(h2.ui._newspaperRects).length, 0, '锁定态不注册邮报条目热区');
  assert.equal(h2.ui._newspaperPageNextRect, null);
});

test('v0.83：达到解锁等级后建筑解锁，面板恢复正常态且无锁定文案', () => {
  const h = harness();
  // 等级由 totalExp 派生（只读 getter），走真实升级接口而非直接赋值。
  // 选集市棚（12 级、无前置建筑），避免双门槛渠道干扰「纯等级解锁」口径。
  const exp12 = getLevels().find(l => l.level === 12).expNeeded;
  h.state.player.addExp(exp12 - h.state.player.totalExp);
  assert.equal(h.state.player.level, 12);
  h.redraw();
  const rect = h.ui._featureBuildingRects.fbMarket;
  assert.equal(rect.unlocked, true, '12 级后集市棚解锁');

  tapWorld(h, rect);
  assert.equal(h.ui.panel, 'businessSell');
  assert.equal(h.ui.featureLocked, null, '解锁后无锁定态');
  h.redraw();
  assert.ok(!h.texts.some(t => t.includes('尚未解锁')), '正常面板不显示锁定文案');
});
