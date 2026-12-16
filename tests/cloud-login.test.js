/**
 * v0.86 微信登录链路专项测试
 *
 * 守住：① 默认环境 init 不传 env；② wx.login 只建登录态、身份取云端；
 * ③ 本地缓存 24h 复用；④ 并发登录只走一次云函数；⑤ 全链路失败自动降级 local；
 * ⑥ Game.start 异步登录不阻塞首帧；⑦ hfLogin 云函数服务端 OPENID 口径。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import AuthService from '../src/services/AuthService.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

/** 模拟 wx 环境：storage + cloud + login */
function mockWx({ callResult = null, initThrows = false, loginOk = true } = {}) {
  const store = new Map();
  const calls = [];
  const inits = [];
  let loginCount = 0;
  globalThis.wx = {
    getStorageSync: (k) => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: (k) => store.delete(k),
    login: ({ success, fail }) => {
      loginCount += 1;
      if (loginOk) success({ code: 'fake-code' });
      else fail(new Error('login failed'));
    },
    cloud: {
      DYNAMIC_CURRENT_ENV: 'DYNAMIC_CURRENT_ENV',
      init: (arg) => {
        inits.push(arg);
        if (initThrows) throw new Error('init failed');
      },
      // 微信 wx.cloud.callFunction 是回调式 API：成功走 success，失败走 fail
      callFunction: (arg) => {
        calls.push(arg);
        if (callResult instanceof Error) {
          if (arg.fail) arg.fail(callResult);
          return;
        }
        if (arg.success) arg.success({ result: callResult });
      },
    },
  };
  return { store, calls, inits, getLoginCount: () => loginCount };
}

function setup() {
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  cloudCfg.enabled = true;
  cloudCfg.env = '';
  AuthService.reset();
  AuthService.clearCache();
  return {
    cloudCfg,
    restore: () => {
      cloudCfg.enabled = saved.enabled;
      cloudCfg.env = saved.env;
      AuthService.reset();
      AuthService.clearCache();
      delete globalThis.wx;
    },
  };
}

test('v0.92：云端登录成功——只落派生 accountId，openid/unionId 不进本地缓存', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, accountId: 'acc_o_ABC123', uid: 'acc_o_ABC123', playerId: 'wx_acc_o_ABC123',
    openid: 'o_ABC123', unionid: 'u_1', isNew: true,
    profile: { nickName: '农场主', avatar: '🌾', level: 3, title: '熟练农场主' },
  } });
  try {
    const r = await AuthService.login();
    assert.equal(r.source, 'cloud');
    assert.equal(r.accountId, 'acc_o_ABC123');
    assert.equal(r.playerId, 'wx_acc_o_ABC123');
    assert.equal(r.isNew, true);
    assert.equal(m.inits.length, 1);
    assert.equal(m.inits[0].env, wx.cloud.DYNAMIC_CURRENT_ENV, 'env 须走 DYNAMIC_CURRENT_ENV');
    assert.equal(m.getLoginCount(), 1, '应调用 wx.login 建立登录态');
    assert.equal(m.calls[0].name, 'hfLogin');
    assert.equal(m.calls[0].data.action, 'login');
    assert.ok(!('openid' in m.calls[0].data), '不得把客户端 openid 传给云端');
    const cached = JSON.parse(m.store.get('happyfarm_identity_v1'));
    assert.equal(cached.accountId, 'acc_o_ABC123');
    assert.ok(!('openid' in cached), 'openid 禁止落盘');
    assert.ok(!('unionid' in cached), 'unionId 禁止落盘');
    assert.ok(!('appid' in cached), 'appid 禁止落盘');
    assert.equal(m.store.get('happyfarm_openid_v1'), undefined, '旧明文 openid 键不得复现');
    assert.equal(AuthService.getStatus().hasOpenId, true, 'openid 仅存在于内存供一次性绑定');
  } finally { env.restore(); }
});

test('v0.92：旧版云函数未返回 accountId 时本地现场派生，仍不落盘 openid', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, openid: 'o_LEGACY', profile: { nickName: 'N', avatar: '🌾', level: 1, title: 'T' },
  } });
  try {
    const r = await AuthService.login();
    assert.equal(r.accountId, 'acc_o_LEGACY');
    assert.equal(r.playerId, 'wx_acc_o_LEGACY');
    const cached = JSON.parse(m.store.get('happyfarm_identity_v1'));
    assert.ok(!('openid' in cached), '兼容路径同样不得落盘 openid');
  } finally { env.restore(); }
});

test('v0.92：本地缓存 24h 复用——二次登录不再调云函数', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, accountId: 'acc_o_CACHED', uid: 'acc_o_CACHED', playerId: 'wx_acc_o_CACHED',
    openid: 'o_CACHED',
    profile: { nickName: '缓存玩家', avatar: '🌱', level: 2, title: '新农夫' },
  } });
  try {
    const first = await AuthService.login();
    assert.equal(first.source, 'cloud');
    const loginAfterFirst = m.getLoginCount(); // =1，第一次建立了登录态
    AuthService.reset(); // 模拟重启：清空内存，本地缓存仍在
    const second = await AuthService.login();
    assert.equal(second.accountId, 'acc_o_CACHED');
    assert.equal(second.openid, undefined, '缓存命中不再暴露 openid');
    assert.equal(m.calls.length, 1, '缓存命中不应重复调云函数');
    assert.equal(m.getLoginCount(), loginAfterFirst, '缓存命中不应重复 wx.login');
  } finally { env.restore(); }
});

test('v0.92：并发登录共享同一个 Promise，只走一次云函数', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, accountId: 'acc_o_ONCE', uid: 'acc_o_ONCE', playerId: 'wx_acc_o_ONCE', openid: 'o_ONCE',
    profile: { nickName: '并发玩家', avatar: '🌱', level: 1, title: '新农夫' },
  } });
  try {
    const [a, b, c] = await Promise.all([AuthService.login(), AuthService.login(), AuthService.login()]);
    assert.equal(a.accountId, 'acc_o_ONCE');
    assert.equal(b.accountId, a.accountId);
    assert.equal(c.accountId, a.accountId);
    assert.equal(m.calls.length, 1, '三次并发只应调用一次云函数');
  } finally { env.restore(); }
});

test('v0.92：云函数未部署 / 返回失败 → 降级游客身份 u_，稳定不抛错', async () => {
  const env = setup();
  const m = mockWx({ callResult: new Error('hfLogin 未部署') });
  try {
    const r = await AuthService.login();
    assert.equal(r.source, 'local');
    assert.match(r.accountId, /^u_\d+_[a-z0-9]+$/, '游客 uid 带 u_ 前缀，不带 wx_');
    assert.equal(r.playerId, '', '游客不写埋点身份');
    assert.ok(m.store.get('happyfarm_local_uid_v1'), '游客 uid 落缓存保持稳定');
    assert.equal(m.store.get('happyfarm_openid_v1'), undefined, '游客身份不得占用 openid 键');
    assert.equal(AuthService.getStatus().source, 'local');
  } finally { env.restore(); }
});

test('v0.86：无 wx API（浏览器预览）→ 直接 local，不发任何云请求', async () => {
  const env = setup();
  try {
    const r = await AuthService.login();
    assert.equal(r.source, 'local');
    assert.equal(AuthService.hasCloudApi(), false);
    assert.equal(AuthService.getStatus().initialized, false);
  } finally { env.restore(); }
});

test('v0.86：cloud.enabled=false 时彻底走本地，wx.cloud.init 不被调用', async () => {
  const env = setup();
  const m = mockWx({ callResult: { ok: true, openid: 'o_SHOULD_NOT' } });
  try {
    env.cloudCfg.enabled = false;
    const r = await AuthService.login();
    assert.equal(r.source, 'local');
    assert.equal(m.inits.length, 0);
    assert.equal(m.calls.length, 0);
  } finally { env.restore(); }
});

test('v0.86：syncProfile 仅同步展示字段，local 身份跳过', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, openid: 'o_SYNC',
    profile: { nickName: 'N', avatar: '🌾', level: 1, title: 'T' },
  } });
  try {
    await AuthService.login();
    await AuthService.syncProfile({ nickName: '新昵称', avatar: '🌻', level: 12, title: '农场达人' });
    assert.equal(m.calls.length, 2);
    assert.equal(m.calls[1].data.action, 'sync');
    assert.equal(m.calls[1].data.nickName, '新昵称');
    assert.equal(m.calls[1].data.level, 12);
    assert.ok(!('openid' in m.calls[1].data), '同步请求不得携带 openid');

    AuthService.clearCache();
    AuthService.reset();
    await AuthService.syncProfile({ nickName: 'x' });
    assert.equal(m.calls.length, 2, 'local 身份不应触发 sync');
  } finally { env.restore(); }
});

test('v0.92：hfLogin 云函数服务端鉴权 + acc_/wx_acc_ 三层身份口径', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  assert.ok(src.includes('cloud.DYNAMIC_CURRENT_ENV'));
  assert.ok(src.includes('cloud.getWXContext()'));
  assert.ok(src.includes('const openid = ctx.OPENID'));
  assert.ok(src.includes("action === 'login'"));
  assert.ok(src.includes("action === 'sync'"));
  assert.ok(src.includes("action === 'logout'"));
  assert.ok(!src.includes('event.openid'), '云函数不得读取客户端 openid');
  assert.ok(src.includes("'acc_' + openid"), '云档主键须 acc_<openid>');
  assert.ok(src.includes("'wx_acc_' + openid"), '埋点身份须 wx_acc_<openid>');
  assert.ok(src.includes('conflict: true'), 'save 须支持 version 冲突返回');
  assert.ok(!src.includes('unionid: ctx.UNIONID'), 'unionId 不得回传客户端');
  const analytics = read('cloudfunctions/hfAnalytics/index.js');
  assert.ok(analytics.includes("'wx_acc_' + OPENID"), '埋点落库须 wx_acc_ 前缀');
  assert.ok(!/^\s*openid:/m.test(analytics), 'hf_events 不得写原始 openid');
  const pkg = JSON.parse(read('cloudfunctions/hfLogin/package.json'));
  assert.equal(pkg.main, 'index.js');
  assert.ok(pkg.dependencies['wx-server-sdk']);
});

test('v0.86：Game 启动期异步登录不阻塞首帧', async () => {
  const env = setup();
  const m = mockWx({ callResult: {
    ok: true, accountId: 'acc_o_BOOT', uid: 'acc_o_BOOT', playerId: 'wx_acc_o_BOOT', openid: 'o_BOOT',
    profile: { nickName: 'N', avatar: '🌾', level: 1, title: 'T' },
  } });
  try {
    const { default: Game } = await import('../src/game/Game.js');
    const g = Object.create(Game.prototype);
    g.state = { player: { level: 5 } };
    g.identity = null;
    g._initAuth();
    assert.equal(g.identity, null, '登录后异步填充，调用瞬间仍为 null（不阻塞）');
    await new Promise(r => setTimeout(r, 0));
    assert.equal(g.identity?.accountId, 'acc_o_BOOT');
    assert.equal(m.calls.length, 2, '一次 login + 一次 sync');
    assert.equal(m.calls[0].data.action, 'login');
    assert.equal(m.calls[1].data.action, 'sync');
    assert.equal(m.calls[1].data.level, 5, '同步当前玩家等级');
  } finally { env.restore(); }
});
