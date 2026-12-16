/**
 * v0.92 云存档同步层
 *
 * 目标：玩家完整存档（player/tiles/工坊/动物舍/Demo/社交/经营）同时存在本地与云端。
 * 本地仍为第一写入方：离线、云函数未部署、浏览器预览都能正常玩；云端只做跨设备备份与恢复。
 *
 * 冲突口径：version 乐观锁（微信接入 AI 手册 §4.2）。
 *  - 启动：限时拉取云档；云更新 → 落地本地并用它初始化；本地更新 → 回传云端；
 *  - 运行：每次本地自动存档后按 60s 节流上传；切后台 / 退出前强制上传；
 *  - save 必须带回本次启动读到的 baseVersion；版本不一致云端返回 409 + 云端档，
 *    客户端做「本地 / 云端 / 上次服务端档」三方合并后重试一次，绝不静默覆盖任一设备的进度。
 *  - 尚未升级的旧云函数不返回 version，此时自动退回 savedAt 新者胜的兼容路径。
 *
 * 所有异常都吞掉并写进 getStatus()，绝不阻塞首帧或主循环。
 * 读写走已部署的 hfLogin（action=load/save），不依赖新建云函数。
 */

import AuthService from './AuthService.js';
import SaveSystem from '../system/SaveSystem.js';

const RESTORE_TIMEOUT_MS = 1500;
const BACKUP_INTERVAL_MS = 60 * 1000;

let _lastBackupAt = 0;
let _inflight = null;
let _lastResult = { reason: 'not-started' };
let _lastCloudSave = null;  // 上次读到的服务端档（三方合并的 base）
let _lastVersion = 0;       // 上次读到的 version

/**
 * 三方合并：本地 / 云端 / 上次服务端档。
 * - 本地没变 → 用云端；云端没变 → 用本地；
 * - 双方都改：对象递归合并，数值取较大值（资源/计数不回退），数组与其他类型本地优先；
 * - savedAt 取最新，version 由服务端重新分配，不由客户端拼装。
 */
export function mergeThreeWay(local, cloud, base) {
  if (!cloud) return local || null;
  if (!local) return cloud;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const merge = (l, c, b) => {
    if (same(l, c)) return l;
    if (b !== undefined && same(l, b)) return c;
    if (b !== undefined && same(c, b)) return l;
    if (typeof l === 'number' && typeof c === 'number'
      && Number.isFinite(l) && Number.isFinite(c)) return Math.max(l, c);
    if (Array.isArray(l) && Array.isArray(c)) return l;
    if (l && c && typeof l === 'object' && typeof c === 'object'
      && !Array.isArray(l) && !Array.isArray(c)) {
      const out = { ...c };
      for (const key of Object.keys(l)) out[key] = merge(l[key], c[key], b?.[key]);
      return out;
    }
    return l;
  };
  const merged = merge(local, cloud, base || undefined);
  merged.savedAt = Math.max(Number(cloud.savedAt) || 0, Number(local.savedAt) || 0);
  delete merged.version;
  return merged;
}

/** 给 Promise 加软超时；超时返回 sentinel，不改写底层请求 */
function withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ __timeout: true }), ms);
  });
  return Promise.race([promise, timeout]).then((value) => {
    clearTimeout(timer);
    return value;
  });
}

function mark(result) {
  _lastResult = { ...result, at: Date.now() };
  return result;
}

/** 调用 hfLogin 的 load/save action；微信 callFunction 是回调式 API，失败一律 resolve(null) */
function callCloud(action, data = {}) {
  return new Promise((resolve) => {
    if (!AuthService.ensureCloud()) return resolve(null);
    try {
      wx.cloud.callFunction({
        name: 'hfLogin',
        data: { action, ...data },
        success: (res) => resolve(res?.result ?? null),
        fail: () => resolve(null),
      });
    } catch (err) {
      resolve(null);
    }
  });
}

/**
 * 启动恢复：读取云档并与本地比较。
 * @param {{timeoutMs?:number}} options 软超时，默认 1500ms
 * @returns {Promise<{ok:boolean, applied:boolean, reason:string, save?:Object, savedAt?:number}>}
 */
export async function restore(options = {}) {
  const timeoutMs = Number(options.timeoutMs) || RESTORE_TIMEOUT_MS;
  if (!AuthService.isCloudEnabled()) return mark({ ok: false, applied: false, reason: 'cloud-off' });

  let identity = null;
  try {
    identity = await withTimeout(AuthService.login(), timeoutMs);
  } catch (err) { /* 登录异常按本地身份处理 */ }
  if (identity?.source !== 'cloud') {
    return mark({ ok: false, applied: false, reason: 'local-identity' });
  }

  const res = await withTimeout(callCloud('load'), timeoutMs);
  if (!res || res.ok !== true) {
    return mark({ ok: false, applied: false, reason: res?.__timeout ? 'timeout' : 'cloud-error' });
  }
  if (!res.exists || !res.save?.player) {
    _lastCloudSave = null;
    _lastVersion = 0;
    return mark({ ok: true, exists: false, applied: false, reason: 'empty' });
  }

  const cloudSave = res.save;
  _lastCloudSave = cloudSave;
  _lastVersion = Number(res.version) || 0;
  const cloudAt = Number(res.savedAt) || Number(cloudSave.savedAt) || 0;
  const localSave = SaveSystem.load();
  const localAt = Number(localSave?.savedAt) || 0;

  if (localSave && localAt > cloudAt) {
    // 本地有云上没有的进度（断网期间/新设备首次登录）：回传，不动当前本地档
    backupPayload(localSave, { force: true }).catch(() => {});
    return mark({ ok: true, exists: true, applied: false, reason: 'local-newer', cloudAt, localAt });
  }
  if (localAt === cloudAt) {
    return mark({ ok: true, exists: true, applied: false, reason: 'up-to-date', savedAt: cloudAt });
  }

  // 云端更新：写回本地缓存，交由 Game.start 用它初始化内存态
  const save = { ...cloudSave, savedAt: cloudAt || cloudSave.savedAt };
  SaveSystem.writePayload(save);
  return mark({ ok: true, exists: true, applied: true, reason: 'cloud-newer', save, savedAt: cloudAt });
}

/** 上传一份已组装好的 payload；节流与串行都在这里 */
function backupPayload(payload, { force = false } = {}) {
  if (!AuthService.isCloudEnabled() || !payload?.player) {
    return Promise.resolve(mark({ ok: false, reason: 'not-ready' }));
  }
  const now = Date.now();
  if (!force && now - _lastBackupAt < BACKUP_INTERVAL_MS) {
    return Promise.resolve(mark({ ok: false, reason: 'throttled' }));
  }
  if (_inflight) {
    if (!force) return Promise.resolve(mark({ ok: false, reason: 'inflight' }));
    return _inflight.catch(() => {}).then(() => backupPayload(payload, { force: true }));
  }

  _lastBackupAt = now;
  _inflight = (async () => {
    const identity = await AuthService.login();
    if (identity?.source !== 'cloud') return mark({ ok: false, reason: 'local-identity' });

    let finalPayload = payload;
    let res = await callCloud('save', { save: finalPayload, baseVersion: _lastVersion });
    let merged = false;

    if (res?.conflict) {
      // 409：别的设备先写了。三方合并后带云端最新版本重试一次。
      merged = true;
      finalPayload = mergeThreeWay(payload, res.cloudSave, _lastCloudSave);
      SaveSystem.writePayload(finalPayload);
      _lastCloudSave = res.cloudSave;
      _lastVersion = Number(res.cloudVersion) || 0;
      res = await callCloud('save', { save: finalPayload, baseVersion: _lastVersion });
      if (res?.conflict) {
        return mark({ ok: false, reason: 'merge-conflict', cloudVersion: res.cloudVersion });
      }
    }

    if (!res || res.ok !== true) return mark({ ok: false, reason: 'cloud-error' });
    if (Number.isFinite(Number(res.version))) _lastVersion = Number(res.version);
    _lastCloudSave = finalPayload;
    return mark({
      ok: true,
      skipped: !!res.skipped,
      merged,
      savedAt: Number(res.savedAt) || 0,
      version: Number(res.version) || 0,
    });
  })();

  return _inflight.finally(() => { _inflight = null; });
}

/** 运行时备份：把当前 GameState 组装成存档上传（非强制，60s 节流） */
export function backup(state, options = {}) {
  if (!state?.player) return Promise.resolve(mark({ ok: false, reason: 'not-ready' }));
  return backupPayload(SaveSystem.buildPayload(state), options);
}

/** 切后台 / 退出前强制上传，不等节流窗口 */
export function flush(state) {
  return backup(state, { force: true });
}

/** 诊断：设置面板 / 自动化测试核对当前同步状态 */
export function getStatus() {
  return {
    cloudEnabled: AuthService.isCloudEnabled(),
    functionName: 'hfLogin',
    backupIntervalMs: BACKUP_INTERVAL_MS,
    restoreTimeoutMs: RESTORE_TIMEOUT_MS,
    inflight: !!_inflight,
    lastBackupAt: _lastBackupAt,
    cloudVersion: _lastVersion,
    hasCloudBaseline: !!_lastCloudSave,
    lastResult: { ..._lastResult },
  };
}

/** 测试用：清空内存状态，不动本地存档 */
export function reset() {
  _lastBackupAt = 0;
  _inflight = null;
  _lastResult = { reason: 'not-started' };
  _lastCloudSave = null;
  _lastVersion = 0;
}

export default { restore, backup, flush, getStatus, reset, mergeThreeWay };
