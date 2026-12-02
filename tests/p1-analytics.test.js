/**
 * v0.78 P1 后台统计与云端诊断专项测试
 *
 * 覆盖：
 *  - 无 wx 云环境：local 模式只入内存队列、不联网、不抛错
 *  - 事件白名单 / payload 清洗 / 运行时开关 / 队列上限
 *  - wx 云可用时批量上报约定 action='track'
 *  - FriendService.getCloudStatus 诊断缺哪一环
 *  - GameState 九个关键节点埋点接线
 *
 * 运行：node --test tests/p1-analytics.test.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import Analytics, { ANALYTICS_EVENTS } from '../src/services/AnalyticsService.js';
import FriendService from '../src/services/FriendService.js';
import GameState from '../src/game/GameState.js';
import SaveSystem from '../src/system/SaveSystem.js';
import {
  getAnalyticsConfig, getGameConfig, getLongTermObstacles, getRecipe,
} from '../src/data/ConfigLoader.js';

const _mem = new Map();
globalThis.localStorage = {
  getItem: k => (_mem.has(k) ? _mem.get(k) : null),
  setItem: (k, v) => _mem.set(k, String(v)),
  removeItem: k => _mem.delete(k),
  clear: () => _mem.clear(),
};

function freshGame() {
  SaveSystem.clear();
  const g = new GameState().init();
  Analytics.drain();
  return g;
}

test('P1：默认浏览器环境为 local 模式，只入队不联网', () => {
  Analytics.reset();
  assert.equal(typeof globalThis.wx, 'undefined', '测试环境不应有 wx');
  const status = Analytics.getStatus();
  assert.equal(status.mode, 'local');
  assert.equal(status.cloudApi, false);
  assert.equal(Analytics.flush(), false, '无云能力时 flush 不产生上传');
  assert.equal(Analytics.track('order_complete', { order: 'o0', gold: 10, exp: 2 }), true);
  assert.deepEqual(Analytics.drain().map(e => e.event), ['order_complete']);
});

test('P1：事件白名单固定，未登记事件不产生任何副作用', () => {
  Analytics.reset();
  // v0.82：渠道出售/成就/图鉴三类经营埋点（自动化玩法已移除）
  assert.equal(ANALYTICS_EVENTS.length, 12);
  assert.equal(Analytics.track('unknown_event', {}), false);
  assert.equal(Analytics.track('orderComplete', {}), false);
  assert.equal(Analytics.drain().length, 0);
});

test('P1：payload 只保留短字符串/有限数字/布尔值，杜绝隐私字段', () => {
  Analytics.reset();
  Analytics.track('friend_visit', {
    friend: 'moruo',
    system: true,
    level: 3,
    openid: 'o6zAJs-secret',
    nested: { password: 'x' },
    list: [1, 2],
    long: 'x'.repeat(100),
    nan: NaN,
  });
  const [e] = Analytics.drain();
  assert.equal(e.payload.friend, 'moruo');
  assert.equal(e.payload.system, true);
  assert.equal(e.payload.level, 3);
  assert.equal(e.payload.openid, undefined, '敏感字段直接丢弃，不进上报队列');
  assert.equal(e.payload.nested, undefined);
  assert.equal(e.payload.list, undefined);
  assert.equal(e.payload.nan, undefined);
  assert.equal(e.payload.long.length, 64);
});

test('P1：运行时开关可完全关闭并清空队列，恢复后继续记录', () => {
  Analytics.reset();
  Analytics.track('craft_start', { recipe: 'flour' });
  assert.equal(Analytics.setEnabled(false), false);
  assert.equal(Analytics.getStatus().mode, 'off');
  assert.equal(Analytics.getStatus().queued, 0, '关闭时立即清空队列');
  assert.equal(Analytics.track('craft_start', { recipe: 'flour' }), false);
  Analytics.setEnabled(null);
  assert.equal(Analytics.track('craft_start', { recipe: 'flour' }), true);
  assert.equal(Analytics.drain().length, 1);
});

test('P1：队列达上限丢最旧事件，计数可通过诊断读取', () => {
  Analytics.reset();
  const max = getAnalyticsConfig().maxQueue;
  for (let i = 0; i < max + 5; i += 1) Analytics.track('demo_step', { step: i });
  const status = Analytics.getStatus();
  assert.equal(status.queued, max);
  assert.equal(status.dropped, 5);
  const events = Analytics.drain();
  assert.equal(events[0].payload.step, 5);
  assert.equal(events.at(-1).payload.step, max + 4);
});

test('P1：wx 云可用时按 action=track 批量上报；云函数异常静默降级', async () => {
  Analytics.reset();
  const calls = [];
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  globalThis.wx = {
    cloud: {
      init: () => {}, // v0.78 云函数骨架：AnalyticsService 上报前会幂等 init
      callFunction: (arg) => {
        calls.push(arg);
        return Promise.reject(new Error('hfAnalytics 未部署'));
      },
    },
  };
  try {
    cloudCfg.enabled = true;
    cloudCfg.env = 'test-env';
    assert.equal(Analytics.getStatus().mode, 'cloud');
    const batch = getAnalyticsConfig().batchSize;
    for (let i = 0; i < batch; i += 1) Analytics.track('newspaper_open', { source: 'local', count: i });
    assert.equal(calls.length, 1, '满批立即上传');
    assert.equal(calls[0].name, 'hfAnalytics');
    assert.equal(calls[0].data.action, 'track');
    assert.equal(calls[0].data.events.length, batch);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(Analytics.getStatus().rejected, batch, '失败计数可见但不抛错');
    assert.equal(Analytics.drain().length, 0);
  } finally {
    cloudCfg.enabled = saved.enabled;
    cloudCfg.env = saved.env;
    delete globalThis.wx;
    Analytics.reset();
  }
});

test('P1：云诊断明确指出未启用 / 默认环境 / 无 wx API（v0.86 口径）', () => {
  const cloudCfg = getGameConfig().social.cloud;
  const saved = { enabled: cloudCfg.enabled, env: cloudCfg.env };
  try {
    cloudCfg.enabled = false;
    assert.match(FriendService.getCloudStatus().reason, /enabled=false/);
    cloudCfg.enabled = true;
    cloudCfg.env = '';
    // v0.86：env 留空是合法的「IDE 默认环境」，不再视为缺配置；
    // 当前测试无 wx API，诊断优先报 API 缺失。
    assert.match(FriendService.getCloudStatus().reason, /wx\.cloud/);
    assert.equal(FriendService.getCloudStatus().usingDefaultEnv, true);
    cloudCfg.env = 'test-env';
    assert.match(FriendService.getCloudStatus().reason, /wx\.cloud/);
    assert.equal(FriendService.getCloudStatus().ready, false);
    assert.equal(FriendService.getCloudStatus().usingDefaultEnv, false);
  } finally {
    cloudCfg.enabled = saved.enabled;
    cloudCfg.env = saved.env;
  }
});

test('P1：GameState 关键节点埋点接线（Demo/订单/加工/清障/仓储/社交/邮报）', async () => {
  const g = freshGame();

  // Demo 推进一步
  g.demo.counters.harvestedWheat = 3;
  g._bumpDemo('harvestedWheat');
  g._notify();

  // 订单交付
  const orderId = g.player.activeOrders[0];
  const order = (await import('../src/data/ConfigLoader.js')).getOrders().find(o => o.id === orderId);
  for (const [good, qty] of Object.entries(order.require)) g.player.addGood(good, qty);
  assert.equal(g.completeOrder(orderId).ok, true);

  // 加工开始与收取
  g.demo.flags.builtWorkshop = true;
  g.player.addGood('wheat', 4);
  assert.equal(g.startProcess('flour').ok, true);
  g.workshop.slots[0].startedAt -= getRecipe('flour').processTime;
  g.workshop.refresh(g.now());
  assert.equal(g.collectProcess(0).ok, true);

  // 长线清障
  const tree = getLongTermObstacles().find(o => o.kind === 'tree');
  g.player.addGood('axe', 1);
  assert.equal(g.clearLongTermObstacle(tree.id).ok, true);

  // 仓储升级
  g.player.gold += 1000;
  g.player.addGood('wood', 10);
  assert.equal(g.upgradeStorage('granary').ok, true);

  // 好友访问 / 购买 / 邮报
  assert.equal((await g.visitFriend('moruo')).ok, true);
  g.player.gold += 1000;
  assert.equal((await g.buyFriendGood('wheat', 1)).ok, true);
  await g.refreshNewspaper();

  const events = Analytics.drain().map(e => e.event);
  for (const name of [
    'demo_step', 'order_complete', 'craft_start', 'craft_collect',
    'obstacle_clear', 'storage_upgrade', 'friend_visit', 'friend_purchase', 'newspaper_open',
  ]) {
    assert.ok(events.includes(name), `缺少 ${name} 埋点`);
  }
});
