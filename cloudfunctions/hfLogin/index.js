/**
 * hfLogin 云函数 —— 微信登录 / 身份同步（v0.92）
 *
 * 微信云开发的登录态由平台私有协议维护：客户端 wx.login() 拿 code 只用于建立登录态，
 * 真正的身份识别在云函数里通过 cloud.getWXContext() 拿到 OPENID，绝不能信任客户端传来的
 * openid（伪造身份）。UNIONID / APPID 仅服务端日志使用，不再回传客户端。
 *
 * 账号标识三层口径（新项目流程规范 §6.1 / 微信接入 AI 手册 §2.3）：
 *   云存档主键  accounts/profiles 业务主键 = acc_<openid>
 *   本地 uid    AccountManager uid = acc_<openid>
 *   埋点身份    hf_events.player_id = wx_acc_<openid>（仅 hfAnalytics 生成）
 * 客户端只保留派生 accountId；openid 仅本次绑定短暂使用，禁止写入本地账号记录、
 * 禁止用于统计上报。
 *
 * data.action 约定：
 *   init   -> { ok:true, collections:[...] }（幂等建集合，IDE 云函数测试可直接调用）
 *   login  -> { ok:true, accountId, uid, playerId, isNew, profile:{...} }
 *             （兼容字段 openid 仅供一次性绑定，客户端不得落盘）
 *   sync   -> { ok:true, updatedAt }（把客户端等级/称号同步到云端档案）
 *   load   -> { ok:true, exists:false } 或 { ok:true, exists:true, save, savedAt, version }
 *   save   -> { ok:true, savedAt, version } / { ok:true, skipped:true } / { ok:true, conflict:true, cloudSave }
 *   logout -> { ok:true }（仅记日志；云开发登录态由平台管理，服务端无 session 可销毁）
 *
 * 旧档迁移：历史版本的 hf_users / hf_saves 直接以原始 openid 作为 _id。读取时先查
 * acc_<openid>，未命中再查旧 id 并自动迁移到新主键，保证老玩家不丢档。
 *
 * 身份容错：openid 缺失（非微信调用 / 工具模拟）一律返回 { ok:false }，
 * 客户端降级为本地身份，游戏照常可玩，绝不把错误抛进主循环。
 */

const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const USERS = 'hf_users';
const SAVES = 'hf_saves';
const MAX_SAVE_BYTES = 512 * 1024; // 存档正常几十 KB，超限直接拒绝

/** 账号标识派生：云档/本地用 acc_ 前缀，埋点用 wx_acc_ 前缀（后者只在 hfAnalytics 生成） */
const accountIdOf = (openid) => 'acc_' + openid;
const playerIdOf = (openid) => 'wx_acc_' + openid;

/** v0.86：云函数启动时自动建齐所需集合，避免"集合不存在→写入失败→降级本地"的冷启动坑
 *  v0.87：新增 hf_saves（玩家完整存档），load/save 与 init 都会触发建表 */
const COLLECTIONS = ['hf_users', 'hf_visits', 'hf_purchases', 'hf_invites', 'hf_events', 'hf_saves'];
let _collectionsReady = false;

async function ensureCollections() {
  if (_collectionsReady) return;
  await Promise.all(COLLECTIONS.map(name =>
    db.createCollection(name).catch(() => {}) // 已存在会抛 -501001，幂等忽略
  ));
  _collectionsReady = true;
}

/**
 * 按新主键读取文档，未命中则回退历史 openid 主键并迁移到 acc_<openid>。
 * 迁移失败不阻断读取（旧档仍可正常返回），下次启动会再试一次。
 */
async function readMigrated(collection, openid) {
  const accountId = accountIdOf(openid);
  const fresh = await db.collection(collection).doc(accountId).get().catch(() => null);
  if (fresh?.data) return { data: fresh.data, id: accountId };
  const legacy = await db.collection(collection).doc(openid).get().catch(() => null);
  if (!legacy?.data) return { data: null, id: accountId };
  const migrated = { ...legacy.data, _id: accountId };
  delete migrated.openid;
  delete migrated.unionid;
  await db.collection(collection).add({ data: migrated }).catch(() => {});
  return { data: migrated, id: accountId, migrated: true };
}

/** 默认档案：与 hfSocial.defaultProfile 同口径，保证好友/邮报冷启动有内容 */
function defaultProfile(accountId) {
  return {
    _id: accountId,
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
  const accountId = accountIdOf(openid);
  const found = await readMigrated(USERS, openid);
  if (found.data) return { profile: found.data, isNew: false };
  const profile = defaultProfile(accountId);
  await db.collection(USERS).add({ data: profile }).catch(() => {});
  return { profile, isNew: true };
}

/**
 * v0.92：完整存档上云。一个 accountId 一份文档，读写都在云函数内完成，
 * 客户端不直连数据库。version 乐观锁：客户端必须带回上次读到的 version，
 * 不一致返回 409 + 云端档，由客户端做本地/云端/上次服务端三方合并，避免多设备静默覆盖。
 */
function sanitizeSave(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.player) return null;
  const fields = ['version', 'savedAt', 'player', 'settings', 'tiles', 'workshop', 'feedMill',
    'habitats', 'demo', 'social', 'business'];
  const save = {};
  for (const key of fields) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) save[key] = raw[key];
  }
  try {
    if (Buffer.byteLength(JSON.stringify(save), 'utf8') > MAX_SAVE_BYTES) return null;
  } catch (err) {
    return null;
  }
  return save;
}

async function readSave(openid) {
  const found = await readMigrated(SAVES, openid);
  return found.data;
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
      const accountId = accountIdOf(openid);
      if (ctx.UNIONID || ctx.APPID) {
        console.info('[hfLogin] 服务端身份上下文', { hasUnionId: !!ctx.UNIONID, hasAppId: !!ctx.APPID });
      }
      return {
        ok: true,
        accountId,                       // 云档主键 / 本地 uid，客户端唯一持久标识
        uid: accountId,                  // AccountManager 口径
        playerId: playerIdOf(openid),    // 供埋点层一次性绑定，不落本地账号记录
        openid,                          // 仅本次绑定短暂使用，客户端禁止落盘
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
        avatar: String(event.avatar || '').slice(0, 512), // v0.88：微信头像 URL（约 100-200 字符），旧 20 字符会截断
        level: Math.min(60, Math.max(1, Math.floor(Number(event.level) || 1))),
        title: String(event.title || '').slice(0, 20),
        updatedAt: Date.now(),
      };
      await ensureProfile(openid);
      await db.collection(USERS).doc(accountIdOf(openid)).update({ data: patch }).catch(() => {});
      return { ok: true, updatedAt: patch.updatedAt };
    }

    // 玩家完整存档的读写，挂在已部署的 hfLogin 上，避免新建云函数的命名空间限制
    if (action === 'load') {
      await ensureCollections();
      const doc = await readSave(openid);
      if (!doc?.save) return { ok: true, exists: false };
      return {
        ok: true,
        exists: true,
        save: doc.save,
        savedAt: Number(doc.savedAt) || 0,
        updatedAt: Number(doc.updatedAt) || 0,
        version: Number(doc.version) || 0,
      };
    }

    if (action === 'save') {
      await ensureCollections();
      const save = sanitizeSave(event.save);
      if (!save) return { ok: false, msg: '存档字段非法或超过 512KB 上限' };
      const savedAt = Number(save.savedAt) || 0;
      const accountId = accountIdOf(openid);
      const doc = await readSave(openid);
      const cloudVersion = Number(doc?.version) || 0;
      const baseVersion = event.baseVersion == null ? null : Math.max(0, Number(event.baseVersion) || 0);

      // version 乐观锁：客户端带回它上次读到的版本；不一致交给客户端三方合并。
      // baseVersion 缺省是旧客户端/一次性回传，保留 savedAt 新者胜的兼容路径。
      if (doc?.save && baseVersion !== null && baseVersion !== cloudVersion) {
        return {
          ok: true,
          conflict: true,
          cloudSave: doc.save,
          cloudVersion,
          savedAt: Number(doc.savedAt) || 0,
        };
      }
      if (doc?.save && baseVersion === null && savedAt < Number(doc.savedAt || 0)) {
        return { ok: true, skipped: true, savedAt: Number(doc.savedAt) || 0, version: cloudVersion };
      }

      const updatedAt = Date.now();
      const version = cloudVersion + 1;
      let conflict = null;
      let finalVersion = version;
      if (doc) {
        await db.collection(SAVES).doc(accountId).update({ data: { save, savedAt, updatedAt, version } });
      } else {
        try {
          await db.collection(SAVES).add({
            data: { _id: accountId, save, savedAt, updatedAt, version, createdAt: updatedAt },
          });
        } catch (err) {
          // 并发首次写入：对方已 add，重读后按版本决定，不让一次同步白丢
          const retry = await readSave(openid);
          if (!retry) throw err;
          const retryVersion = Number(retry.version) || 0;
          if (baseVersion !== null && baseVersion !== retryVersion) {
            conflict = {
              ok: true, conflict: true, cloudSave: retry.save,
              cloudVersion: retryVersion, savedAt: Number(retry.savedAt) || 0,
            };
          } else {
            finalVersion = retryVersion + 1;
            await db.collection(SAVES).doc(accountId).update({
              data: { save, savedAt, updatedAt, version: finalVersion },
            });
          }
        }
      }
      if (conflict) return conflict;
      return { ok: true, savedAt, updatedAt, version: finalVersion };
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
