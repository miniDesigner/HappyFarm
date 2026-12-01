/**
 * hfSocial 云函数 —— 好友 / 邮报 / 摊位（v0.78 骨架版）
 *
 * 与客户端 src/services/FriendService.js 的 call(action, data) 一一对应：
 *   list      -> { friends:[{ id, name, avatar, level, title }] }
 *   visit     -> { farm:{ gold, crops, animals, workshops, stall:[{goodId,price,stock}] } }
 *                recordOnly=true 时只写访问日志，返回 {}
 *   purchase  -> { ok:true } | { ok:false, msg }
 *   invite    -> { inviteCode:'HF-XXXX' }
 *   newspaper -> { listings:[{ ownerId, ownerName, ownerAvatar, ownerLevel, ownerTitle,
 *                               goodId, qty, price }] }  price 为总价，客户端按 price/qty 反推单价
 *
 * 身份一律从 cloud.getWXContext().OPENID 取，绝不信任客户端传来的 openid。
 * 云端异常统一返回 {ok:false,msg}，由客户端降级本地摩若/邮报，不把错误抛进游戏主循环。
 *
 * ⚠️ 购买结算为骨架版：只扣卖家库存并记流水，买家金币由客户端扣。
 *    正式上线前必须改为云函数内双向事务结算，否则可被篡改客户端刷金币。
 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

const USERS = 'hf_users';
const VISITS = 'hf_visits';
const PURCHASES = 'hf_purchases';
const INVITES = 'hf_invites';

/**
 * Demo 种子档案：新玩家首次调用时写入一份最小可用资料 + 摊位商品。
 * 正式版应改由客户端 syncProfile 上传昵称/等级/真实摊位，取代这份种子数据。
 */
const SEED_STALL = [
  { goodId: 'wheat', price: 5, stock: 6 },
  { goodId: 'corn', price: 15, stock: 4 },
  { goodId: 'egg', price: 10, stock: 5 },
  { goodId: 'bread', price: 24, stock: 3 },
];

function defaultProfile(openid) {
  return {
    _id: openid,
    nickName: '农场好友',
    avatar: '🌱',
    level: 1,
    title: '新农夫',
    gold: 500,
    stall: SEED_STALL.map(s => ({ ...s })),
    updatedAt: Date.now(),
  };
}

/** 读取或首次创建玩家档案；数据库不可用时返回内存档案，不让好友链路白屏 */
async function ensureProfile(openid) {
  if (!openid) return null;
  const r = await db.collection(USERS).doc(openid).get().catch(() => null);
  if (r && r.data) return r.data;
  const profile = defaultProfile(openid);
  await db.collection(USERS).add({ data: profile }).catch(() => {});
  return profile;
}

/** 好友列表：排除自己，最多 50 人 */
async function list(openid) {
  await ensureProfile(openid);
  const r = await db.collection(USERS).limit(50).get();
  const friends = r.data
    .filter(u => u._id !== openid)
    .map(u => ({
      id: u._id,
      name: u.nickName || '农场好友',
      avatar: u.avatar || '🌱',
      level: Number(u.level) || 1,
      title: u.title || '新农夫',
    }));
  return { friends };
}

/** 访问好友农场；recordOnly 只记日志不拉快照 */
async function visit(openid, event) {
  const friendId = String(event.friendId || '');
  if (!friendId) return { farm: null };
  if (event.recordOnly) {
    await db.collection(VISITS).add({
      data: { visitor: openid, owner: friendId, ts: Date.now() },
    }).catch(() => {});
    return {};
  }
  const r = await db.collection(USERS).doc(friendId).get().catch(() => null);
  const u = r && r.data;
  if (!u) return { farm: null };
  return {
    farm: {
      gold: Number(u.gold) || 0,
      crops: 4,
      animals: 0,
      workshops: 0,
      stall: Array.isArray(u.stall) ? u.stall : [],
    },
  };
}

/** 购买：扣卖家摊位库存 + 写流水（买家金币仍由客户端扣，见文件头风险说明） */
async function purchase(openid, event) {
  const friendId = String(event.friendId || '');
  const goodId = String(event.goodId || '');
  const qty = Math.max(1, Math.floor(Number(event.qty) || 1));
  if (!friendId || !goodId) return { ok: false, msg: '参数不完整' };

  const r = await db.collection(USERS).doc(friendId).get().catch(() => null);
  const u = r && r.data;
  if (!u) return { ok: false, msg: '好友不存在' };
  const stall = Array.isArray(u.stall) ? u.stall : [];
  const idx = stall.findIndex(s => s.goodId === goodId);
  if (idx < 0) return { ok: false, msg: '好友摊位没有这件商品' };
  if ((Number(stall[idx].stock) || 0) < qty) return { ok: false, msg: '库存不足' };

  const updated = stall.map((s, i) => (i === idx ? { ...s, stock: Number(s.stock) - qty } : s));
  await db.collection(USERS).doc(friendId).update({
    data: { stall: updated, updatedAt: Date.now() },
  });
  await db.collection(PURCHASES).add({
    data: {
      buyer: openid, seller: friendId, goodId, qty,
      price: Number(stall[idx].price) || 0, ts: Date.now(),
    },
  });
  return { ok: true };
}

/** 邀请码：4 位大写字母数字，写 hf_invites */
async function invite(openid) {
  const code = 'HF-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  await db.collection(INVITES).add({ data: { _id: code, owner: openid, ts: Date.now() } }).catch(() => {});
  return { inviteCode: code };
}

/** 全服邮报：扫描玩家摊位生成在售情报，洗牌后截断；等级过滤交给客户端 */
async function newspaper(openid, event) {
  await ensureProfile(openid);
  const limit = Math.max(1, Math.min(200, Math.floor(Number(event.count) || 40)));
  const r = await db.collection(USERS).limit(100).get();
  const listings = [];
  for (const u of r.data) {
    for (const s of (Array.isArray(u.stall) ? u.stall : [])) {
      const qty = Math.max(0, Math.floor(Number(s.stock) || 0));
      const unit = Math.max(0, Math.floor(Number(s.price) || 0));
      if (!s.goodId || qty <= 0 || unit <= 0) continue;
      listings.push({
        ownerId: u._id,
        ownerName: u.nickName || '农场好友',
        ownerAvatar: u.avatar || '🌱',
        ownerLevel: Number(u.level) || 1,
        ownerTitle: u.title || '新农夫',
        goodId: s.goodId,
        qty,
        price: unit * qty, // 总价口径，与客户端 buildLocalNewspaper 一致
      });
    }
  }
  for (let i = listings.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [listings[i], listings[j]] = [listings[j], listings[i]];
  }
  return { listings: listings.slice(0, limit) };
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  try {
    switch (event.action) {
      case 'list': return await list(OPENID);
      case 'visit': return await visit(OPENID, event);
      case 'purchase': return await purchase(OPENID, event);
      case 'invite': return await invite(OPENID);
      case 'newspaper': return await newspaper(OPENID, event);
      default: return { ok: false, msg: '未知 action: ' + String(event.action || '') };
    }
  } catch (err) {
    console.error('[hfSocial]', event.action, err);
    return { ok: false, msg: '云端服务异常' };
  }
};
