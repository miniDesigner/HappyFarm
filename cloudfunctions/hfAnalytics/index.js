/**
 * hfAnalytics 云函数 —— 后台统计落库（v0.92）
 *
 * 与客户端 src/services/AnalyticsService.js 的 flush() 对应：
 *   callFunction({ name:'hfAnalytics', data:{ action:'track', events } })
 *   events: [{ event, ts, payload }]
 *
 * 设计原则：
 * 1. 服务端再过一遍事件白名单与隐私键，客户端清洗不算数（防御纵深）。
 * 2. OPENID 只取服务端上下文，忽略客户端 payload 里的任何身份字段；
 *    落库字段为 player_id = wx_acc_<openid>（三层身份口径的埋点层），
 *    **不把原始 openid / unionId 写进 hf_events**，避免隐私数据与运营平台混用。
 * 3. 单批最多 50 条，超出截断；写入失败只记日志并返回 ok:false，不影响游戏。
 *
 * 数据集合：hf_events —— 需先在项目云开发控制台创建，权限建议「仅管理端可读写」。
 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const EVENTS_COLLECTION = 'hf_events';
const MAX_BATCH = 50;
const MAX_STRING = 64;

const WHITELIST = new Set([
  'demo_step',
  'order_complete',
  'craft_start',
  'craft_collect',
  'obstacle_clear',
  'storage_upgrade',
  'friend_visit',
  'friend_purchase',
  'newspaper_open',
  'channel_sell',
  'achievement_claim',
  'codex_claim',
]);

const PRIVATE_KEYS = new Set([
  'openid', 'unionid', 'sessionKey', 'token', 'password',
  'phone', 'nickName', 'avatarUrl', 'code',
]);

/** 与客户端同口径：只保留短字符串 / 有限数字 / 布尔，隐私键直接丢弃 */
function sanitize(payload) {
  const out = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const [key, value] of Object.entries(payload)) {
    if (PRIVATE_KEYS.has(key)) continue;
    if (typeof value === 'string') out[key] = value.slice(0, MAX_STRING);
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

exports.main = async (event = {}) => {
  if (event.action !== 'track' || !Array.isArray(event.events)) {
    return { ok: false, msg: 'action 必须是 track 且 events 为数组' };
  }

  const { OPENID } = cloud.getWXContext();
  const receivedAt = Date.now();
  // 只在埋点层加 wx_ 来源前缀；原始 openid 不落库、不用于统计身份以外的任何用途
  const playerId = OPENID ? 'wx_acc_' + OPENID : '';
  const rows = event.events
    .slice(0, MAX_BATCH)
    .filter(e => e && WHITELIST.has(e.event))
    .map(e => ({
      player_id: playerId,               // 埋点身份，服务端上下文派生
      event: e.event,
      clientTs: Number(e.ts) || receivedAt,
      payload: sanitize(e.payload),
      receivedAt,
    }));

  if (!rows.length) return { ok: true, count: 0 };

  try {
    await Promise.all(rows.map(r => db.collection(EVENTS_COLLECTION).add({ data: r })));
    return { ok: true, count: rows.length };
  } catch (err) {
    console.error('[hfAnalytics] 写入失败', err);
    return { ok: false, msg: '统计写入失败', count: 0 };
  }
};
