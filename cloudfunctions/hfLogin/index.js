/**
 * hfLogin 云函数 —— 微信登录 / 身份同步（v0.86）
 *
 * 微信云开发的登录态由平台私有协议维护：客户端 wx.login() 拿 code 只用于建立登录态，
 * 真正的身份识别在云函数里通过 cloud.getWXContext() 拿到 OPENID / UNIONID /
 * APPID，绝不能信任客户端传来的 openid（伪造身份）。
 *
 * data.action 约定：
 *   init   -> { ok:true, collections:[...] }（幂等建 5 个数据库集合，IDE 云函数测试可直接调用）
 *   login  -> { ok:true, openid, unionid, isNew, profile:{ nickName, avatar, level, title } }
 *   sync   -> { ok:true, updatedAt }（把客户端等级/称号同步到云端档案）
 *   logout -> { ok:true }（仅记日志；云开发登录态由平台管理，服务端无 session 可销毁）
 *
 * 身份容错：openid 缺失（非微信调用 / 工具模拟）一律返回 { ok:false }，
 * 客户端降级为本地身份，游戏照常可玩，绝不把错误抛进主循环。
 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = 'hf_users';

/** v0.86：云函数启动时自动建齐所需集合，避免"集合不存在→写入失败→降级本地"的冷启动坑 */
const COLLECTIONS = ['hf_users', 'hf_visits', 'hf_purchases', 'hf_invites', 'hf_events'];
let _collectionsReady = false;

async function ensureCollections() {
  if (_collectionsReady) return;
  await Promise.all(COLLECTIONS.map(name =>
    db.createCollection(name).catch(() => {}) // 已存在会抛 -501001，幂等忽略
  ));
  _collectionsReady = true;
}

/** 默认档案：与 hfSocial.defaultProfile 同口径，保证好友/邮报冷启动有内容 */
function defaultProfile(openid) {
  return {
    _id: openid,
    nickName: '真心农场主',
    avatar: '🌾',
    level: 1,
    title: '新农夫',
    gold: 500,
    stall: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

/** 读取或首次创建档案；数据库不可用时返回内存档案，不让登录链路白屏 */
async function ensureProfile(openid) {
  const r = await db.collection(USERS).doc(openid).get().catch(() => null);
  if (r && r.data) return { profile: r.data, isNew: false };
  const profile = defaultProfile(openid);
  await db.collection(USERS).add({ data: profile }).catch(() => {});
  return { profile, isNew: true };
}

exports.main = async (event = {}) => {
  const action = String(event.action || 'login');

  // init 不要求微信身份：IDE 云函数测试可直接调用，用于部署后一次性建齐集合
  if (action === 'init') {
    try {
      await ensureCollections();
      return { ok: true, collections: COLLECTIONS.slice() };
    } catch (err) {
      console.error('[hfLogin] init', err);
      return { ok: false, msg: '建集合失败' };
    }
  }

  const ctx = cloud.getWXContext();
  const openid = ctx.OPENID;
  if (!openid) {
    return { ok: false, msg: '无法获取微信身份（非微信环境）' };
  }

  try {
    if (action === 'login') {
      await ensureCollections();
      const { profile, isNew } = await ensureProfile(openid);
      return {
        ok: true,
        openid,
        unionid: ctx.UNIONID || '',
        appid: ctx.APPID || '',
        isNew,
        profile: {
          nickName: profile.nickName || '真心农场主',
          avatar: profile.avatar || '🌾',
          level: Number(profile.level) || 1,
          title: profile.title || '新农夫',
        },
      };
    }

    if (action === 'sync') {
      // 只同步展示字段，openid / gold / stall 一律以服务端为准，防客户端刷值
      const patch = {
        nickName: String(event.nickName || '').slice(0, 20),
        avatar: String(event.avatar || '').slice(0, 20),
        level: Math.min(60, Math.max(1, Math.floor(Number(event.level) || 1))),
        title: String(event.title || '').slice(0, 20),
        updatedAt: Date.now(),
      };
      await ensureProfile(openid);
      await db.collection(USERS).doc(openid).update({ data: patch }).catch(() => {});
      return { ok: true, updatedAt: patch.updatedAt };
    }

    if (action === 'logout') {
      console.info('[hfLogin] logout', openid);
      return { ok: true };
    }

    return { ok: false, msg: '未知 action: ' + action };
  } catch (err) {
    console.error('[hfLogin]', action, err);
    return { ok: false, msg: '云端登录服务异常' };
  }
};
