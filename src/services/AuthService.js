/**
 * v0.92 微信登录服务（云开发默认环境 / 全链路可降级）
 *
 * 设计原则：
 * 1. 云环境：配置 envId 优先，否则用 wx.cloud.DYNAMIC_CURRENT_ENV，三处对齐。
 * 2. wx.login() 只负责建立微信登录态（拿 code），身份识别交给云函数
 *    cloud.getWXContext().OPENID —— 客户端传来的 openid 一概不信任。
 * 3. 本地只缓存派生标识 accountId / uid / playerId（24h），
 *    **openid / unionId 仅在本次绑定期间存在于内存，绝不写入本地账号记录、
 *    绝不用于统计上报**（新项目流程规范 B-3 / 微信接入 AI 手册 §2.2）。
 * 4. 浏览器预览 / 云函数未部署 / 网络异常一律降级为 local 身份，
 *    游戏主循环永不因登录失败而阻塞或白屏。
 *
 * 云函数约定：hfLogin，data.action = login | sync | logout
 */

import { getSocialConfig } from '../data/ConfigLoader.js';

const IDENTITY_KEY = 'happyfarm_identity_v1';  // 只存派生账号标识，禁止存 openid/unionId
const LOCAL_UID_KEY = 'happyfarm_local_uid_v1'; // 游客 uid: u_<时间戳>_<随机>
const LEGACY_OPENID_KEY = 'happyfarm_openid_v1'; // v0.86 旧键，升级时清理
const LEGACY_PROFILE_KEY = 'happyfarm_profile_v1'; // v0.86 旧键，升级时清理
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 小时内复用本地身份

/**
 * 把云端登录结果转成可落盘的缓存对象：白名单字段，openid/unionId/appid 一律剔除。
 * 这是 B-3「不存 openid」的唯一写入口，测试直接断言本函数产出的键集合。
 */
export function toCacheIdentity(result) {
  if (!result) return null;
  return {
    ok: true,
    source: 'cloud',
    accountId: String(result.accountId || ''),
    uid: String(result.uid || result.accountId || ''),
    playerId: String(result.playerId || ''),
    isNew: !!result.isNew,
    profile: result.profile || {},
    cachedAt: Date.now(),
  };
}

let _cloudInited = false;
let _inflight = null;
let _lastResult = null;

function cfg() {
  return getSocialConfig();
}

/** 是否具备 wx.cloud API（浏览器预览时为 false） */
export function hasCloudApi() {
  return typeof wx !== 'undefined' && !!wx.cloud
    && typeof wx.cloud.init === 'function'
    && typeof wx.cloud.callFunction === 'function';
}

/** 云是否已开启（cloud.enabled=false 时彻底走本地，不发任何云请求） */
export function isCloudEnabled() {
  if (!hasCloudApi()) return false;
  const c = cfg();
  return c.cloud?.enabled !== false;
}

/**
 * 幂等初始化：env 三处对齐口径。
 * - 配置里写了正式 envId → 用该环境（发布态）；
 * - 未写 → 用 wx.cloud.DYNAMIC_CURRENT_ENV（微信官方"当前环境"常量，随 IDE 选中环境走）；
 * - 老基础库没有该常量 → 回退为不传 env，保持原有行为。
 * 与 FriendService 使用同一判定，避免两处 init 环境不一致导致串档。
 */
export function ensureCloud() {
  if (_cloudInited) return true;
  if (!hasCloudApi()) return false;
  try {
    const envId = cfg().cloud?.env;
    const initOptions = { traceUser: true };
    if (envId) initOptions.env = envId;
    else if (wx.cloud.DYNAMIC_CURRENT_ENV) initOptions.env = wx.cloud.DYNAMIC_CURRENT_ENV;
    wx.cloud.init(initOptions);
    _cloudInited = true;
    return true;
  } catch (err) {
    console.warn('[AuthService] wx.cloud.init 失败', err);
    return false;
  }
}

/** 本地存储读写（wx 与浏览器双通道） */
function readStore(key) {
  try {
    if (typeof wx !== 'undefined' && wx.getStorageSync) return wx.getStorageSync(key) || '';
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key) || '';
  } catch (err) { /* 存储不可用视为无缓存 */ }
  return '';
}
function writeStore(key, value) {
  try {
    if (typeof wx !== 'undefined' && wx.setStorageSync) wx.setStorageSync(key, value);
    else if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch (err) { /* 存储失败不影响登录 */ }
}

/** 读取本地缓存身份；过期、旧格式或不可用返回 null */
export function getCachedIdentity() {
  const raw = readStore(IDENTITY_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data.accountId || Date.now() - Number(data.cachedAt || 0) > CACHE_TTL_MS) return null;
    return data;
  } catch (err) {
    return null;
  }
}

/** 清除缓存（切换账号 / 测试用）；同时清掉 v0.86 遗留的明文 openid 键 */
export function clearCache() {
  const keys = [IDENTITY_KEY, LOCAL_UID_KEY, LEGACY_OPENID_KEY, LEGACY_PROFILE_KEY];
  try {
    if (typeof wx !== 'undefined' && wx.removeStorageSync) {
      keys.forEach(k => wx.removeStorageSync(k));
    } else if (typeof localStorage !== 'undefined') {
      keys.forEach(k => localStorage.removeItem(k));
    }
  } catch (err) { /* 忽略 */ }
  _lastResult = null;
}

/** 生成本地游客身份：u_<时间戳>_<随机>，不带 wx_ 前缀，也不冒充 openid */
function localIdentity() {
  let localUid = readStore(LOCAL_UID_KEY);
  if (!localUid) {
    localUid = 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    writeStore(LOCAL_UID_KEY, localUid);
  }
  return {
    ok: true,
    source: 'local',
    accountId: localUid,
    uid: localUid,
    playerId: '', // 游客不进运营平台，不带 wx_ 前缀
    isNew: false,
    profile: { nickName: '真心农场主', avatar: '🌾', level: 1, title: '新农夫' },
  };
}

/** 包装 wx.login：只建立登录态，code 不上传、不落库（身份由云函数上下文保证） */
function wxLogin() {
  return new Promise((resolve) => {
    if (typeof wx === 'undefined' || typeof wx.login !== 'function') return resolve(false);
    try {
      wx.login({ success: () => resolve(true), fail: () => resolve(false) });
    } catch (err) {
      resolve(false);
    }
  });
}

/** 调用 hfLogin 云函数 */
function callCloud(action, data = {}) {
  return new Promise((resolve) => {
    if (!ensureCloud()) return resolve(null);
    try {
      wx.cloud.callFunction({
        name: 'hfLogin',
        data: { action, ...data },
        success: (res) => resolve(res?.result ?? null),
        fail: (err) => {
          console.warn('[AuthService] 云函数调用失败，降级本地:', action, err);
          resolve(null);
        },
      });
    } catch (err) {
      resolve(null);
    }
  });
}

/**
 * 登录：优先本地缓存 → 云端 hfLogin → 本地降级。
 * 并发调用共享同一个 Promise，避免启动期重复 init / 重复调云函数。
 * 永不抛异常、永不 await 主循环。
 */
export function login() {
  if (_inflight) return _inflight;
  if (_lastResult?.source === 'cloud' && Date.now() - Number(_lastResult.cachedAt || 0) < CACHE_TTL_MS) {
    return Promise.resolve(_lastResult);
  }
  const cached = getCachedIdentity();
  if (cached) {
    _lastResult = cached;
    return Promise.resolve(cached);
  }

  _inflight = (async () => {
    if (!isCloudEnabled()) {
      _lastResult = localIdentity();
      return _lastResult;
    }
    await wxLogin(); // 即使失败也继续试云函数（云调用会自行建立登录态）
    const res = await callCloud('login');
    if (res?.ok && (res.accountId || res.openid)) {
      // openid 只在内存里短暂存在，用于一次性绑定；落盘的是剔除隐私字段的白名单对象。
      // 兼容尚未重部署的旧版云函数：它没有返回 accountId 时由 openid 现场派生。
      const accountId = String(res.accountId || ('acc_' + res.openid));
      _lastResult = {
        ...toCacheIdentity({
          accountId,
          uid: res.uid || accountId,
          playerId: res.playerId || ('wx_' + accountId),
          isNew: res.isNew,
          profile: res.profile,
        }),
        // 仅内存：调用方据此完成一次性绑定后不要再读这个字段，也不要写进任何存档
        openid: res.openid || '',
      };
      writeStore(IDENTITY_KEY, JSON.stringify(toCacheIdentity(_lastResult)));
      return _lastResult;
    }
    _lastResult = localIdentity();
    return _lastResult;
  })();

  _inflight.finally(() => { _inflight = null; });
  return _inflight;
}

/** 同步展示字段到云端（等级/称号），失败静默；local 身份直接跳过 */
export function syncProfile(profile = {}) {
  if (!isCloudEnabled()) return Promise.resolve(null);
  const cached = getCachedIdentity();
  if (!cached || cached.source !== 'cloud') return Promise.resolve(null);
  return callCloud('sync', {
    nickName: profile.nickName,
    avatar: profile.avatar,
    level: profile.level,
    title: profile.title,
  });
}

/**
 * 游客账号 → 微信账号升级（项目资产《微信接入-程序执行手册》§2.2）。
 *
 * 游客身份（source='local'）是 `u_<时间戳>_<随机>`。玩家在 Loading 后完成微信隐私授权
 * 并拿到真实头像昵称时，清掉游客缓存重新走 hfLogin，由云函数服务端上下文取 OPENID
 * 生成正式账号 accountId = acc_<openid>；旧游客 uid 保留为 legacyUid。
 *
 * 幂等：已是 cloud 身份直接返回；云不可用时保持游客身份；升级失败还原游客缓存，
 * 避免下次启动生成新游客 id 造成本地身份漂移。
 */
export async function upgradeGuestToWechat() {
  const cached = getCachedIdentity();
  if (cached?.source === 'cloud') return cached;
  if (!isCloudEnabled()) return null;

  const guestUid = readStore(LOCAL_UID_KEY);
  clearCache();
  const fresh = await login();
  if (fresh?.source === 'cloud') {
    return { ...fresh, legacyUid: guestUid || '' };
  }

  // 云登录失败：把原游客 uid 写回，保证身份稳定
  if (guestUid) writeStore(LOCAL_UID_KEY, guestUid);
  _lastResult = localIdentity();
  return null;
}

/** 只读诊断：设置面板 / 测试 / 交付文档核对当前登录模式（不回显 openid） */
export function getStatus() {
  const c = cfg();
  return {
    cloudEnabled: isCloudEnabled(),
    cloudApi: hasCloudApi(),
    initialized: _cloudInited,
    functionName: 'hfLogin',
    env: c.cloud?.env || '(DYNAMIC_CURRENT_ENV)',
    cached: !!getCachedIdentity(),
    source: _lastResult?.source || 'none',
    accountId: _lastResult?.accountId || '',
    playerId: _lastResult?.playerId || '',
    hasOpenId: !!_lastResult?.openid,
  };
}

/** 测试用：重置内存状态（不动本地缓存，避免污染真实存档） */
export function reset() {
  _cloudInited = false;
  _inflight = null;
  _lastResult = null;
}

export default {
  hasCloudApi, isCloudEnabled, ensureCloud, getCachedIdentity, toCacheIdentity, clearCache,
  login, syncProfile, upgradeGuestToWechat, getStatus, reset,
};
