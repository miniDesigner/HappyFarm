/**
 * v0.89 启动 Loading + 微信账号升级专项测试
 *
 * 守住：
 *  1. Loading 首帧不依赖 GameState（state.init 之前就能画）；
 *  2. Loading 阶段吞掉一切点击，不误触场景；
 *  3. 启动即授权走 wx.requirePrivacyAuthorize + wx.getUserInfo，过滤微信默认资料；
 *  4. 玩家拒绝 / API 缺失 / 无微信环境全部静默降级，不阻塞游戏；
 *  5. 游客账号在拿到真实微信资料后经 hfLogin 升级为微信账号，旧游客 uid 留作 legacyUid；
 *  6. 云登录失败时还原游客缓存，避免身份漂移。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import GameState from '../src/game/GameState.js';
import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import SaveSystem from '../src/system/SaveSystem.js';
import WxProfileService from '../src/services/WxProfileService.js';
import AuthService from '../src/services/AuthService.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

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

function withWx(mock, fn) {
  const had = typeof globalThis.wx !== 'undefined';
  const prev = globalThis.wx;
  globalThis.wx = mock;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      WxProfileService.reset();
      AuthService.reset();
      AuthService.clearCache();
      if (had) globalThis.wx = prev;
      else delete globalThis.wx;
    });
}

function enableCloud() {
  const c = getGameConfig().social.cloud;
  const saved = { enabled: c.enabled, env: c.env };
  c.enabled = true;
  c.env = '';
  return () => { c.enabled = saved.enabled; c.env = saved.env; };
}

/* ==================== 1. Loading 首帧与输入屏蔽 ==================== */

test('v0.89 Loading 首帧不依赖 GameState，state 未初始化也能绘制', () => {
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  assert.doesNotThrow(() => renderer.drawLoading({ text: '正在进入农场…', progress: 0.06 }));
  assert.doesNotThrow(() => renderer.render({}, { loading: { progress: 0.88 } }));
});

test('v0.89 Loading 阶段吞掉点击，不误触场景与面板', () => {
  SaveSystem.clear();
  const state = new GameState().init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = { loading: { progress: 0.5 }, panel: null, toast: null };
  const input = new InputSystem(state, renderer, ui);
  input._dispatch = () => { throw new Error('Loading 期间不应派发点击'); };
  assert.doesNotThrow(() => input.handleTap(120, 240));
});

/* ==================== 2. 启动即授权主路径 ==================== */

function profileWx({ authorized = false, privacyOk = true, userInfo = null,
  hasPrivacyApi = true, hasGetUserInfo = true } = {}) {
  const calls = [];
  const mock = {
    getStorageSync: () => '',
    setStorageSync: () => {},
    removeStorageSync: () => {},
    getSetting: ({ success }) => success({ authSetting: { 'scope.userInfo': authorized } }),
  };
  if (hasGetUserInfo) {
    mock.getUserInfo = ({ success, fail }) => {
      calls.push('getUserInfo');
      if (userInfo) success({ userInfo });
      else fail(new Error('getUserInfo denied'));
    };
  }
  if (hasPrivacyApi) {
    mock.requirePrivacyAuthorize = ({ success, fail }) => {
      calls.push('privacy');
      if (privacyOk) success();
      else fail(new Error('privacy denied'));
    };
  }
  return { mock, calls };
}

const REAL_PROFILE = {
  nickName: '小农夫',
  avatarUrl: 'https://thirdwx.qlogo.cn/mmopen/fake-avatar',
  gender: 1,
};

test('v0.89 未授权：先拉系统隐私弹窗，同意后静默取真实头像昵称', async () => {
  const { mock, calls } = profileWx({ userInfo: REAL_PROFILE });
  await withWx(mock, async () => {
    const p = await WxProfileService.autoFetchProfile();
    assert.equal(p?.nickName, '小农夫');
    assert.ok(p?.avatarUrl);
    assert.deepEqual(calls, ['privacy', 'getUserInfo'], '授权与取资料顺序正确');
    assert.equal(WxProfileService.hasProfile(), true);
  });
});

test('v0.89 已授权：不弹隐私窗，直接刷新资料', async () => {
  const { mock, calls } = profileWx({ authorized: true, userInfo: REAL_PROFILE });
  await withWx(mock, async () => {
    const p = await WxProfileService.autoFetchProfile();
    assert.equal(p?.nickName, '小农夫');
    assert.deepEqual(calls, ['getUserInfo'], '已授权不应重复弹窗');
  });
});

test('v0.89 玩家拒绝隐私弹窗：不取资料，静默降级', async () => {
  const { mock, calls } = profileWx({ privacyOk: false, userInfo: REAL_PROFILE });
  await withWx(mock, async () => {
    const p = await WxProfileService.autoFetchProfile();
    assert.equal(p, null);
    assert.deepEqual(calls, ['privacy'], '拒绝后不得调用 getUserInfo');
  });
});

test('v0.89 微信默认资料「微信用户」不得当作授权成功', async () => {
  const { mock } = profileWx({
    userInfo: { nickName: '微信用户', avatarUrl: 'https://thirdwx.qlogo.cn/default' },
  });
  await withWx(mock, async () => {
    const p = await WxProfileService.autoFetchProfile();
    assert.equal(p, null, '默认灰头像昵称必须过滤');
  });
});

test('v0.89 无微信环境：自动授权安全降级为 null', async () => {
  delete globalThis.wx;
  assert.equal(await WxProfileService.autoFetchProfile(), null);
});

/* ==================== 3. 游客账号 → 微信账号 ==================== */

function cloudUpgradeWx({ cloudSucceeds = true } = {}) {
  const store = new Map();
  let loginCalls = 0;
  const actions = [];
  const mock = {
    getStorageSync: (k) => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: (k) => store.delete(k),
    login: ({ success }) => { loginCalls += 1; success({ code: 'fake' }); },
    cloud: {
      init: () => {},
      // 第一次 login 走云失败 → 游客身份；第二次（升级重登）才返回 openid
      callFunction: ({ data, success }) => {
        actions.push(data.action);
        if (data.action === 'login' && cloudSucceeds && loginCalls >= 2) {
          success({ result: {
            ok: true, accountId: 'acc_o_WX123', uid: 'acc_o_WX123',
            playerId: 'wx_acc_o_WX123', openid: 'o_WX123',
            profile: { title: '新农夫' },
          } });
        } else {
          success({ result: null });
        }
      },
    },
  };
  return { mock, store, actions, getLoginCalls: () => loginCalls };
}

test('v0.89 游客账号升级为微信账号，旧游客 uid 留作 legacyUid', async () => {
  const restoreCfg = enableCloud();
  const { mock, actions } = cloudUpgradeWx({ cloudSucceeds: true });
  await withWx(mock, async () => {
    const guest = await AuthService.login();
    assert.equal(guest.source, 'local', '首次云函数不可用 → 游客身份');

    const up = await AuthService.upgradeGuestToWechat();
    assert.equal(up?.source, 'cloud', '升级后绑定微信账号');
    assert.equal(up.accountId, 'acc_o_WX123');
    assert.equal(up.playerId, 'wx_acc_o_WX123');
    assert.equal(up.legacyUid, guest.accountId, '旧游客 u_ uid 必须保留');
    assert.deepEqual(actions, ['login', 'login'], '清缓存后重新走云登录');

    const again = await AuthService.upgradeGuestToWechat();
    assert.equal(again.accountId, 'acc_o_WX123', '重复调用幂等');
  });
  restoreCfg();
});

test('v0.89 升级失败还原游客缓存，不发生身份漂移', async () => {
  const restoreCfg = enableCloud();
  const { mock } = cloudUpgradeWx({ cloudSucceeds: false });
  await withWx(mock, async () => {
    const guest = await AuthService.login();
    const up = await AuthService.upgradeGuestToWechat();
    assert.equal(up, null);
    // 游客身份只写 u_ uid，不占 openid 键
    assert.equal(mock.getStorageSync('happyfarm_local_uid_v1'), guest.accountId, '游客 uid 应写回本地');
    assert.equal(mock.getStorageSync('happyfarm_openid_v1'), '', '游客身份不写 openid 键');
    assert.equal(AuthService.getStatus().source, 'local', '身份保持游客态');
  });
  restoreCfg();
});

test('v0.89 无云能力时游客账号不升级', async () => {
  const restoreCfg = enableCloud();
  delete globalThis.wx;
  // 无 wx 时 AuthService 不会写云缓存，登录保持 local
  const r = await AuthService.login();
  assert.equal(r.source, 'local');
  assert.equal(await AuthService.upgradeGuestToWechat(), null);
  restoreCfg();
});
