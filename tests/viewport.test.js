/**
 * 画布 / 安全区 / 设计视口 适配测试
 *
 * 运行：node --test tests/*.test.js
 * 覆盖（本次「安全区压缩图片高度」问题回归）：
 *   - 画布物理尺寸严格 = 屏幕尺寸 × pixelRatio，绝不按安全区高度缩小
 *   - resize 用 setTransform 重置倍率，不叠加、不压缩
 *   - 设计视口等比 contain 到安全区：scaleX === scaleY，画面不压扁
 *   - 内容完整落在安全区内（刘海 / 状态栏 / 底部指示条不遮挡）
 *   - 屏幕坐标 ↔ 设计坐标往返一致（渲染与命中共用同一视口）
 *   - 审查所有界面：窗体矩形均落在 400×720 设计域内
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeSafeArea, computeViewport, applyCanvasSize, DESIGN_W, DESIGN_H,
} from '../src/utils/viewport.js';
import RenderSystem from '../src/system/RenderSystem.js';
import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { setSceneShow } from '../src/utils/sceneArt.js';

// v0.29：本文件的既有口径覆盖「完整场景」，显式开启旧场景项（默认已精简为 5 类核心内容）
setSceneShow({ artOther: true, obstacles: true, road: true, water: true, groundDecor: true });

// ============ Node 环境 polyfill ============
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

/** mock canvas：只记录宽高与 style */
function makeCanvas() {
  return { width: 0, height: 0, style: {} };
}

/** mock ctx：记录 setTransform/scale 调用，便于验证倍率是否被叠加 */
function makeCtx() {
  const calls = [];
  return {
    calls,
    setTransform(...args) { calls.push(['setTransform', ...args]); },
    scale(...args) { calls.push(['scale', ...args]); },
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(t) { return { width: String(t).length * 8 }; },
    save() {}, restore() {},
  };
}

/** 让任意绘图 API 调用不报错（RenderSystem 渲染全流程用） */
function withNoop(ctx) {
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => {};
    },
  });
}

// ============ 安全区归一化 ============
test('安全区缺失或非法时回退为整屏', () => {
  assert.deepEqual(normalizeSafeArea(null, 390, 844),
    { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 });
  assert.deepEqual(normalizeSafeArea({ top: 44, width: 0, height: 700 }, 390, 844),
    { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 });
});

test('安全区越界时收敛到屏幕范围内', () => {
  const s = normalizeSafeArea({ left: -10, top: -20, right: 999, bottom: 999, width: 1009, height: 1019 }, 390, 844);
  assert.equal(s.left, 0);
  assert.equal(s.top, 0);
  assert.equal(s.right, 390);
  assert.equal(s.bottom, 844);
  assert.equal(s.width, 390);
  assert.equal(s.height, 844);
});

// ============ 画布尺寸：防压扁的根本保证 ============
test('画布高度按整屏计算，绝不按安全区高度缩小（回归核心 bug）', () => {
  const canvas = makeCanvas();
  const ctx = makeCtx();
  const display = {
    screenWidth: 390, screenHeight: 844, pixelRatio: 3,
    safeArea: { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 },
  };
  applyCanvasSize(canvas, ctx, display);

  assert.equal(canvas.width, 1170, '宽度 = 屏幕宽 × pixelRatio');
  assert.equal(canvas.height, 2532, '高度必须 = 整屏高 × pixelRatio，不能用安全区高度 766');
  assert.equal(canvas.width / canvas.height, display.screenWidth / display.screenHeight,
    '缓冲区宽高比必须等于屏幕宽高比，否则画面会被拉伸压扁');
});

test('resize 使用 setTransform 重置倍率，连续调用不叠加', () => {
  const canvas = makeCanvas();
  const ctx = makeCtx();
  const display = { screenWidth: 375, screenHeight: 667, pixelRatio: 2, safeArea: null };
  applyCanvasSize(canvas, ctx, display);
  applyCanvasSize(canvas, ctx, display);

  const transforms = ctx.calls.filter((c) => c[0] === 'setTransform');
  assert.equal(transforms.length, 2, '每次同步都应重置变换');
  assert.deepEqual(transforms[0], transforms[1], '倍率必须一致，不能逐次叠加导致画面越缩越大');
  assert.deepEqual(transforms[0], ['setTransform', 2, 0, 0, 2, 0, 0]);
});

// ============ 视口映射：等比 + 安全区避让 ============
test('无安全区时视口等比 contain，且上下贴齐屏幕边界', () => {
  const vp = computeViewport(800, 1200, null);
  assert.equal(vp.scale, Math.min(800 / DESIGN_W, 1200 / DESIGN_H));
  assert.ok(Math.abs(vp.offsetX - (800 - DESIGN_W * vp.scale) / 2) < 1e-9);
  assert.equal(vp.offsetY, 0, '顶部贴屏幕顶');
  assert.ok(Math.abs(vp.offsetY + vp.viewH * vp.scale - 1200) < 1e-9, '底部贴屏幕底');
});

test('v0.11 瘦高屏：视口上下贴齐安全区，底部零留白（回归上下各留 32px）', () => {
  // 390×844 刘海屏：安全区 44~810，旧版 contain 居中后视口 76~778，上下各空 32px
  const safe = { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 };
  const vp = computeViewport(390, 844, safe);
  assert.equal(vp.offsetY, safe.top, '视口顶部必须贴安全区顶部');
  assert.ok(Math.abs(vp.offsetY + vp.viewH * vp.scale - safe.bottom) < 1e-9,
    '视口底部必须贴安全区底部');
  assert.ok(vp.viewH > DESIGN_H, '瘦高屏应把剩余高度折算成动态设计高度');
  assert.ok(Math.abs(vp.viewH * vp.scale - safe.height) < 1e-9, 'viewH 换算回屏幕像素应等于安全区高度');
});

test('v0.11 矮宽屏：上下贴齐安全区，左右居中且不越界', () => {
  const safe = { left: 59, top: 0, right: 961, bottom: 480, width: 902, height: 480 };
  const vp = computeViewport(1024, 480, safe);
  assert.equal(vp.offsetY, safe.top);
  assert.ok(Math.abs(vp.offsetY + vp.viewH * vp.scale - safe.bottom) < 1e-9);
  assert.equal(vp.viewH, DESIGN_H, '高度受限时动态高度等于基准设计高度');
  assert.ok(vp.offsetX >= safe.left - 1e-9 && vp.offsetX + DESIGN_W * vp.scale <= safe.right + 1e-9);
});

test('有刘海时设计视口等比缩放，内容完整落在安全区内且不压扁', () => {
  const safe = { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 };
  const vp = computeViewport(390, 844, safe);

  const x0 = vp.offsetX, y0 = vp.offsetY;
  const x1 = x0 + DESIGN_W * vp.scale, y1 = y0 + DESIGN_H * vp.scale;

  assert.ok(y0 >= safe.top - 1e-9, `顶部 ${y0} 不应进入刘海/状态区 (<${safe.top})`);
  assert.ok(y1 <= safe.bottom + 1e-9, `底部 ${y1} 不应进入 Home Indicator 区 (>${safe.bottom})`);
  assert.ok(x0 >= safe.left - 1e-9 && x1 <= safe.right + 1e-9, '左右不越界');
  assert.ok(Math.abs((x1 - x0) / (y1 - y0) - DESIGN_W / DESIGN_H) < 1e-9,
    '内容宽高比必须保持 400:720，scaleX === scaleY');
});

test('左右安全区（横屏/折叠屏）同样避让且等比', () => {
  const safe = { left: 59, top: 0, right: 961, bottom: 480, width: 902, height: 480 };
  const vp = computeViewport(1024, 480, safe);
  const x0 = vp.offsetX, x1 = x0 + DESIGN_W * vp.scale;
  assert.ok(x0 >= safe.left - 1e-9 && x1 <= safe.right + 1e-9, '横向内容不进入左右安全区外');
  assert.ok(Math.abs(vp.scale - Math.min(safe.width / DESIGN_W, safe.height / DESIGN_H)) < 1e-9);
});

// ============ 渲染 / 命中坐标链路 ============
test('RenderSystem 应用安全区后，屏幕坐标 ↔ 设计坐标往返一致', () => {
  const ctx = withNoop(makeCtx());
  const safe = { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 };
  const renderer = new RenderSystem(ctx, 390, 844, safe);

  for (const [sx, sy] of [[195, 422], [40, 100], [350, 780]]) {
    const d = renderer.screenToDesign(sx, sy);
    // 正变换回到屏幕坐标
    const backX = d.x * renderer.scale + renderer.offsetX;
    const backY = d.y * renderer.scale + renderer.offsetY;
    assert.ok(Math.abs(backX - sx) < 1e-6, `X 往返应一致: ${sx}`);
    assert.ok(Math.abs(backY - sy) < 1e-6, `Y 往返应一致: ${sy}`);
  }
});

test('RenderSystem.resize 更新安全区后视口重新计算', () => {
  const ctx = withNoop(makeCtx());
  const renderer = new RenderSystem(ctx, 390, 844, null);
  const before = renderer.scale;

  renderer.resize(390, 844, { left: 0, top: 44, right: 390, bottom: 810, width: 390, height: 766 });
  assert.ok(renderer.scale <= before, '安全区变小后缩放不应变大');
  assert.equal(renderer.safeRect.top, 44, '应记录新的安全区矩形');
});

// ============ 场景化主界面（Hay Day 风格）============
test('场景部件：Demo 预置粮仓/仓库/订单/摊位四入口，建成加工坊后五入口热区达标且不重叠', () => {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const ui = { panel: null, fx: [], time: 0, toast: null };
  const renderer = new RenderSystem(withNoop(makeCtx()), DESIGN_W, DESIGN_H, null);

  // STEP1：初始预置粮仓 + 仓库 + 订单板 + 摊位（加工坊未建，牲畜棚属阶段三）
  renderer.render(state, ui);
  assert.deepEqual(Object.keys(ui._bottomRects).sort(), ['granary', 'inventory', 'orders', 'stall'],
    '初始场景应有粮仓、仓库、订单板、摊位四个入口（商店/好友在左下角系统按钮）');
  assert.ok(ui._systemButtonRects.shop, '商店系统按钮应固定注册');
  assert.ok(ui._systemButtonRects.friends, '好友系统按钮应固定注册在商店右侧');

  // STEP3：商店购买加工坊并落地后入口出现（v0.77 起不再有固定入口）
  state.placedBuildings.push({ uid: 9003, shopId: 'workshop', cx: 300, cy: 580 });
  state.demo.flags.builtWorkshop = true;
  renderer.render(state, ui);
  const rects = ui._bottomRects;
  for (const id of ['granary', 'inventory', 'recipe', 'orders']) {
    assert.ok(rects[id], `场景部件 ${id} 应注册热区`);
    assert.ok(rects[id].w >= 44 && rects[id].h >= 44, `${id} 热区应 ≥44px（D-10）`);
  }
  // 粮仓在仓库右上方，不与横排三建筑同一行，改做两两 AABB 不重叠校验
  const list = Object.values(rects);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.ok(!overlap, `场景入口 ${i}/${j} 不应重叠`);
    }
  }
  // 订单板同时作为历史 _orderPreviewRect 兼容别名
  assert.deepEqual(ui._orderPreviewRect, rects.orders, '订单板应兼容历史订单速览热区引用');
});

test('场景主界面渲染不抛异常（扩展环境/建筑/动态涟漪）', () => {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  // 构造带真实 ellipse/drawImage 特性的 ctx，覆盖场景绘制用到的所有 API
  const ctx = withNoop(makeCtx());
  ctx.ellipse = () => {};
  const renderer = new RenderSystem(ctx, DESIGN_W, DESIGN_H, null);
  const ui = { panel: null, fx: [], time: 3.7, toast: null };
  assert.doesNotThrow(() => renderer.render(state, ui), '场景渲染应无异常');
});

// ============ 审查所有界面：窗体矩形不越出设计域 ============
test('所有弹窗界面窗体矩形均落在 400×720 设计域内', () => {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const panels = ['orders', 'inventory', 'plant', 'recipe', 'ranch', 'build', 'welcome'];

  for (const panel of panels) {
    const ui = { panel, fx: [], time: 0, toast: null };
    const renderer = new RenderSystem(withNoop(makeCtx()), DESIGN_W, DESIGN_H, null);
    renderer.render(state, ui);
    const r = ui._modalRect;
    assert.ok(r, `${panel} 应注册窗体矩形`);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= DESIGN_W && r.y + r.h <= DESIGN_H,
      `${panel} 窗体 ${JSON.stringify(r)} 应完整落在设计域内`);
    // welcome 面板没有「✕ 关闭」热区（靠点窗外 / 继续经营按钮关闭），其余面板都有
    if (panel === 'welcome') {
      const b = ui._welcomeBtn;
      assert.ok(b && b.y >= 0 && b.y + b.h <= DESIGN_H, 'welcome 继续经营按钮不应越界');
    } else {
      const c = ui._modalClose;
      assert.ok(c && c.y >= 0 && c.y + c.h <= DESIGN_H, `${panel} 关闭热区不应越界`);
    }
  }
});
