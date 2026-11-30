/**
 * 玩家数据实体
 *
 * 职责：维护经济（金币/钻石）、经验等级、双库存（粮仓/仓库）与订单列表。
 * 农作物进粮仓，副产品/工具/饲料/材料/加工品进仓库；两者各有独立容量上限。
 * 提供序列化能力，供存档系统持久化。
 */

import { GOODS, ITEM_TYPES, GAME } from '../data/configs.js';
import { calcLevel } from '../data/ConfigLoader.js';
import { getStorageUpgrades } from '../data/expansion.js';

class Player {
  constructor() {
    this.gold = 0;              // 金币（软通货）
    this.diamonds = 0;          // 钻石（硬通货）
    this.totalExp = 0;          // 累计经验（等级的唯一数据源）
    // v0.14：角色等级属性。用只读 getter 从累计经验派生，避免「存档等级」和「经验等级」两套真相；
    // 外部读 player.level 即可，旧代码直接改 totalExp 也能立刻反映到等级。
    Object.defineProperties(this, {
      level: { enumerable: true, get: () => calcLevel(this.totalExp).level },
      levelTitle: { enumerable: true, get: () => calcLevel(this.totalExp).title },
    });
    this.granary = {};          // 粮仓 { 农作物ID: 数量 }（收获即入仓，播种直接扣这里）
    this.inventory = {};        // 仓库 { 道具ID: 数量 }（副产品/工具/饲料/材料/加工品）
    // v0.78 P0-C：仓储升级等级（1..5）。GameState 升级时同步，容量从这里派生。
    this.storageLevels = { granary: 1, warehouse: 1 };
    this.activeOrders = [];     // 当前订单列表
    this.lastSaveAt = 0;        // 上次存档时间戳（秒），用于离线收益计算
  }

  /** 道具所属存储：'granary' 粮仓 | 'warehouse' 仓库 */
  getStoreOf(goodId) {
    const type = GOODS[goodId]?.type;
    return ITEM_TYPES[type]?.store || 'warehouse';
  }

  /** 内部：按存储取对应库存袋 */
  _bagOf(store) {
    return store === 'granary' ? this.granary : this.inventory;
  }

  /** 指定存储的容量上限（v0.78：基础值 + 升级等级加成） */
  getCapacity(store) {
    const base = store === 'granary' ? GAME.economy.granaryCapacity : GAME.economy.warehouseCapacity;
    const lv = Math.max(1, Number(this.storageLevels?.[store]) || 1);
    const cfg = getStorageUpgrades()[store];
    // levels[0]=null 是 Lv1 初始；levels[lv-1] 是该级容量
    const tier = cfg?.levels?.[lv - 1];
    return tier ? tier.capacity : base;
  }

  /** 指定存储已占用的件数（不按品类，按总数量） */
  getUsedCapacity(store) {
    return Object.values(this._bagOf(store)).reduce((sum, n) => sum + n, 0);
  }

  /** 指定存储剩余空间 */
  getRoom(store) {
    return Math.max(0, this.getCapacity(store) - this.getUsedCapacity(store));
  }

  /** 读取某个存储的物品条目（过滤掉 0 与负数） */
  getItems(store) {
    return Object.entries(this._bagOf(store)).filter(([, n]) => n > 0);
  }

  /**
   * 增加商品到对应存储；超过上限的部分不入库。
   * @returns {number} 实际入库数量（调用方据此判断是否有溢出损失）
   */
  addGood(goodId, amount) {
    if (!goodId || !Number.isFinite(amount) || amount <= 0) return 0;
    const store = this.getStoreOf(goodId);
    const added = Math.min(Math.floor(amount), this.getRoom(store));
    if (added <= 0) return 0;
    const bag = this._bagOf(store);
    bag[goodId] = (bag[goodId] || 0) + added;
    return added;
  }

  /** 从对应存储扣除商品；库存不足则不扣。 */
  removeGood(goodId, amount) {
    const bag = this._bagOf(this.getStoreOf(goodId));
    const have = bag[goodId] || 0;
    if (have < amount) return false;
    bag[goodId] = have - amount;
    if (bag[goodId] <= 0) delete bag[goodId];
    return true;
  }

  /** 查询某商品数量（自动按类型找到对应存储） */
  getGood(goodId) {
    return this._bagOf(this.getStoreOf(goodId))[goodId] || 0;
  }

  /**
   * 检查是否拥有足够的商品（用于订单校验）
   * @param {Object} require 需求 { 商品ID: 数量 }
   * @returns {boolean}
   */
  hasGoods(require) {
    return Object.keys(require).every(id => this.getGood(id) >= require[id]);
  }

  /** 当前等级完整信息（等级 / 称号 / 进度） */
  getLevelInfo() {
    return calcLevel(this.totalExp);
  }

  /**
   * 增加经验并返回是否升级。
   * 等级本身由 totalExp 派生，这里只负责给出「本次是否升级」的事件口径。
   */
  addExp(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    const before = this.level;
    this.totalExp += amount;
    return this.level > before;
  }

  /**
   * 序列化
   */
  toJSON() {
    return {
      gold: this.gold,
      diamonds: this.diamonds,
      totalExp: this.totalExp,
      level: this.level,          // v0.14：显式角色等级属性（读档仍以 totalExp 为准重算）
      levelTitle: this.levelTitle,
      granary: this.granary,
      inventory: this.inventory,
      storageLevels: { ...this.storageLevels }, // v0.78 P0-C：仓储升级随档持久化
      activeOrders: this.activeOrders,
      lastSaveAt: this.lastSaveAt,
    };
  }

  /**
   * 从存档恢复
   */
  static fromJSON(data) {
    const p = new Player();
    if (!data) return p;
    p.gold = data.gold ?? 0;
    p.diamonds = data.diamonds ?? 0;
    // 等级以 totalExp 为准重算，旧档里可能存在的 level 字段只作展示兼容，不参与判定
    const exp = Number(data.totalExp ?? 0);
    p.totalExp = Number.isFinite(exp) && exp > 0 ? exp : 0;
    p.granary = { ...(data.granary || {}) };
    p.inventory = {};
    // v0.78：仓储升级等级（旧档缺字段按 1 级）
    p.storageLevels = {
      granary: Math.min(5, Math.max(1, Number(data.storageLevels?.granary) || 1)),
      warehouse: Math.min(5, Math.max(1, Number(data.storageLevels?.warehouse) || 1)),
    };
    // 旧存档兼容：早期单一 inventory 与更早的种子袋按类型分流到粮仓/仓库
    const legacy = { ...(data.inventory || {}), ...(data.seeds || {}) };
    for (const [goodId, qty] of Object.entries(legacy)) {
      if (qty <= 0) continue;
      const bag = p.getStoreOf(goodId) === 'granary' ? p.granary : p.inventory;
      bag[goodId] = (bag[goodId] || 0) + qty;
    }
    p.activeOrders = data.activeOrders || [];
    p.lastSaveAt = data.lastSaveAt || 0;
    return p;
  }
}

export default Player;
