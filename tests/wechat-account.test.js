/**
 * v0.88 微信账号 / 微信好友关系链专项测试
 *
 * 守住平台硬约束与降级路径：
 *  1. 无微信环境全链路降级，不阻塞游戏；
 *  2. 头像昵称必须 createUserInfoButton 由用户点击触发，回调后落缓存并销毁按钮；
 *  3. 开放数据域只收主域单向命令，源码不得出现 wx.postMessage 反向调用；
 *  4. 农场摘要写入微信托管数据，单条 <1KB；
 *  5. hfLogin.sync 头像字段能容纳微信 URL；
 *  6. 好友列表优先微信关系链，开放域不可用时退回云端全服列表。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import WxProfileService from '../src/services/WxProfileService.js';
import OpenDataBridge from '../src/services/OpenDataBridge.js';
import FriendService from '../src/services/FriendService.js';
import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

// SaveSystem 在无 wx 环境走 localStorage；测试进程里给一份内存实现
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function withWx(mock, fn) {
  const had = typeof globalThis.wx !== 'undefined';
  const prev = globalThis.wx;
  globalThis.wx = mock;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (had) globalThis.wx = prev;
      else delete globalThis.wx;
    });
}

/* ==================== 1. 无微信环境降级 ==================== */

test('v0.88 无微信环境：头像昵称 / 开放域 / 托管数据全部安全降级', async () => {
  delete globalThis.wx;
  WxProfileService.reset();
  OpenDataBridge.reset();

  assert.equal(WxProfileService.getProfile(), null);
  assert.equal(WxProfileService.hasProfile(), false);
  assert.equal(WxProfileService.getAvatarImage(), null);
  assert.equal(await WxProfileService.isAuthorized(), false);
  assert.equal(await WxProfileService.fetchIfAuthorized(), null);

  assert.equal(OpenDataBridge.isAvailable(), false);
  assert.equal(OpenDataBridge.init(), false);
  assert.equal(OpenDataBridge.send({ type: 'view' }), false);
  assert.equal(OpenDataBridge.getCanvas(), null);

  assert.equal(await FriendService.publishFarmSummary({ lv: 2 }), false);
});

/* ==================== 2. 微信头像昵称授权 ==================== */

test('v0.88 createUserInfoButton：用户点击后保存头像昵称并销毁按钮', async () => {
  const store = new Map();
  let onTap = null;
  let destroyed = 0;
  let received = null;
  const wxMock = {
    getStorageSync: (k) => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: (k) => store.delete(k),
    createImage: () => ({}),
    getSetting: ({ success }) => success({ authSetting: {} }),
    createUserInfoButton: (opts) => {
      assert.equal(opts.type, 'text');
      assert.equal(opts.text, '使用微信头像昵称');
      assert.ok(opts.style.width >= 40 && opts.style.height >= 30);
      return { onTap: (cb) => { onTap = cb; }, destroy: () => { destroyed += 1; } };
    },
  };

  await withWx(wxMock, async () => {
    WxProfileService.reset();
    assert.equal(WxProfileService.getProfile(), null);

    WxProfileService.requestAuthButton(
      { left: 10, top: 20, width: 80, height: 30 },
      (p) => { received = p; },
    );
    assert.equal(typeof onTap, 'function', '授权按钮必须注册 onTap');
    assert.equal(WxProfileService.hasAuthButton(), true);

    onTap({ errMsg: 'createUserInfoButton:ok', userInfo: { nickName: '小明', avatarUrl: 'https://wx.qlogo.cn/avatar' } });

    const profile = WxProfileService.getProfile();
    assert.equal(profile.nickName, '小明');
    assert.equal(profile.avatarUrl, 'https://wx.qlogo.cn/avatar');
    assert.equal(profile.source, 'wechat');
    assert.equal(received?.nickName, '小明');
    assert.equal(destroyed, 1, '拿到资料后授权按钮必须销毁，不能吞游戏点击');
    assert.equal(WxProfileService.hasAuthButton(), false);
  });
  WxProfileService.reset();
});

test('v0.88 已授权路径：wx.getUserInfo 直接取，不再创建按钮', async () => {
  const store = new Map();
  let buttons = 0;
  const wxMock = {
    getStorageSync: (k) => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
    getSetting: ({ success }) => success({ authSetting: { 'scope.userInfo': true } }),
    getUserInfo: ({ success }) => success({ userInfo: { nickName: '已授权玩家', avatarUrl: 'https://wx.qlogo.cn/a' } }),
    createUserInfoButton: () => { buttons += 1; return { onTap() {}, destroy() {} }; },
  };
  await withWx(wxMock, async () => {
    WxProfileService.reset();
    const p = await WxProfileService.fetchIfAuthorized();
    assert.equal(p.nickName, '已授权玩家');
    assert.equal(buttons, 0);
  });
  WxProfileService.reset();
});

/* ==================== 3. 开放数据域单向通信 ==================== */

test('v0.88 开放域桥接：主域设置 sharedCanvas 尺寸并只发单向命令', async () => {
  const messages = [];
  const canvas = { width: 100, height: 100 };
  await withWx({
    getOpenDataContext: () => ({
      canvas,
      postMessage: (m) => messages.push(m),
    }),
  }, () => {
    OpenDataBridge.reset();
    assert.equal(OpenDataBridge.init(), true);
    assert.equal(canvas.width, 400, 'sharedCanvas 宽高只能在主域设置');
    assert.equal(canvas.height, 720);
    assert.equal(OpenDataBridge.getCanvas(), canvas);

    OpenDataBridge.showFriendsList();
    OpenDataBridge.showFriendFarm(2);
    OpenDataBridge.refreshFriends();
    assert.deepEqual(messages, [
      { type: 'view', view: 'list' },
      { type: 'view', view: 'farm', index: 2 },
      { type: 'refresh' },
    ]);
  });
  OpenDataBridge.reset();
});

test('v0.88 开放域源码不得回传数据（真机无 wx.postMessage）', () => {
  // 顶部文件注释里会提到这个 API 名，先剔除注释再检测实际调用
  const code = read('src/openDataContext/index.js')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');
  assert.equal(/wx\s*\.\s*postMessage/.test(code), false, '开放域 → 主域回传在真机上不存在');
  assert.ok(/wx\.onMessage/.test(code), '必须监听主域命令');
  assert.ok(/wx\.getFriendCloudStorage/.test(code), '好友关系链只能在开放域读取');
  assert.ok(/getSharedCanvas/.test(code), '唯一出口是 sharedCanvas 像素');
});

/* ==================== 4. 农场摘要上云 ==================== */

test('v0.88 农场摘要写入 wx.setUserCloudStorage，字段合法且小于 1KB', async () => {
  let list = null;
  await withWx({
    setUserCloudStorage: ({ KVDataList, success, fail }) => {
      list = KVDataList;
      if (success) success();
    },
  }, async () => {
    const ok = await FriendService.publishFarmSummary({
      lv: 3, gold: 1200, crops: 6, animals: 2, workshops: 1,
    });
    assert.equal(ok, true);
    assert.equal(list.length, 1);
    assert.equal(list[0].key, 'farm');
    assert.ok(list[0].value.length < 1024);
    assert.deepEqual(JSON.parse(list[0].value), {
      lv: 3, gold: 1200, crops: 6, animals: 2, workshops: 1,
    });
  });
});

test('v0.88 云端档案头像字段放宽到可容纳微信 URL', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  assert.ok(/avatar: String\(event\.avatar \|\| ''\)\.slice\(0, 512\)/.test(src),
    'avatar 限 20 字符会截断微信头像 URL');
});

/* ==================== 5. 好友列表来源 ==================== */

test('v0.88 开放域可用时好友列表切到微信关系链，只保留系统好友摩若', async () => {
  SaveSystem.clear();
  const state = new GameState();
  state.init();
  const messages = [];
  const canvas = { width: 100, height: 100 };

  await withWx({
    getOpenDataContext: () => ({ canvas, postMessage: (m) => messages.push(m) }),
  }, async () => {
    OpenDataBridge.reset();
    OpenDataBridge.init();
    const views = await state.refreshFriends();
    assert.equal(state.social.friendsSource, 'wechat');
    assert.equal(views.filter((f) => f.isSystem).length, 1);
    assert.ok(messages.some((m) => m.type === 'refresh'));
    assert.ok(messages.some((m) => m.view === 'list'));
  });

  OpenDataBridge.reset();
  delete globalThis.wx;
  assert.equal(OpenDataBridge.isReady(), false);
});

test('v0.88 输入层与渲染层保留微信好友场景分支', () => {
  const inputSrc = read('src/system/InputSystem.js');
  assert.ok(inputSrc.includes('ui._wechatFriendRowRects'), '好友面板需注册微信好友行热区');
  assert.ok(inputSrc.includes("state.social.visiting.source === 'wechat'"), '返回按钮需区分微信好友场景');

  const renderSrc = read('src/system/RenderSystem.js');
  assert.ok(renderSrc.includes('_drawWechatFriendFarm'), '微信好友农场由开放域贴图');
  assert.ok(renderSrc.includes('ui._playerWxAuthRect'), '玩家信息面板需有头像授权入口');
});
