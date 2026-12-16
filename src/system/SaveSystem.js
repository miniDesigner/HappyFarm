/**
 * 存档系统
 *
 * 职责：玩家进度持久化（localStorage / wx.setStorageSync），支持离线收益结算。
 * 离线收益：关闭游戏期间作物按真实时间继续生长，回来后一次性结算成熟。
 */

// 修正历史拼写错误 happfarm → happyfarm（D-08），同时保留旧 key 读取做迁移
const SAVE_KEY = 'happyfarm_save_v1';
const LEGACY_SAVE_KEY = 'happfarm_save_v1';

class SaveSystem {
  /**
   * 组装存档 payload（v0.87：与写入介质解耦，云端备份复用同一份结构）
   * @param {Object} state 需保存的状态：{ player, tiles, workshop }
   * @returns {Object} 可 JSON 序列化的存档对象
   */
  static buildPayload(state) {
    return {
      version: 1,
      savedAt: Math.floor(Date.now() / 1000),
      player: state.player.toJSON(),
      settings: state.settings ? { ...state.settings } : null, // v0.39：玩家设置随存档持久化
      tiles: state.tiles.map(t => t.toJSON()),
      workshop: state.workshop ? state.workshop.toJSON() : null,
      // v0.44：饲料厂独立生产槽随存档持久化；旧档缺字段时 GameState 补空闲槽
      feedMill: state.feedMill ? state.feedMill.toJSON() : null,
      habitats: state.habitats ? state.habitats.map(h => h.toJSON()) : [],
      demo: state.getDemoSaveData ? state.getDemoSaveData() : null,
      // v0.54：好友/摊位状态（旧档无此字段时 GameState 用默认值补齐）
      social: state.getSocialSaveData ? state.getSocialSaveData() : null,
      // v0.80：长线经营（渠道限额/成就/图鉴/自动化）随档持久化；旧档缺字段由 GameState 补默认
      business: state.getBusinessSaveData ? state.getBusinessSaveData() : null,
    };
  }

  /**
   * 写入本地存档（v0.87：也用于把云端较新的档落地到本机）
   * @param {Object} payload SaveSystem.buildPayload 生成的结构
   */
  static writePayload(payload) {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (typeof wx !== 'undefined' && wx.setStorageSync) {
      wx.setStorageSync(SAVE_KEY, data);
    } else {
      localStorage.setItem(SAVE_KEY, data);
    }
  }

  /**
   * 保存游戏状态（本地永远是第一写入方，云端异步跟随）
   * @param {Object} state 需保存的状态：{ player, tiles, workshop }
   */
  static save(state) {
    this.writePayload(this.buildPayload(state));
  }

  /**
   * 读取游戏状态
   * @returns {Object|null} 存档数据，无存档返回 null
   */
  static load() {
    let data = null;
    if (typeof wx !== 'undefined' && wx.getStorageSync) {
      data = wx.getStorageSync(SAVE_KEY);
      // 迁移：新 key 为空时尝试旧 key（D-08 拼写修复）
      if (!data && wx.getStorageSync(LEGACY_SAVE_KEY)) {
        data = wx.getStorageSync(LEGACY_SAVE_KEY);
        this._migrateLegacy();
      }
    } else {
      data = localStorage.getItem(SAVE_KEY);
      if (!data && localStorage.getItem(LEGACY_SAVE_KEY)) {
        data = localStorage.getItem(LEGACY_SAVE_KEY);
        this._migrateLegacy();
      }
    }
    if (!data) return null;
    try {
      return typeof data === 'string' ? JSON.parse(data) : data;
    } catch (e) {
      console.warn('[SaveSystem] 存档解析失败', e);
      return null;
    }
  }

  /** 将旧 key 存档迁移到新 key，并删除旧 key */
  static _migrateLegacy() {
    let raw = null;
    if (typeof wx !== 'undefined' && wx.getStorageSync) {
      raw = wx.getStorageSync(LEGACY_SAVE_KEY);
      wx.setStorageSync(SAVE_KEY, raw);
      wx.removeStorageSync(LEGACY_SAVE_KEY);
    } else {
      raw = localStorage.getItem(LEGACY_SAVE_KEY);
      localStorage.setItem(SAVE_KEY, raw);
      localStorage.removeItem(LEGACY_SAVE_KEY);
    }
    console.info('[SaveSystem] 已迁移旧存档 key →', SAVE_KEY);
  }

  /**
   * 清除存档（用于测试/重开）
   */
  static clear() {
    if (typeof wx !== 'undefined' && wx.removeStorageSync) {
      wx.removeStorageSync(SAVE_KEY);
      wx.removeStorageSync(LEGACY_SAVE_KEY);
    } else {
      localStorage.removeItem(SAVE_KEY);
      localStorage.removeItem(LEGACY_SAVE_KEY);
    }
  }

  /**
   * 计算离线收益摘要（供 UI 展示"欢迎回来"）
   * @param {number} savedAt 存档时间戳（秒）
   * @param {number} capHours 离线收益上限（小时）
   * @returns {{seconds:number, capped:boolean}} 离线秒数与被截断标记
   */
  static offlineDuration(savedAt, capHours) {
    const now = Math.floor(Date.now() / 1000);
    const raw = Math.max(0, now - savedAt);
    const cap = capHours * 3600;
    return { seconds: Math.min(raw, cap), capped: raw > cap };
  }
}

export default SaveSystem;
