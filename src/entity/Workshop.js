/**
 * 生产建筑槽位实体（加工坊 / 饲料厂共用）
 *
 * 职责：管理生产队列——投入原料、按真实时间加工、产出成品。
 * v0.48：从单槽升级为多队列，初始 3 条、钻石解锁至最多 5 条。
 * v0.50：队列改为**串行**——同一时间只有一条在加工，其余为排队。
 * v0.62：完成后不再等玩家收取，排队项自动晋级开工；成品留在原格，玩家随时可点取。
 * 顶层 state/recipeId/startedAt/... 继续代理第 1 条队列，保证旧 UI 与存档口径不碎。
 */

import { GAME } from '../data/configs.js';

export const SLOT_STATE = {
  IDLE: 'idle',          // 空闲
  PROCESSING: 'processing', // 加工中（串行口径下只有一条）
  QUEUED: 'queued',      // 排队中（已扣原料，等待前序完成）
  DONE: 'done',          // 成品可取（可多条并存，不阻塞后续排产）
};

/** 队列配置：初始 3，最多 5，第 4/5 条分别消耗 10/20 钻石 */
export const PRODUCTION_QUEUE = Object.freeze({
  BASE: GAME.production.baseQueueSlots,
  MAX: GAME.production.maxQueueSlots,
  COSTS: [...GAME.production.queueUnlockDiamonds],
});

const blankSlot = () => ({
  state: SLOT_STATE.IDLE,
  recipeId: null,
  startedAt: 0,
  processTime: 0,
  outputGood: null,
  outputAmount: 0,
});

class Workshop {
  constructor() {
    this.unlocked = PRODUCTION_QUEUE.BASE;
    this.slots = Array.from({ length: PRODUCTION_QUEUE.BASE }, blankSlot);

    // 兼容层：顶层字段读写第 1 条队列。旧代码/旧测试直接改 startedAt 仍能生效。
    const proxy = (key) => ({
      enumerable: false,
      get: () => this.slots[0][key],
      set: (value) => { this.slots[0][key] = value; },
    });
    Object.defineProperties(this, {
      state: proxy('state'),
      recipeId: proxy('recipeId'),
      startedAt: proxy('startedAt'),
      processTime: proxy('processTime'),
      outputGood: proxy('outputGood'),
      outputAmount: proxy('outputAmount'),
    });
  }

  /** 第一条空闲队列下标；无空闲返回 -1 */
  firstIdleIndex() {
    return this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.IDLE);
  }

  /** 第一条已完成队列下标；无成品返回 -1 */
  firstDoneIndex() {
    return this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.DONE);
  }

  idleCount() {
    return this.slots.filter((s, i) => i < this.unlocked && s.state === SLOT_STATE.IDLE).length;
  }

  doneCount() {
    return this.slots.filter((s, i) => i < this.unlocked && s.state === SLOT_STATE.DONE).length;
  }

  hasProcessing() {
    return this.slots.some((s, i) => i < this.unlocked && s.state === SLOT_STATE.PROCESSING);
  }

  hasQueued() {
    return this.slots.some((s, i) => i < this.unlocked && s.state === SLOT_STATE.QUEUED);
  }

  hasDone() {
    return this.doneCount() > 0;
  }

  /** 当前活跃队列下标：优先加工中，其次待取成品（v0.62 后二者可同时存在） */
  activeIndex() {
    const processing = this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.PROCESSING);
    if (processing >= 0) return processing;
    return this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.DONE);
  }

  /** 下一条队列解锁所需钻石；已满返回 null */
  nextUnlockCost() {
    const idx = this.unlocked - PRODUCTION_QUEUE.BASE;
    return idx >= 0 && idx < PRODUCTION_QUEUE.COSTS.length ? PRODUCTION_QUEUE.COSTS[idx] : null;
  }

  canUnlock() {
    return this.unlocked < PRODUCTION_QUEUE.MAX && this.nextUnlockCost() !== null;
  }

  /** 花钻石成功后调用：解锁一条新队列并写入存档实体 */
  unlock() {
    if (!this.canUnlock()) return false;
    this.slots.push(blankSlot());
    this.unlocked += 1;
    return true;
  }

  /**
   * v0.62 串行排产：总是追加到第一条空闲队列。
   * 没有正在加工的队列时立刻开工，否则进入 QUEUED 排队（原料已在状态层扣除）；
   * 已完成的成品不再阻塞后续开工，只占自己的格子等玩家取。
   * 保留 index 形参只为兼容旧调用；传入下标不再改变排队顺序。
   */
  start(recipe, now, index = -1) {
    const slotIndex = this.firstIdleIndex();
    if (slotIndex < 0) return false;
    const slot = this.slots[slotIndex];
    const isActive = !this.hasProcessing();
    Object.assign(slot, {
      state: isActive ? SLOT_STATE.PROCESSING : SLOT_STATE.QUEUED,
      recipeId: recipe.id,
      // 排队项不计时，等前序完成后自动晋级，以完成时刻起算
      startedAt: isActive ? now : 0,
      processTime: recipe.processTime,
      outputGood: recipe.output,
      outputAmount: recipe.outputAmount,
    });
    return true;
  }

  /**
   * 刷新队列（支持离线）：v0.62 串行连续结算——当前项完成即转 DONE，
   * 后续 QUEUED 立刻自动开工，不再依赖玩家先点收取。成品保留在原格等待点取。
   * 离线很久时会在一次刷新里跨过多条队列；返回本次新完成的队列数。
   */
  refresh(now) {
    let completed = 0;
    for (let guard = 0; guard < this.slots.length; guard++) {
      const idx = this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.PROCESSING);
      if (idx < 0) break;
      const slot = this.slots[idx];
      const finishAt = slot.startedAt + slot.processTime;
      if (now < finishAt) break;
      slot.state = SLOT_STATE.DONE;
      completed++;
      // 下一条以「前一条完成时刻」开工，保证离线连续结算不重复计时
      if (!this._promoteNext(now, finishAt)) break;
    }
    return completed;
  }

  /**
   * 把第一条 QUEUED 晋级为 PROCESSING。
   * @param {number} now 当前时间
   * @param {number} earliestStart 允许的最早开工时间（前一条完成时刻）
   */
  _promoteNext(now, earliestStart = now) {
    const idx = this.slots.findIndex((s, i) => i < this.unlocked && s.state === SLOT_STATE.QUEUED);
    if (idx < 0) return false;
    const slot = this.slots[idx];
    // 旧档残留 startedAt（v0.48 并行加工）折算成已耗时；正常排队项 startedAt=0
    const carried = slot.startedAt > 0 ? Math.max(0, now - slot.startedAt) : 0;
    const legacyStart = Math.max(earliestStart, now - Math.min(carried, slot.processTime || 0));
    slot.startedAt = slot.startedAt > 0 ? legacyStart : earliestStart;
    slot.state = SLOT_STATE.PROCESSING;
    return true;
  }

  /** 第 1 条队列的进度（兼容旧口径） */
  progress(now) {
    return this.progressAt(0, now);
  }

  progressAt(index, now) {
    const slot = this.slots[index];
    if (!slot) return 0;
    if (slot.state === SLOT_STATE.DONE) return 1;
    if (slot.state !== SLOT_STATE.PROCESSING) return 0;
    const elapsed = Math.max(0, now - slot.startedAt);
    return Math.min(1, elapsed / (slot.processTime || 1));
  }

  /** 取出成品：默认取第一条已完成队列（v0.62 后可能有多条待取） */
  collect(now = Math.floor(Date.now() / 1000)) {
    return this.collectAt(this.firstDoneIndex(), now);
  }

  /**
   * 按格取出成品（v0.62：只清空该格，不再整体左移——后续队列早已自动开工）。
   * 兼容旧档：若取出后没有加工中却仍有排队项，立刻晋级一条。
   */
  collectAt(index, now = Math.floor(Date.now() / 1000)) {
    if (!Number.isInteger(index) || index < 0 || index >= this.unlocked) return null;
    const slot = this.slots[index];
    if (slot.state !== SLOT_STATE.DONE) return null;
    const result = { good: slot.outputGood, amount: slot.outputAmount, index };
    Object.assign(slot, blankSlot());

    if (!this.hasProcessing()) this._promoteNext(now, now);
    return result;
  }

  /** 清空第 1 条队列（兼容旧调用） */
  reset() {
    if (this.slots[0]) Object.assign(this.slots[0], blankSlot());
  }

  toJSON() {
    return {
      unlocked: this.unlocked,
      slots: this.slots.slice(0, this.unlocked).map(s => ({ ...s })),
    };
  }

  static fromJSON(data) {
    const w = new Workshop();
    if (!data) return w;

    if (Array.isArray(data.slots)) {
      // 新存档：slots[] + unlocked
      const unlocked = Math.min(PRODUCTION_QUEUE.MAX,
        Math.max(PRODUCTION_QUEUE.BASE, Number(data.unlocked) || PRODUCTION_QUEUE.BASE));
      w.unlocked = unlocked;
      w.slots = Array.from({ length: unlocked }, (_, i) => ({
        ...blankSlot(), ...(data.slots[i] || {}),
      }));
      migrateSerial(w);
      return w;
    }

    // 旧存档：单槽字段 → 第 1 条队列，其余两条留空
    Object.assign(w.slots[0], {
      state: data.state || SLOT_STATE.IDLE,
      recipeId: data.recipeId || null,
      startedAt: data.startedAt || 0,
      processTime: data.processTime || 0,
      outputGood: data.outputGood || null,
      outputAmount: data.outputAmount || 0,
    });
    migrateSerial(w);
    return w;
  }
}

/**
 * v0.50 存档迁移：v0.48 允许多条同时 PROCESSING，串行口径下只保留第一条；
 * 其余转 QUEUED 并保留 startedAt，晋级时由 _promoteNext() 折算已耗时，避免读档白丢进度。
 * v0.62：多个 DONE 各自保留，不再阻塞后续队列自动开工。
 */
function migrateSerial(ws) {
  let active = false;
  ws.slots.forEach((s) => {
    if (s.state === SLOT_STATE.PROCESSING) {
      if (active) s.state = SLOT_STATE.QUEUED;
      active = true;
    } else if (s.state === SLOT_STATE.DONE) {
      active = true;
    }
  });
}

export default Workshop;
