/**
 * v0.54 好友数据服务（云 + 本地兜底）
 *
 * 设计目标：游戏逻辑只依赖本模块暴露的异步接口，不直接碰 wx.cloud。
 * 云端未配置 / 预览环境 / 云函数异常时全部返回 null，由 GameState 走本地模拟数据，
 * 保证「摩若」始终可访问，好友玩法不会因为后端缺失而白屏。
 *
 * 微信云函数统一入口 hfSocial，data.action 约定：
 *   list     -> { friends: [{ id, name, avatar, level, title }] }
 *   visit    -> { farm: { gold, crops, animals, workshops, stall:[{goodId,price,stock}] } }
 *               （recordOnly=true 时只记访问日志，可返回 {}）
 *   purchase -> { ok:true } | { ok:false, msg:'库存不足' }
 *   invite    -> { inviteCode:'HF-XXXX' }
 *   newspaper -> { listings:[{ ownerId, ownerName, ownerAvatar, ownerLevel, ownerTitle,
 *                              goodId, qty, price }] }
 */

import {
  getSocialConfig, getMoruoConfig, getStallGoods, getGoods, getGood,
  getGoodUnlockLevel, getNewspaperConfig, getStallItemConfig,
} from '../data/ConfigLoader.js';

let _cloudTried = false;
let _cloudReady = false;

/**
 * v0.88：云端档案的 avatar 可能是微信 CDN URL（玩家授权后的真实头像）。
 * 主域不能读取好友关系链头像，列表里统一降级为 emoji 占位，避免把 URL 当文字画出；
 * 真实微信好友头像只在开放数据域的 sharedCanvas 上呈现。
 */
function safeAvatar(value) {
  const s = String(value || '');
  if (!s) return '🌱';
  if (/^https?:\/\//i.test(s)) return '🌾';
  return s.slice(0, 4);
}

/**
 * 云端接入诊断。env 留空 = 使用 wx.cloud.DYNAMIC_CURRENT_ENV（官方当前环境常量），
 * 不再把 env 非空当作硬条件；发布时在 configs.js 填正式 envId 即可三处对齐。
 */
export function getCloudStatus() {
  const cfg = getSocialConfig();
  const enabled = !!cfg.cloud?.enabled;
  const env = cfg.cloud?.env || '';
  const functionName = cfg.cloud?.functionName || 'hfSocial';
  const apiAvailable = typeof wx !== 'undefined' && !!wx.cloud && typeof wx.cloud.callFunction === 'function';
  let reason = '';
  if (!enabled) reason = 'cloud.enabled=false（本地模式）';
  else if (!apiAvailable) reason = '当前环境不支持 wx.cloud（浏览器预览）';
  else if (!env) reason = '使用 DYNAMIC_CURRENT_ENV（IDE 当前环境，未固化 envId）';
  return {
    enabled, env, functionName, apiAvailable,
    usingDefaultEnv: !env,
    ready: enabled && apiAvailable,
    initialized: _cloudReady,
    reason,
  };
}

/** 是否具备可用的云端好友条件（配置开关 + wx.cloud API 齐全；env 可留空走默认环境） */
export function isCloudEnabled() { return getCloudStatus().ready; }

/** 云函数调用：任何异常都降级为 null，绝不把后端故障抛进游戏主循环 */
async function call(action, data = {}) {
  if (!isCloudEnabled()) return null;
  const cfg = getSocialConfig();
  try {
    if (!_cloudReady) {
      if (!_cloudTried) {
        _cloudTried = true;
        // 与 AuthService.ensureCloud 同一口径：配置 envId 优先，否则用官方当前环境常量
        const initOptions = { traceUser: true };
        if (cfg.cloud.env) initOptions.env = cfg.cloud.env;
        else if (wx.cloud.DYNAMIC_CURRENT_ENV) initOptions.env = wx.cloud.DYNAMIC_CURRENT_ENV;
        wx.cloud.init(initOptions);
      }
      _cloudReady = true;
    }
    const res = await wx.cloud.callFunction({
      name: cfg.cloud.functionName || 'hfSocial',
      data: { action, ...data },
    });
    return res?.result ?? null;
  } catch (err) {
    console.warn('[FriendService] 云端调用失败，已降级本地:', action, err);
    return null;
  }
}

/* ==================== v0.59 农场邮报 ==================== */

/** 本地演示用的「全服其他玩家」——云端未配置时仍能完整演示 40 条邮报与参观 */
const POST_OWNERS = [
  { id: 'post_1', name: '麦田老伯', avatar: '🌾', level: 2, title: '见习农场主' },
  { id: 'post_2', name: '胡萝卜小姐', avatar: '🥕', level: 3, title: '熟练农场主' },
  { id: 'post_3', name: '面包师阿福', avatar: '🍞', level: 4, title: '农场达人' },
  { id: 'post_4', name: '养鸡专业户', avatar: '🐔', level: 2, title: '见习农场主' },
  { id: 'post_5', name: '玉米地邻居', avatar: '🌽', level: 3, title: '熟练农场主' },
  { id: 'post_6', name: '蛋糕店小雪', avatar: '🍰', level: 5, title: '田园大师' },
  { id: 'post_7', name: '牧场主大牛', avatar: '🐄', level: 4, title: '农场达人' },
  { id: 'post_8', name: '羊圈阿婆', avatar: '🐑', level: 5, title: '田园大师' },
  { id: 'post_9', name: '饲料厂老王', avatar: '🥣', level: 1, title: '新农夫' },
  { id: 'post_10', name: '木匠小陈', avatar: '🪵', level: 1, title: '新农夫' },
  { id: 'post_11', name: '菜园阿花', avatar: '🌱', level: 1, title: '新农夫' },
  { id: 'post_12', name: '丰收镇镇长', avatar: '🏡', level: 5, title: '田园大师' },
];

/** Fisher-Yates 洗牌：邮报每次打开都要重新随机整理，避免永远同一批 */
function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * 邮报统一过滤：道具必须存在、玩家等级可拥有、数量与总价合法。
 * 云端结果也过一遍，避免服务端口径漂移把高等级道具塞进低等级玩家邮报。
 */
export function filterNewspaperListings(listings, level, count = 40) {
  const playerLevel = Number(level) || 1;
  const cleaned = (Array.isArray(listings) ? listings : [])
    .map(l => ({
      ownerId: String(l.ownerId || l.ownerOpenid || ''),
      ownerName: l.ownerName || l.name || '农场好友',
      ownerAvatar: safeAvatar(l.ownerAvatar || l.avatar),
      ownerLevel: Number(l.ownerLevel || l.level) || 1,
      ownerTitle: l.ownerTitle || l.title || '新农夫',
      goodId: String(l.goodId || ''),
      qty: Math.floor(Number(l.qty ?? l.stock) || 0),
      price: Math.floor(Number(l.price) || 0),
      source: l.source || 'cloud',
    }))
    .filter(l => l.ownerId && getGood(l.goodId)
      && getGoodUnlockLevel(l.goodId) <= playerLevel
      && l.qty > 0 && l.price > 0);
  return shuffle(cleaned).slice(0, Math.max(1, Math.floor(Number(count) || 40)));
}

/** 本地兜底：按当前等级生成 40 条「全服玩家在售」情报，附带可直接参观的农场快照 */
function buildLocalNewspaper(level, count) {
  const playerLevel = Number(level) || 1;
  // GOODS 以道具 ID 为键、值对象本身不带 id，必须用 Object.keys 取 ID
  const allowedGoods = Object.keys(getGoods())
    .filter(id => getGoodUnlockLevel(id) <= playerLevel);
  const combos = [];
  POST_OWNERS.forEach((owner, oi) => {
    allowedGoods.forEach((goodId, gi) => {
      const rule = getStallItemConfig(goodId);
      const qty = Math.max(1, Math.min(rule.maxStack, 1 + ((oi * 7 + gi * 3) % 12)));
      const unit = Math.max(1, Math.min(rule.maxPrice, rule.defaultPrice + ((oi + gi) % 3)));
      combos.push({
        ownerId: owner.id, ownerName: owner.name, ownerAvatar: owner.avatar,
        ownerLevel: owner.level, ownerTitle: owner.title,
        goodId, qty, price: unit * qty, source: 'local',
      });
    });
  });
  const listings = filterNewspaperListings(shuffle(combos), playerLevel, count);

  const owners = {};
  for (const owner of POST_OWNERS) {
    owners[owner.id] = {
      friend: { ...owner, desc: '邮报上的农场主', source: 'newspaper', isSystem: false },
      farm: {
        gold: 320 + (Number(owner.id.split('_')[1]) || 0) * 37,
        crops: 4 + (Number(owner.id.split('_')[1]) || 0) % 5 * 2,
        animals: Math.max(0, ((Number(owner.id.split('_')[1]) || 0) - 1) % 4),
        workshops: ((Number(owner.id.split('_')[1]) || 0) % 3),
        stall: [], source: 'newspaper',
      },
    };
  }
  for (const l of listings) {
    const owner = owners[l.ownerId];
    if (owner) owner.farm.stall.push({ goodId: l.goodId, price: Math.max(1, Math.round(l.price / l.qty)), stock: l.qty });
  }
  return { listings, owners, source: 'local' };
}

/** 云端邮报；不可用时走本地 40 条兜底，保证任何环境都能点开参观 */
export async function getNewspaper(level = 1, count) {
  const cfg = getNewspaperConfig();
  const limit = Math.max(1, Math.floor(Number(count) || cfg.count));
  const res = await call(cfg.action, { level, count: limit });
  if (res && Array.isArray(res.listings)) {
    const owners = {};
    for (const l of res.listings) {
      const ownerId = String(l.ownerId || l.ownerOpenid || '');
      if (!ownerId || owners[ownerId]) continue;
      owners[ownerId] = {
        friend: {
          id: ownerId, name: l.ownerName || l.name || '农场好友',
          avatar: safeAvatar(l.ownerAvatar || l.avatar),
          level: Number(l.ownerLevel || l.level) || 1,
          title: l.ownerTitle || l.title || '新农夫',
          desc: '邮报上的农场主', source: 'cloud', isSystem: false,
        },
        farm: null, // 云端好友 visit 时按 ownerId 实时拉取
      };
    }
    const listings = filterNewspaperListings(res.listings, level, limit);
    if (listings.length) return { listings, owners, source: 'cloud' };
  }
  return buildLocalNewspaper(level, limit);
}

/** 固定系统好友摩若（每个玩家都有，云端列表里也强制保留这一位） */
export function getMoruoFriend() {
  const m = getMoruoConfig();
  return {
    id: m.id || 'moruo',
    name: m.name || '摩若',
    avatar: m.avatar || '🌻',
    level: Number(m.level) || 1,
    title: m.title || '新农夫',
    desc: m.desc || '系统好友',
    gold: Number(m.gold) || 0,
    source: 'system',
    isSystem: true,
  };
}

/** 摩若农场的本地快照（含摊位商品，库存由 GameState 管理以便持久化） */
export function getMoruoFarm() {
  const m = getMoruoConfig();
  return {
    gold: Number(m.gold) || 0,
    crops: Number(m.farm?.crops) || 0,
    animals: Number(m.farm?.animals) || 0,
    workshops: Number(m.farm?.workshops) || 0,
    stall: getStallGoods(),
    source: 'local',
  };
}

/** 云端真实好友列表；不可用时返回 null（由上层只展示摩若） */
export async function listCloudFriends() {
  const res = await call('list');
  if (!res || !Array.isArray(res.friends)) return null;
  return res.friends
    .map(f => ({
      id: String(f.id || f.openid || ''),
      name: f.name || '农场好友',
      avatar: safeAvatar(f.avatar),
      level: Number(f.level) || 1,
      title: f.title || '新农夫',
      desc: f.desc || '云端好友',
      source: 'cloud',
      isSystem: false,
    }))
    .filter(f => f.id && f.id !== 'moruo');
}

/** 云端好友农场快照；摩若或云端不可用返回 null */
export async function fetchFarm(friendId) {
  if (friendId === 'moruo') return null;
  const res = await call('visit', { friendId });
  if (!res || !res.farm) return null;
  return { ...res.farm, stall: Array.isArray(res.farm.stall) ? res.farm.stall : [], source: 'cloud' };
}

/** 记录访问（仅云端好友，失败不影响本地体验） */
export function recordVisit(friendId) {
  // v0.59：邮报里的本地玩家（post_*）不需要云端访问日志
  if (friendId === 'moruo' || String(friendId).startsWith('post_')) return Promise.resolve(null);
  return call('visit', { friendId, recordOnly: true });
}

/** 购买结算：null=本地模式由 GameState 自结算；{ok:false}=云端拒绝 */
export function submitPurchase(friendId, goodId, qty) {
  if (friendId === 'moruo' || String(friendId).startsWith('post_')) return Promise.resolve(null);
  return call('purchase', { friendId, goodId, qty });
}

/** 生成邀请信息（云端优先，本地给固定文案） */
export async function sendInvite() {
  const res = await call('invite');
  return { ok: true, inviteCode: res?.inviteCode || 'HF-MORUO' };
}

/**
 * v0.88：把自己的农场摘要写入微信托管数据（wx.setUserCloudStorage）。
 * 只有托管过数据的玩家才会被微信视为「玩过本游戏」，才会出现在好友的开放数据域列表里。
 * 单条 value 限制 1KB，摘要固定 5 个数字字段，远低于上限；失败静默降级。
 */
export function publishFarmSummary(summary = {}) {
  if (typeof wx === 'undefined' || typeof wx.setUserCloudStorage !== 'function') {
    return Promise.resolve(false);
  }
  const toInt = (v, min = 0) => Math.max(min, Math.floor(Number(v) || 0));
  const farm = {
    lv: toInt(summary.lv, 1),
    gold: toInt(summary.gold),
    crops: toInt(summary.crops),
    animals: toInt(summary.animals),
    workshops: toInt(summary.workshops),
  };
  const value = JSON.stringify(farm);
  if (value.length > 900) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      wx.setUserCloudStorage({
        KVDataList: [{ key: 'farm', value }],
        success: () => resolve(true),
        fail: () => resolve(false),
      });
    } catch (err) {
      resolve(false);
    }
  });
}

export default {
  isCloudEnabled, getCloudStatus, getMoruoFriend, getMoruoFarm, listCloudFriends,
  fetchFarm, recordVisit, submitPurchase, sendInvite,
  getNewspaper, filterNewspaperListings, publishFarmSummary,
};
