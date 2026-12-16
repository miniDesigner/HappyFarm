/**
 * v0.92 微信账号服务 —— 真实头像 / 昵称（主域）
 *
 * 官方口径（2026-04 文档）：
 * 1. 首次获取必须用 wx.createUserInfoButton 让用户主动点击授权，
 *    wx.authorize({scope:'scope.userInfo'}) 不会弹授权窗；
 * 2. 已授权时可用 wx.getUserInfo 直接取，避免每次都弹按钮；
 * 3. createUserInfoButton 要求用户已同意隐私协议（MP 后台配置 + 游戏内授权交互）。
 *
 * 设计原则：
 * - 只处理「玩家自己」的头像昵称，数据可同步到自有云函数；
 * - 好友头像昵称属于关系链数据，主域不可读取，另走开放数据域（见 OpenDataBridge）；
 * - 浏览器预览 / 未授权 / API 缺失一律降级为 null，游戏主循环不阻塞；
 * - 授权按钮由调用方传入屏幕逻辑坐标 rect，随用随建、拿到数据立即销毁，不吞其他点击。
 */

const PROFILE_KEY = 'happyfarm_wxprofile_v1';

/**
 * 微信资料字段白名单（新项目流程规范 B-3 / 微信接入 AI 手册 §3.3）。
 * 只保留展示与统计需要的字段；openid / unionId 绝不进入本档案。
 */
export const WX_PROFILE_FIELDS = Object.freeze([
  'nickName', 'avatarUrl', 'gender', 'language', 'city', 'province',
  'country', 'source', 'authorizedAt',
]);

let _profile = null;
let _button = null;
let _avatarImage = null;
let _avatarUrl = '';
let _avatarReady = false;
let _inflight = false;

function hasWx() {
  return typeof wx !== 'undefined';
}

function readCache() {
  try {
    const raw = hasWx() && wx.getStorageSync
      ? wx.getStorageSync(PROFILE_KEY)
      : (typeof localStorage !== 'undefined' ? localStorage.getItem(PROFILE_KEY) : '');
    const p = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw;
    return p && p.nickName ? p : null;
  } catch (err) {
    return null;
  }
}

function writeCache(profile) {
  try {
    const val = JSON.stringify(profile);
    if (hasWx() && wx.setStorageSync) wx.setStorageSync(PROFILE_KEY, val);
    else if (typeof localStorage !== 'undefined') localStorage.setItem(PROFILE_KEY, val);
  } catch (err) { /* 缓存失败不影响展示 */ }
}

function normalize(info) {
  if (!info) return null;
  const nickName = String(info.nickName || '').slice(0, 20);
  const avatarUrl = String(info.avatarUrl || '');
  if (!nickName && !avatarUrl) return null;
  return {
    nickName: nickName || '微信玩家',
    avatarUrl,
    gender: Number(info.gender) || 0,
    language: String(info.language || 'zh_CN').slice(0, 16),
    city: String(info.city || '').slice(0, 32),
    province: String(info.province || '').slice(0, 32),
    country: String(info.country || '').slice(0, 32),
    source: 'wechat',
    authorizedAt: Number(info.authorizedAt) || Date.now(),
  };
}

/** 已缓存的微信资料（同步读，未授权返回 null） */
export function getProfile() {
  if (_profile) return _profile;
  _profile = readCache();
  return _profile;
}

/** 是否拿到过真实微信资料 */
export function hasProfile() {
  return !!getProfile()?.avatarUrl;
}

/** 查询 scope.userInfo 授权状态（API 缺失视为未授权） */
export function isAuthorized() {
  return new Promise((resolve) => {
    if (!hasWx() || typeof wx.getSetting !== 'function') return resolve(false);
    try {
      wx.getSetting({
        success: (res) => resolve(!!res?.authSetting?.['scope.userInfo']),
        fail: () => resolve(false),
      });
    } catch (err) {
      resolve(false);
    }
  });
}

function saveProfile(profile) {
  const p = normalize(profile);
  if (!p) return null;
  _profile = p;
  writeCache(p);
  destroyAuthButton();
  return p;
}

/** 已授权时直接读取（昵称头像可能被用户改过，每次启动取一次） */
export function fetchIfAuthorized() {
  return isAuthorized().then((ok) => {
    if (!ok || !hasWx() || typeof wx.getUserInfo !== 'function') return getProfile();
    return new Promise((resolve) => {
      try {
        wx.getUserInfo({
          success: (res) => resolve(saveProfile(res?.userInfo) || getProfile()),
          fail: () => resolve(getProfile()),
        });
      } catch (err) {
        resolve(getProfile());
      }
    });
  });
}

/**
 * 创建微信授权按钮。rect 为屏幕逻辑坐标 {left, top, width, height}。
 * 仅首次授权需要；拿到 userInfo 后立即销毁按钮，避免遮挡游戏点击。
 */
export function requestAuthButton(rect = {}, onSuccess = null) {
  if (!hasWx() || typeof wx.createUserInfoButton !== 'function') return Promise.resolve(null);
  if (_inflight) return Promise.resolve(null);
  destroyAuthButton();
  _inflight = true;
  return new Promise((resolve) => {
    try {
      const style = {
        left: Math.max(0, Number(rect.left) || 0),
        top: Math.max(0, Number(rect.top) || 0),
        width: Math.max(40, Number(rect.width) || 80),
        height: Math.max(30, Number(rect.height) || 36),
        lineHeight: Math.max(30, Number(rect.height) || 36),
        backgroundColor: 'rgba(46,122,59,0.92)',
        color: '#ffffff',
        textAlign: 'center',
        fontSize: 12,
        borderRadius: 8,
      };
      _button = wx.createUserInfoButton({ type: 'text', text: '使用微信头像昵称', style });
      _button.onTap((res) => {
        const ok = typeof res?.errMsg === 'string' && res.errMsg.indexOf(':ok') > -1;
        const p = ok ? saveProfile(res.userInfo || res) : null;
        _inflight = false;
        destroyAuthButton();
        if (p && typeof onSuccess === 'function') onSuccess(p);
        resolve(p);
      });
      resolve(null); // 按钮已创建，实际资料在 onTap 里异步返回
    } catch (err) {
      _inflight = false;
      destroyAuthButton();
      resolve(null);
    }
  });
}

/** 通用 wx 回调式 API → Promise（微信 API 均为 callback 风格，不用 then/catch） */
function callWx(name, options = {}) {
  return new Promise((resolve, reject) => {
    if (!hasWx() || typeof wx[name] !== 'function') {
      reject(new Error(name + ' unavailable'));
      return;
    }
    try {
      wx[name]({
        ...options,
        success: (res) => resolve(res),
        fail: (err) => reject(err),
      });
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * v0.89 主动拉起系统隐私弹窗。
 * 旧基础库没有该 API 时返回 true，交给平台隐私弹窗组件在首次调用标准 API 时曝光。
 * 玩家拒绝 → false，调用方静默降级游客资料，不阻塞游戏。
 */
export async function ensurePrivacyAuthorized() {
  if (!hasWx() || typeof wx.requirePrivacyAuthorize !== 'function') return true;
  try {
    await callWx('requirePrivacyAuthorize');
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * v0.89 静默取真实资料：小游戏官方通道是 wx.getUserInfo（隐私同意后无需点游戏内按钮）。
 * wx.getUserProfile 真机只回灰头像 +「微信用户」，仅在非小游戏容器兜底。
 * 过滤微信默认资料，避免把假昵称写进档案误判为授权成功。
 */
export async function fetchAuthorizedUserProfile() {
  if (!hasWx()) return null;
  if (typeof wx.getUserInfo === 'function') {
    try {
      const res = await callWx('getUserInfo', { withCredentials: false, lang: 'zh_CN' });
      const p = saveProfile(res?.userInfo || res);
      if (p && p.nickName !== '微信用户' && p.nickName !== '微信玩家') return p;
    } catch (err) { /* 未授权 / 隐私拒绝 → 尝试下一条通道 */ }
  }
  if (typeof wx.getUserProfile === 'function') {
    try {
      const res = await callWx('getUserProfile', {
        desc: '用于展示玩家昵称头像', lang: 'zh_CN',
      });
      const p = saveProfile(res?.userInfo || res);
      if (p && p.nickName !== '微信用户' && p.nickName !== '微信玩家') return p;
    } catch (err) { /* 小游戏容器通常无此 API，静默降级 */ }
  }
  return null;
}

/**
 * v0.89 启动即授权主路径（项目资产《微信接入-程序执行手册》§3.1）：
 * 已授权 → 静默刷新；未授权 → 系统隐私弹窗 → 同意后 getUserInfo。
 * 任何失败、拒绝、API 缺失一律 resolve(null)，由调用方保留游客资料。
 */
export async function autoFetchProfile() {
  if (!hasWx()) return null;
  try {
    const authorized = await isAuthorized();
    if (!authorized) {
      const ok = await ensurePrivacyAuthorized();
      if (!ok) return null;
    }
    return await fetchAuthorizedUserProfile();
  } catch (err) {
    return null;
  }
}

/** 销毁授权按钮（面板关闭 / 拿到资料后调用） */
export function destroyAuthButton() {
  if (_button) {
    try { if (typeof _button.destroy === 'function') _button.destroy(); } catch (err) { /* 忽略 */ }
    _button = null;
  }
  _inflight = false;
}

/** 是否有授权按钮在屏幕上（供渲染层判断是否画占位提示） */
export function hasAuthButton() {
  return !!_button;
}

/**
 * 取得可 drawImage 的头像 Image；未加载完成返回 null（主循环下一帧会再取）。
 * 微信头像 URL 属微信 CDN，开放数据域与 wx.createImage 均可加载。
 */
export function getAvatarImage() {
  const p = getProfile();
  if (!p?.avatarUrl || !hasWx() || typeof wx.createImage !== 'function') return null;
  if (_avatarReady && _avatarUrl === p.avatarUrl) return _avatarImage;
  _avatarReady = false;
  _avatarUrl = p.avatarUrl;
  try {
    const img = wx.createImage();
    img.onload = () => { _avatarImage = img; _avatarReady = true; };
    img.onerror = () => { _avatarReady = false; };
    img.src = p.avatarUrl;
  } catch (err) { /* 头像加载失败用占位 */ }
  return null;
}

/** 清除资料（切换账号 / 测试用） */
export function reset() {
  destroyAuthButton();
  _profile = null;
  _avatarImage = null;
  _avatarUrl = '';
  _avatarReady = false;
}

export default {
  WX_PROFILE_FIELDS, getProfile, hasProfile, isAuthorized, fetchIfAuthorized,
  ensurePrivacyAuthorized, fetchAuthorizedUserProfile, autoFetchProfile,
  requestAuthButton, destroyAuthButton, hasAuthButton, getAvatarImage, reset,
};
