/**
 * v0.78 云函数骨架契约测试
 *
 * 云函数真机行为需要微信云环境才能验证，本测试守住「协议层」：
 *  - 两个函数目录、package.json 依赖与 exports.main 入口
 *  - hfSocial 五个 action 与服务端 OPENID / 总价口径
 *  - hfAnalytics 事件白名单与客户端完全一致、隐私键存在
 *  - project.config.json 的 cloudfunctionRoot
 *  - AnalyticsService 的幂等 init 修复（避免埋点首调静默丢数据）
 *
 * 运行：node --test tests/cloud-functions-contract.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import Analytics, { ANALYTICS_EVENTS } from '../src/services/AnalyticsService.js';
import { getAnalyticsConfig, getGameConfig } from '../src/data/ConfigLoader.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

test('云函数骨架：三个函数目录、wx-server-sdk 依赖与入口齐备', () => {
  for (const name of ['hfLogin', 'hfSocial', 'hfAnalytics']) {
    const pkg = JSON.parse(read(`cloudfunctions/${name}/package.json`));
    assert.equal(pkg.main, 'index.js', `${name} 入口应为 index.js`);
    assert.ok(pkg.dependencies?.['wx-server-sdk'], `${name} 应依赖 wx-server-sdk`);
    const src = read(`cloudfunctions/${name}/index.js`);
    assert.ok(src.includes('exports.main'), `${name} 应导出 main`);
    assert.ok(src.includes('cloud.DYNAMIC_CURRENT_ENV'), `${name} 应绑定当前云环境`);
    assert.ok(src.includes('cloud.getWXContext()'), `${name} 必须从服务端上下文取 OPENID`);
  }
});

test('hfLogin 幂等建集合：init action + login 触发 + 6 个集合齐全', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  const expected = ['hf_users', 'hf_visits', 'hf_purchases', 'hf_invites', 'hf_events', 'hf_saves'];
  assert.ok(src.includes("action === 'init'"), '应支持 init action 供 IDE 测试直接建集合');
  assert.ok(src.includes('db.createCollection'), '须用 createCollection 建集合');
  assert.ok(src.includes('_collectionsReady'), '建集合须幂等，避免每次登录重复调用');
  for (const name of expected) {
    assert.ok(src.includes(`'${name}'`), `缺少集合 ${name}`);
  }
  // login 分支内必须触发，保证部署后首次登录即可用
  const loginIdx = src.indexOf("if (action === 'login')");
  const initCallIdx = src.indexOf('await ensureCollections();', loginIdx);
  assert.ok(loginIdx > -1 && initCallIdx > loginIdx, 'login 分支应触发 ensureCollections');
});

test('project.config.json 已声明 cloudfunctionRoot', () => {
  const proj = JSON.parse(read('project.config.json'));
  assert.equal(proj.cloudfunctionRoot, 'cloudfunctions/');
});

test('hfSocial 五个 action 与邮报总价口径均在骨架中', () => {
  const src = read('cloudfunctions/hfSocial/index.js');
  for (const action of ['list', 'visit', 'purchase', 'invite', 'newspaper']) {
    assert.ok(src.includes(`case '${action}'`), `hfSocial 缺少 ${action} 分支`);
  }
  assert.ok(src.includes('price: unit * qty'), '邮报 price 必须是总价，客户端按 price/qty 反推单价');
  assert.ok(src.includes('recordOnly'), 'visit 需支持只记访问日志');
  assert.ok(src.includes('stock: Number(s.stock) - qty'), 'purchase 需扣卖家库存');
});

test('hfAnalytics 白名单与客户端完全一致，隐私键二次过滤', () => {
  const src = read('cloudfunctions/hfAnalytics/index.js');
  for (const event of ANALYTICS_EVENTS) {
    assert.ok(src.includes(`'${event}'`), `云函数白名单缺少 ${event}`);
  }
  for (const key of ['openid', 'unionid', 'sessionKey', 'token', 'password']) {
    assert.ok(src.includes(`'${key}'`), `云函数隐私键缺少 ${key}`);
  }
  assert.ok(src.includes('MAX_BATCH = 50'), '单批上限应为 50');
  assert.ok(src.includes("event.action !== 'track'"), '只接受 action=track');
});

test('埋点首调前自动 init cloud，且初始化幂等', async () => {
  Analytics.reset();
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  const inits = [];
  const calls = [];
  globalThis.wx = {
    cloud: {
      init: (arg) => inits.push(arg),
      callFunction: (arg) => { calls.push(arg); return Promise.reject(new Error('hfAnalytics 未部署')); },
    },
  };
  try {
    cloudCfg.enabled = true;
    cloudCfg.env = 'test-env';
    const batch = getAnalyticsConfig().batchSize;
    for (let i = 0; i < batch; i += 1) Analytics.track('demo_step', { step: i });
    assert.equal(inits.length, 1, '首次满批 flush 应初始化 cloud');
    assert.equal(inits[0].env, 'test-env');
    assert.equal(calls.length, 1, 'init 后立即上报');
    assert.equal(Analytics.getStatus().initialized, true);

    for (let i = 0; i < batch; i += 1) Analytics.track('demo_step', { step: i });
    assert.equal(inits.length, 1, 'init 必须幂等，不得重复初始化');
    await Promise.resolve();
    await Promise.resolve();
  } finally {
    cloudCfg.enabled = saved.enabled;
    cloudCfg.env = saved.env;
    delete globalThis.wx;
    Analytics.reset();
  }
});

test('cloud.init 抛错时上报失败但不丢事件', () => {
  Analytics.reset();
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  globalThis.wx = {
    cloud: {
      init: () => { throw new Error('init failed'); },
      callFunction: () => Promise.resolve({}),
    },
  };
  try {
    cloudCfg.enabled = true;
    cloudCfg.env = 'test-env';
    assert.equal(Analytics.track('order_complete', { order: 'o0' }), true);
    assert.equal(Analytics.flush(), false, 'init 失败应视为未上报');
    assert.equal(Analytics.drain().length, 1, '队列必须保留，不能被静默清空');
  } finally {
    cloudCfg.enabled = saved.enabled;
    cloudCfg.env = saved.env;
    delete globalThis.wx;
    Analytics.reset();
  }
});

test('无 wx 环境：诊断显示未初始化，保持 local 模式', () => {
  Analytics.reset();
  assert.equal(typeof globalThis.wx, 'undefined');
  const status = Analytics.getStatus();
  assert.equal(status.mode, 'local');
  assert.equal(status.initialized, false);
});
