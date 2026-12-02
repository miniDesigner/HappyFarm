/**
 * v0.86 微信登录服务（云开发默认环境 / 全链路可降级）
 *
 * 设计原则：
 * 1. 云环境由微信开发者工具当前选中的环境决定：wx.cloud.init 不传 env。
 *    切换环境只需在 IDE 里点选，不用改代码、不用重新上传。
 * 2. wx.login() 只负责建立微信登录态（拿 code），身份识别交给云函数
 *    cloud.getWXContext().OPENID —— 客户端传来的 openid 一概不信任。
 * 3. openid 缓存在本地，短时间内重复启动不重复走云函数；缓存失败不影响游戏。
 * 4. 浏览器预览 / 云函数未部署 / 网络异常一律降级为 local 身份，
 *    游戏主循环永不因登录失败而阻塞或白屏。
 *
 * 云函数约定：hfLogin，data.action = login | sync | logout
 */

import { getSocialConfig } from '../data/ConfigLoader.js';

const OPENID_KEY = 'happyfarm_openid_v1';
const PROFILE_KEY = 'happyfarm_profile_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 小时内复用本地身份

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

/** 幂等初始化：不传 env = 使用 IDE 当前选中的默认云环境 */
export function ensureCloud() {
  if (_cloudInited) return true;
  if (!hasCloudApi()) return false;
  try {
    wx.cloud.init({ traceUser: true });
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

/** 读取本地缓存身份；过期或不可用返回 null */
export function getCachedIdentity() {
  const raw = readStore(PROFILE_KEY);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data.openid || Date.now() - Number(data.cachedAt || 0) > CACHE_TTL_MS) return null;
    return data;
  } catch (err) {
    return null;
  }
}

/** 清除缓存（切换账号 / 测试用） */
export function clearCache() {
  try {
    if (typeof wx !== 'undefined' && wx.removeStorageSync) {
      wx.removeStorageSync(OPENID_KEY);
      wx.removeStorageSync(PROFILE_KEY);
    } else if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(OPENID_KEY);
      localStorage.removeItem(PROFILE_KEY);
    }
  } catch (err) { /* 忽略 */ }
  _lastResult = null;
}

/** 生成本地身份：云端不可用时仍能显示一个稳定的玩家标识 */
function localIdentity() {
  let localId = readStore(OPENID_KEY);
  if (!localId) {
    localId = 'local_' + Math.random().toString(36).slice(2, 10);
    writeStore(OPENID_KEY, localId);
  }
  return {
    ok: true,
    source: 'local',
    openid: localId,
    unionid: '',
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
    if (res?.ok && res.openid) {
      _lastResult = {
        ok: true,
        source: 'cloud',
        openid: res.openid,
        unionid: res.unionid || '',
        appid: res.appid || '',
        isNew: !!res.isNew,
        profile: res.profile || {},
        cachedAt: Date.now(),
      };
      writeStore(OPENID_KEY, _lastResult.openid);
      writeStore(PROFILE_KEY, JSON.stringify(_lastResult));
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

/** 只读诊断：设置面板 / 测试 / 交付文档核对当前登录模式 */
export function getStatus() {
  const c = cfg();
  return {
    cloudEnabled: isCloudEnabled(),
    cloudApi: hasCloudApi(),
    initialized: _cloudInited,
    functionName: 'hfLogin',
    env: c.cloud?.env || '(IDE 默认环境)',
    cached: !!getCachedIdentity(),
    source: _lastResult?.source || 'none',
    openid: _lastResult?.openid || '',
  };
}

/** 测试用：重置内存状态（不动本地缓存，避免污染真实存档） */
export function reset() {
  _cloudInited = false;
  _inflight = null;
  _lastResult = null;
}

export default {
  hasCloudApi, isCloudEnabled, ensureCloud, getCachedIdentity, clearCache,
  login, syncProfile, getStatus, reset,
};
