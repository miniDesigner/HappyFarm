/**
 * 遗留项闭环专项测试：游戏名统一 / 游戏内合规入口 / 实名引导 / 云环境对齐
 *
 * 守住：
 *  1. 运行时名称与申报名称一致（真心农场），历史代号只留在文档/资产文件名；
 *  2. 用户协议 / 隐私政策 / 实名引导三页文案存在且与代码实际一致；
 *  3. 适龄弹窗与玩家住房面板都注册合规入口，热区与绘制同源、返回来源面板；
 *  4. wx.cloud.init 环境优先用配置 envId，否则用官方 DYNAMIC_CURRENT_ENV，
 *     AuthService 与 FriendService 口径一致，避免换机器串档。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import GameState from '../src/game/GameState.js';
import AuthService from '../src/services/AuthService.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';
import {
  LEGAL_DOCS, LEGAL_TABS,
} from '../src/services/ComplianceService.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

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

/* ==================== 1. 游戏名统一 ==================== */

test('运行时配置中的游戏名为真心农场', () => {
  assert.equal(getGameConfig().name, '真心农场');
  assert.equal(read('src/data/configs.js').includes("name: '真心农场'"), true);
});

test('入口 / 预览 / 项目配置 / 云函数描述不再写欢乐农场', () => {
  const files = [
    'game.js', 'preview/index.html', 'preview/wx-shim.js', 'project.config.json',
    'cloudfunctions/hfAnalytics/package.json', 'cloudfunctions/hfSocial/package.json',
  ];
  files.forEach((f) => {
    assert.equal(read(f).includes('欢乐农场'), false, `${f} 仍残留旧游戏名`);
  });
  assert.ok(read('preview/index.html').includes('真心农场'));
});

/* ==================== 2. 合规文案 ==================== */

test('合规入口提供用户协议 / 隐私政策 / 实名引导三页', () => {
  assert.deepEqual(LEGAL_TABS, ['agreement', 'privacy', 'realname']);
  LEGAL_TABS.forEach((key) => {
    assert.ok(LEGAL_DOCS[key], `缺少 ${key} 文案`);
    assert.ok(LEGAL_DOCS[key].lines.length > 3);
  });
});

test('实名引导如实写明平台统一实名，不承诺自行收集身份信息', () => {
  const text = LEGAL_DOCS.realname.lines.join('');
  assert.ok(text.includes('腾讯健康系统'));
  assert.ok(text.includes('微信平台统一执行'));
  assert.ok(text.includes('不自行收集'));
  assert.equal(text.includes('身份证号填'), false);
});

test('隐私政策文案覆盖 openid / 头像昵称 / 云存档 / 好友关系链 / 埋点', () => {
  const text = LEGAL_DOCS.privacy.lines.join('');
  ['OPENID', '头像昵称', '云开发', '开放数据域', 'hfAnalytics'].forEach((kw) => {
    assert.ok(text.includes(kw), `隐私政策缺少 ${kw} 披露`);
  });
});

/* ==================== 3. 合规入口热区与返回路径 ==================== */

test('适龄弹窗注册实名引导热区，与确认按钮不重叠', () => {
  const r = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {};
  r._drawAgeConfirm(createMockCtx(), ui);
  const a = ui._ageRealNameRect;
  const b = ui._ageConfirmRect;
  assert.ok(a && b, '两个按钮热区都必须注册');
  assert.ok(a.y + a.h < b.y, '实名引导按钮应在确认按钮上方且不重叠');
});

test('从适龄弹窗点实名引导进入说明页，关闭后回到适龄弹窗', () => {
  const state = new GameState().init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    ageConfirm: true, panel: null, legalTab: null, _legalReturnPanel: null,
    _ageRealNameRect: { x: 82, y: 400, w: 236, h: 34 },
    _ageConfirmRect: { x: 82, y: 500, w: 236, h: 42 },
  };
  const input = new InputSystem(state, renderer, ui);
  input.handleTap(200, 417);
  assert.equal(ui.panel, 'legal');
  assert.equal(ui.legalTab, 'realname');
  assert.equal(ui.ageConfirm, true, '适龄弹窗应保持待确认状态');

  ui._legalClose = { x: 150, y: 600, w: 100, h: 32 };
  input.handleTap(200, 616);
  assert.equal(ui.panel, null, '关闭后回到来源面板');
  assert.equal(ui.ageConfirm, true);
});

test('合规面板 Tab 可切换，遮罩点击关闭并返回来源面板', () => {
  const state = new GameState().init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    ageConfirm: false, panel: 'legal', legalTab: 'agreement',
    _legalReturnPanel: 'player',
    _legalTabRects: {
      privacy: { x: 20, y: 100, w: 100, h: 30 },
    },
    _legalRect: { x: 10, y: 90, w: 380, h: 500 },
    _legalClose: { x: 150, y: 600, w: 100, h: 32 },
  };
  const input = new InputSystem(state, renderer, ui);
  input.handleTap(70, 115);
  assert.equal(ui.legalTab, 'privacy');
  input.handleTap(5, 5);
  assert.equal(ui.panel, 'player');
  assert.equal(ui._legalReturnPanel, null);
});

test('玩家住房面板注册合规入口，点击进入用户协议', () => {
  const state = new GameState().init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = { panel: 'player', legalTab: null };
  rDrawPlayer(renderer, state, ui);
  assert.ok(ui._playerLegalRect, '玩家面板必须注册合规入口热区');
  const input = new InputSystem(state, renderer, ui);
  input.handleTap(ui._playerLegalRect.x + 5, ui._playerLegalRect.y + 5);
  assert.equal(ui.panel, 'legal');
  assert.equal(ui.legalTab, 'agreement');
});

function rDrawPlayer(renderer, state, ui) {
  renderer._drawPlayerPanel(createMockCtx(), state, ui);
}

test('合规面板绘制不抛错（含三页切换）', () => {
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  for (const tab of LEGAL_TABS) {
    const ui = { panel: 'legal', legalTab: tab };
    assert.doesNotThrow(() => renderer._drawLegalPanel(createMockCtx(), ui));
    assert.ok(ui._legalRect);
  }
});

/* ==================== 4. 云环境对齐 ==================== */

test('AuthService 在未配置 envId 时使用 DYNAMIC_CURRENT_ENV', () => {
  const cfg = getGameConfig().social.cloud;
  const savedEnv = cfg.env;
  const initCalls = [];
  const prevWx = globalThis.wx;
  cfg.env = '';
  globalThis.wx = {
    cloud: {
      DYNAMIC_CURRENT_ENV: 'DYNAMIC_CURRENT_ENV',
      init: (opts) => initCalls.push(opts),
      callFunction: () => {},
    },
    getStorageSync: () => '',
    setStorageSync: () => {},
  };
  try {
    AuthService.reset();
    assert.equal(AuthService.ensureCloud(), true);
    assert.equal(initCalls.length, 1);
    assert.equal(initCalls[0].env, 'DYNAMIC_CURRENT_ENV');
    assert.equal(initCalls[0].traceUser, true);
  } finally {
    AuthService.reset();
    cfg.env = savedEnv;
    if (prevWx === undefined) delete globalThis.wx;
    else globalThis.wx = prevWx;
  }
});

test('配置了正式 envId 时客户端与好友服务都使用它', () => {
  const cfg = getGameConfig().social.cloud;
  const savedEnv = cfg.env;
  const initCalls = [];
  const prevWx = globalThis.wx;
  cfg.env = 'prod-env-id';
  globalThis.wx = {
    cloud: {
      DYNAMIC_CURRENT_ENV: 'DYNAMIC_CURRENT_ENV',
      init: (opts) => initCalls.push(opts),
      callFunction: () => {},
    },
    getStorageSync: () => '',
    setStorageSync: () => {},
  };
  try {
    AuthService.reset();
    assert.equal(AuthService.ensureCloud(), true);
    assert.equal(initCalls[0].env, 'prod-env-id');
  } finally {
    AuthService.reset();
    cfg.env = savedEnv;
    if (prevWx === undefined) delete globalThis.wx;
    else globalThis.wx = prevWx;
  }

  const friendSrc = read('src/services/FriendService.js');
  assert.ok(friendSrc.includes('wx.cloud.DYNAMIC_CURRENT_ENV'), '好友服务需与登录服务同口径');
  assert.ok(/cfg\.cloud\.env\)\s+initOptions\.env/.test(friendSrc) || friendSrc.includes('initOptions.env = cfg.cloud.env'));
});
