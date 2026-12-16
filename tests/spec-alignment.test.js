/**
 * 新项目流程规范对齐专项测试（2026-12-07 更新版）
 *
 * 守住：
 *  1. B-3 微信资料字段白名单齐全，且不含 openid / unionId；
 *  2. 授权时间字段用 authorizedAt，不再用 cachedAt 冒充；
 *  3. 云环境 ID 三处对齐：cloudbaserc.json / 云函数 config.json / 客户端配置；
 *  4. AuthService、FriendService、AnalyticsService 三处均走 DYNAMIC_CURRENT_ENV；
 *  5. hfLogin 以 acc_<openid> 为主键并兼容旧档迁移。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import WxProfileService, { WX_PROFILE_FIELDS } from '../src/services/WxProfileService.js';
import { getGameConfig } from '../src/data/ConfigLoader.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');

/* ==================== 1. B-3 字段白名单 ==================== */

test('B-3：微信资料白名单包含规范要求的全部九个字段', () => {
  const required = [
    'nickName', 'avatarUrl', 'gender', 'language', 'city',
    'province', 'country', 'source', 'authorizedAt',
  ];
  for (const field of required) {
    assert.ok(WX_PROFILE_FIELDS.includes(field), `白名单缺少 ${field}`);
  }
  assert.ok(!WX_PROFILE_FIELDS.includes('openid'), '白名单不得含 openid');
  assert.ok(!WX_PROFILE_FIELDS.includes('unionId'), '白名单不得含 unionId');
  assert.equal(WX_PROFILE_FIELDS.length, required.length, '白名单不得有多余字段');
});

test('B-3：资料归一化落 authorizedAt，不落 cachedAt，也不收 openid', () => {
  const src = read('src/services/WxProfileService.js');
  assert.ok(src.includes('authorizedAt: Number(info.authorizedAt)'), '须使用授权时间字段');
  assert.ok(!src.includes('cachedAt: Date.now()'), '不得再用缓存时间冒充授权时间');
  assert.ok(!/(union[Ii]d)\s*:/.test(src), '微信资料服务不得保存 unionId 字段');
});

/* ==================== 2. 云环境三处对齐 ==================== */

test('云环境：cloudbaserc.json / 云函数 config.json / 客户端配置三处齐备且与默认值一致', () => {
  const rc = JSON.parse(read('cloudbaserc.json'));
  assert.ok(rc.envId, 'cloudbaserc.json 缺少 envId');
  assert.equal(rc.functionRoot, 'cloudfunctions/');
  assert.deepEqual(rc.functions.map(f => f.name).sort(), ['hfAnalytics', 'hfLogin', 'hfSocial']);

  for (const name of ['hfLogin', 'hfSocial', 'hfAnalytics']) {
    const cfg = JSON.parse(read(`cloudfunctions/${name}/config.json`));
    assert.equal(cfg.envId, rc.envId, `${name} 云函数 envId 与 cloudbaserc.json 不一致`);
    assert.equal(cfg.name, name);
  }

  const gameCfg = getGameConfig();
  const clientEnv = gameCfg.social.cloud.env;
  assert.ok(clientEnv === '' || clientEnv === rc.envId,
    '客户端 envId 留空走 DYNAMIC_CURRENT_ENV，或填写与配置一致的真实环境 ID');
});

test('云环境：AuthService / FriendService / AnalyticsService 三处均走 DYNAMIC_CURRENT_ENV', () => {
  for (const path of [
    'src/services/AuthService.js',
    'src/services/FriendService.js',
    'src/services/AnalyticsService.js',
  ]) {
    const src = read(path);
    assert.ok(src.includes('DYNAMIC_CURRENT_ENV'), `${path} 未使用 DYNAMIC_CURRENT_ENV`);
    assert.ok(!/wx\.cloud\.init\(\{\s*traceUser:\s*true\s*\}\)/
      .test(src.replace(/if \(envId\)[\s\S]*?DYNAMIC_CURRENT_ENV\);/, '')),
      `${path} 仍存在无条件不传 env 的旧 init 分支`);
  }
});

/* ==================== 3. 账号主键与迁移 ==================== */

test('账号主键：hfLogin 用 acc_<openid>，旧 openid 档自动迁移且不丢档', () => {
  const src = read('cloudfunctions/hfLogin/index.js');
  assert.ok(src.includes("const accountIdOf = (openid) => 'acc_' + openid"));
  assert.ok(src.includes('readMigrated'), '须有旧档迁移读取函数');
  assert.ok(src.includes('db.collection(collection).doc(accountId)'), '新主键优先读取');
  assert.ok(src.includes('db.collection(collection).doc(openid)'), '旧主键兜底读取');
  assert.ok(!src.includes('unionid: ctx.UNIONID'), 'unionId 不得回传客户端');
});

test('账号身份：客户端缓存白名单剔除 openid / unionId / appid', async () => {
  const { toCacheIdentity } = await import('../src/services/AuthService.js');
  const cached = toCacheIdentity({
    accountId: 'acc_o_X', uid: 'acc_o_X', playerId: 'wx_acc_o_X',
    openid: 'o_X', unionid: 'u_X', appid: 'wX', profile: { nickName: 'N' },
  });
  assert.deepEqual(Object.keys(cached).sort(), [
    'accountId', 'cachedAt', 'isNew', 'ok', 'playerId', 'profile', 'source', 'uid',
  ]);
  assert.ok(!('openid' in cached));
  assert.ok(!('unionid' in cached));
});

test('微信资料服务导出白名单常量，供测试与文档核对', () => {
  assert.equal(typeof WxProfileService.WX_PROFILE_FIELDS, 'object');
  assert.ok(Array.isArray(WxProfileService.WX_PROFILE_FIELDS));
});
