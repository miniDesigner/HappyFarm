/**
 * v0.78 P1：后台统计服务（可降级 / 可关闭 / 不阻塞游戏）
 *
 * 设计原则：
 * 1. 事件名白名单固定，防止埋点名爆炸；payload 只收基础类型，杜绝 openid 等隐私字段外泄。
 * 2. 浏览器 / 无 wx 云环境 = local 模式：只写内存队列供测试与调试观察，绝不联网。
 * 3. wx 云可用且 analytics.useCloud=true = cloud 模式：满批或定时批量上报 hfAnalytics。
 * 4. 云函数未部署、调用失败一律静默吞掉；flush 永不抛异常、永不 await 主循环。
 *
 * 云函数约定：callFunction({ name:'hfAnalytics', data:{ action:'track', events } })
 */

import { getAnalyticsConfig, getSocialConfig } from '../data/ConfigLoader.js';

/** 允许上报的事件名（新增埋点必须先在这里登记） */
export const ANALYTICS_EVENTS = Object.freeze([
  'demo_step',
  'order_complete',
  'craft_start',
  'craft_collect',
  'obstacle_clear',
  'storage_upgrade',
  'friend_visit',
  'friend_purchase',
  'newspaper_open',
  // v0.80 长线经营
  'channel_sell',
  'achievement_claim',
  'codex_claim',
]);
const EVENT_SET = new Set(ANALYTICS_EVENTS);

/** 隐私字段黑名单：即便调用方误传也直接丢弃，绝不进上报队列 */
const PRIVATE_KEYS = new Set([
  'openid', 'unionid', 'sessionKey', 'token', 'password',
  'phone', 'nickName', 'avatarUrl', 'code',
]);

let queue = [];
let timer = null;
let enabledOverride = null; // 测试/设置用运行时开关，null 表示跟随配置
let uploaded = 0;
let dropped = 0;
let rejected = 0;
let _cloudInited = false;

function cfg() { return getAnalyticsConfig(); }

/** 是否具备 wx 云调用能力 */
function hasCloudApi() {
  return typeof wx !== 'undefined' && !!wx.cloud && typeof wx.cloud.callFunction === 'function';
}

/**
 * v0.92：幂等初始化，与 AuthService / FriendService 完全同口径 —— env 三处对齐：
 * 配置 envId 优先（发布态），否则 wx.cloud.DYNAMIC_CURRENT_ENV（跟随 IDE 当前环境），
 * 老基础库无该常量时再回退为不传 env。三处不一致会导致埋点写进串档环境。
 */
function ensureCloud() {
  if (_cloudInited) return true;
  if (!hasCloudApi()) return false;
  const envId = getSocialConfig().cloud?.env;
  try {
    const initOptions = { traceUser: true };
    if (envId) initOptions.env = envId;
    else if (wx.cloud.DYNAMIC_CURRENT_ENV) initOptions.env = wx.cloud.DYNAMIC_CURRENT_ENV;
    wx.cloud.init(initOptions);
    _cloudInited = true;
    return true;
  } catch (err) {
    return false;
  }
}

/** 是否具备云上报条件：统计开关 + 云开关 + wx.cloud API（env 可留空走默认环境） */
function canUpload() {
  const c = cfg();
  const s = getSocialConfig();
  return !!(isEnabled() && c.useCloud && s.cloud?.enabled && hasCloudApi());
}

/** 当前统计开关（配置与运行时覆盖的合取） */
export function isEnabled() {
  return enabledOverride === null ? !!cfg().enabled : !!enabledOverride;
}

/** 运行时开关：false 立即停记并清空队列；true 恢复跟随配置 */
export function setEnabled(value) {
  enabledOverride = value == null ? null : !!value;
  if (!isEnabled()) reset();
  return isEnabled();
}

/** 上报前清洗：只保留短字符串/有限数字/布尔值，避免隐私字段与大对象入队 */
function sanitize(payload) {
  const out = {};
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return out;
  for (const [key, value] of Object.entries(payload)) {
    if (PRIVATE_KEYS.has(key)) continue;
    if (typeof value === 'string') out[key] = value.slice(0, 64);
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

function clearTimer() {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function armTimer() {
  if (timer !== null || !canUpload()) return;
  timer = setTimeout(() => {
    timer = null;
    flush();
  }, Math.max(1000, Number(cfg().flushIntervalMs) || 15000));
}

/**
 * 记录一次事件。返回是否入队。
 * 未登记事件名、统计关闭、payload 非法都返回 false，不产生任何副作用。
 */
export function track(event, payload = {}) {
  if (!isEnabled() || !EVENT_SET.has(event)) return false;
  const c = cfg();
  const max = Math.max(1, Math.floor(Number(c.maxQueue) || 200));
  if (queue.length >= max) {
    queue.shift();
    dropped += 1;
  }
  queue.push({ event, ts: Date.now(), payload: sanitize(payload) });
  if (canUpload()) {
    if (queue.length >= Math.max(1, Math.floor(Number(c.batchSize) || 20))) flush();
    else armTimer();
  }
  return true;
}

/**
 * 立即尝试上报当前队列。fire-and-forget：不返回 Promise，不等待结果。
 * 成功/失败只更新计数，失败事件直接丢弃（统计不允许影响游戏状态）。
 */
export function flush() {
  clearTimer();
  if (!canUpload() || queue.length === 0) return false;
  if (!ensureCloud()) return false; // 初始化失败时保留队列，不丢事件
  const batch = queue.splice(0, queue.length);
  const name = cfg().functionName || 'hfAnalytics';
  try {
    const pending = wx.cloud.callFunction({ name, data: { action: 'track', events: batch } });
    if (pending && typeof pending.then === 'function') {
      pending.then(() => { uploaded += batch.length; }).catch(() => { rejected += batch.length; });
    } else {
      uploaded += batch.length;
    }
  } catch (err) {
    rejected += batch.length;
  }
  return true;
}

/** 取出并清空队列（测试/调试用） */
export function drain() {
  const out = queue;
  queue = [];
  clearTimer();
  return out;
}

/** 清空所有计数与队列（测试用） */
export function reset() {
  drain();
  uploaded = 0;
  dropped = 0;
  rejected = 0;
  _cloudInited = false;
}

/** 只读诊断信息，供设置面板 / 测试 / 交付文档核对当前上报模式 */
export function getStatus() {
  const c = cfg();
  const s = getSocialConfig();
  return {
    enabled: isEnabled(),
    mode: !isEnabled() ? 'off' : canUpload() ? 'cloud' : 'local',
    cloudApi: hasCloudApi(),
    initialized: _cloudInited,
    socialCloudEnabled: !!s.cloud?.enabled,
    env: s.cloud?.env || '(DYNAMIC_CURRENT_ENV)',
    functionName: c.functionName || 'hfAnalytics',
    queued: queue.length,
    uploaded,
    dropped,
    rejected,
  };
}

export default { ANALYTICS_EVENTS, track, flush, drain, reset, isEnabled, setEnabled, getStatus };
