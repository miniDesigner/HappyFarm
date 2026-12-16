/**
 * v0.87 云存档同步专项测试
 *
 * 守住：① hfLogin 存档 action 契约（OPENID 身份 / hf_saves 集合 / 512KB / 旧档跳过）；
 * ② 启动恢复按 savedAt 新者胜；③ 本地较新时回传云端；④ 空云档首传；
 * ⑤ 非强制上传 60s 节流；⑥ 云不可用全链路降级本地；⑦ Game.start 已接入。
 *
 * 运行：node --test tests/cloud-save.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import AuthService from '../src/services/AuthService.js';
import CloudSaveService, { mergeThreeWay } from '../src/services/CloudSaveService.js';
import SaveSystem from '../src/system/SaveSystem.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

/** 假存档：只要 player + savedAt 就够同步层比较，不必构造完整 GameState */
function fakeSave(savedAt, gold) {
  return {
    version: 1,
    savedAt,
    player: { gold, level: 1, inventory: {} },
    settings: { panHint: true },
    tiles: [],
    workshop: null,
    feedMill: null,
    habitats: [],
    demo: { step: 1 },
    social: {},
    business: {},
  };
}

/** 模拟 wx：本地 storage + 回调式 cloud.callFunction */
function mockWx(cloudSavePayload = null, cloudSavedAt = 0) {
  const store = new Map();
  const calls = [];
  globalThis.wx = {
    getStorageSync: (k) => store.get(k) ?? '',
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: (k) => store.delete(k),
    login: ({ success }) => success({ code: 'fake-code' }),
    cloud: {
      init: () => {},
      callFunction: (arg) => {
        calls.push(arg);
        let result = null;
        if (arg.name !== 'hfLogin') return;
        if (arg.data.action === 'login') {
          result = { ok: true, openid: 'o_save_user', profile: { nickName: '农场主' } };
        } else if (arg.data.action === 'load') {
          result = cloudSavePayload
            ? { ok: true, exists: true, save: cloudSavePayload, savedAt: cloudSavedAt }
            : { ok: true, exists: false };
        } else if (arg.data.action === 'save') {
          result = { ok: true, savedAt: arg.data.save?.savedAt || 0 };
        }
        if (arg.success) arg.success({ result });
      },
    },
  };
  return { store, calls };
}

function setup(cloudSavePayload = null, cloudSavedAt = 0) {
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  cloudCfg.enabled = true;
  cloudCfg.env = '';
  AuthService.reset();
  AuthService.clearCache();
  CloudSaveService.reset();
  const wxMock = mockWx(cloudSavePayload, cloudSavedAt);
  SaveSystem.clear();
  return {
    ...wxMock,
    restore: () => {
      cloudCfg.enabled = saved.enabled;
      cloudCfg.env = saved.env;
      AuthService.reset();
      AuthService.clearCache();
      CloudSaveService.reset();
      delete globalThis.wx;
    },
  };
}

function saveCalls(calls) {
  return calls.filter(c => c.name === 'hfLogin' && c.data.action === 'save');
}

test('v0.87：hfLogin 的存档 action 契约齐全，init 一并建 hf_saves 集合', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  assert.ok(src.includes('exports.main'), '须导出 main');
  assert.ok(src.includes('cloud.DYNAMIC_CURRENT_ENV'), '须绑定当前云环境');
  assert.ok(src.includes('cloud.getWXContext()'), '身份必须从服务端上下文取');
  assert.ok(src.includes("const SAVES = 'hf_saves'"), '须写入独立存档集合');
  assert.ok(src.includes("action === 'load'") && src.includes("action === 'save'"));
  assert.ok(src.includes('MAX_SAVE_BYTES = 512 * 1024'), '须限制存档体积');
  assert.ok(src.includes('skipped: true'), '须拒收比云端更旧的存档');
  assert.ok(src.includes("'hf_users', 'hf_visits', 'hf_purchases', 'hf_invites', 'hf_events', 'hf_saves'"),
    'hfLogin.init 应把 hf_saves 一起建好');
});

test('v0.87：Game.start 首帧前恢复云档，自动存档与切后台都做云端备份', () => {
  const gameSrc = read('src/game/Game.js');
  assert.ok(gameSrc.includes('CloudSaveService.restore()'), '启动需拉取云档');
  assert.ok(gameSrc.includes('this.state.init(cloudRestore.applied ? cloudRestore.save : undefined)'), '需用云档初始化');
  assert.ok(gameSrc.includes('CloudSaveService.backup(this.state)'), '自动存档需备份云端');
  assert.ok(gameSrc.includes('CloudSaveService.flush(this.state)'), '退出/切后台需强制上传');
  const stateSrc = read('src/game/GameState.js');
  assert.ok(stateSrc.includes('init(saveOverride)'), 'GameState 需支持外部存档覆盖');
});

test('v0.87：云端较新 → 落地本地并返回 save 供 Game 初始化', async () => {
  const env = setup(fakeSave(200, 999), 200);
  try {
    env.store.set('happyfarm_save_v1', JSON.stringify(fakeSave(100, 1)));
    const result = await CloudSaveService.restore();
    assert.equal(result.ok, true);
    assert.equal(result.applied, true);
    assert.equal(result.reason, 'cloud-newer');
    assert.equal(SaveSystem.load().player.gold, 999, '本地缓存须换成云端较新的档');
    assert.equal(saveCalls(env.calls).length, 0, '云端较新时不应反向上传');
  } finally { env.restore(); }
});

test('v0.87：本地较新 → 不覆盖内存态，回传云端', async () => {
  const env = setup(fakeSave(100, 10), 100);
  try {
    env.store.set('happyfarm_save_v1', JSON.stringify(fakeSave(300, 77)));
    const result = await CloudSaveService.restore();
    assert.equal(result.applied, false);
    assert.equal(result.reason, 'local-newer');
    assert.equal(SaveSystem.load().player.gold, 77, '本地较新档不得被云端旧档覆盖');
    const uploads = saveCalls(env.calls);
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].data.save.player.gold, 77);
  } finally { env.restore(); }
});

test('v0.87：云档为空 → restore 报 empty，flush 立即首传整份存档', async () => {
  const env = setup();
  try {
    const result = await CloudSaveService.restore();
    assert.equal(result.ok, true);
    assert.equal(result.reason, 'empty');
    const state = {
      player: { toJSON: () => ({ gold: 500, level: 1 }) },
      tiles: [], settings: {}, workshop: null, feedMill: null, habitats: [],
      getDemoSaveData: () => ({ step: 1 }),
      getSocialSaveData: () => ({}),
      getBusinessSaveData: () => ({}),
    };
    await CloudSaveService.flush(state);
    const uploads = saveCalls(env.calls);
    assert.equal(uploads.length, 1);
    assert.ok(uploads[0].data.save.savedAt > 0, '首档须带 savedAt');
    assert.equal(uploads[0].data.save.player.gold, 500);
  } finally { env.restore(); }
});

test('v0.87：非强制上传 60s 节流，flush 可越过节流窗口', async () => {
  const env = setup();
  try {
    await CloudSaveService.restore();
    const state = {
      player: { toJSON: () => ({ gold: 1 }) }, tiles: [], settings: {},
      workshop: null, feedMill: null, habitats: [],
      getDemoSaveData: () => ({}), getSocialSaveData: () => ({}), getBusinessSaveData: () => ({}),
    };
    const first = await CloudSaveService.backup(state);
    assert.equal(first.ok, true);
    const second = await CloudSaveService.backup(state);
    assert.equal(second.ok, false);
    assert.equal(second.reason, 'throttled');
    const forced = await CloudSaveService.flush(state);
    assert.equal(forced.ok, true);
    assert.equal(saveCalls(env.calls).length, 2);
  } finally { env.restore(); }
});

test('v0.87：云关闭时 restore 直接降级，绝不发云函数调用', async () => {
  const env = setup(fakeSave(999, 1), 999);
  try {
    getGameConfig().social.cloud.enabled = false;
    const result = await CloudSaveService.restore();
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'cloud-off');
    assert.equal(env.calls.length, 0);
  } finally { env.restore(); }
});

/* ==================== v0.92：version 乐观锁与三方合并 ==================== */

test('v0.92：mergeThreeWay 保留双方各自修改的数值进度', () => {
  const base = fakeSave(100, 100);
  const local = { ...fakeSave(200, 150), settings: { panHint: false } };
  const cloud = { ...fakeSave(300, 120), settings: { panHint: true } };
  const merged = mergeThreeWay(local, cloud, base);
  assert.equal(merged.player.gold, 150, '双方都改数值时取较大值，不回退进度');
  assert.equal(merged.settings.panHint, false, '本地改过的开关保留');
  assert.equal(merged.savedAt, 300, '时间戳取最新');
  assert.equal(merged.version, undefined, 'version 由服务端分配');
});

test('v0.92：mergeThreeWay 单边修改时以修改方为准', () => {
  const base = fakeSave(100, 100);
  const unchangedLocal = fakeSave(150, 100);
  const changedCloud = fakeSave(200, 180);
  assert.equal(mergeThreeWay(unchangedLocal, changedCloud, base).player.gold, 180);

  const changedLocal = fakeSave(150, 160);
  const unchangedCloud = fakeSave(200, 100);
  assert.equal(mergeThreeWay(changedLocal, unchangedCloud, base).player.gold, 160);
});

test('v0.92：save 带 baseVersion，遇 409 合并后带新版本重试一次', async () => {
  const env = setup();
  let saveCount = 0;
  const original = globalThis.wx.cloud.callFunction;
  globalThis.wx.cloud.callFunction = (arg) => {
    env.calls.push(arg);
    if (arg.name !== 'hfLogin' || arg.data.action !== 'save') return original(arg);
    saveCount += 1;
    let result;
    if (saveCount === 1) {
      result = {
        ok: true, conflict: true, cloudSave: fakeSave(250, 900),
        cloudVersion: 3, savedAt: 250,
      };
    } else {
      result = { ok: true, savedAt: 300, version: 4 };
    }
    if (arg.success) arg.success({ result });
  };
  try {
    await CloudSaveService.restore();
    const state = {
      player: { toJSON: () => ({ gold: 1000, level: 1 }) },
      tiles: [], settings: {}, workshop: null, feedMill: null, habitats: [],
      getDemoSaveData: () => ({}), getSocialSaveData: () => ({}), getBusinessSaveData: () => ({}),
    };
    const result = await CloudSaveService.flush(state);
    assert.equal(result.ok, true);
    assert.equal(result.merged, true, '须标记发生了三方合并');
    assert.equal(saveCount, 2, '冲突后只重试一次');
    const uploads = saveCalls(env.calls);
    assert.equal(uploads[0].data.baseVersion, 0);
    assert.equal(uploads[1].data.baseVersion, 3, '重试须带回云端最新版本');
    assert.equal(uploads[1].data.save.player.gold, 1000, '本地进度不得被云端档覆盖');
    assert.equal(CloudSaveService.getStatus().cloudVersion, 4);
  } finally { env.restore(); }
});

test('v0.92：hfLogin 的 load/save 契约含 version 乐观锁', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  assert.ok(src.includes('baseVersion'), 'save 须接收 baseVersion');
  assert.ok(src.includes('conflict: true'), '版本冲突须返回 409 语义');
  assert.ok(src.includes('cloudVersion + 1'), '写入须递增版本');
  assert.ok(src.includes('version: Number(doc.version) || 0'), 'load 须返回版本');
});
