/**
 * 农场地块实体
 *
 * 职责：维护单块地的状态（空置/生长中/可收获）、生长计时，以及照料状态
 * （干燥 / 肥力 / 虫害）。生长按真实时间戳推进，支持离线累积。
 *
 * v0.16 照料事件模型：
 * - 生长周期切成固定长度的「检查窗口」（CARE_TIMING.windowSec）。
 * - 每个窗口用**确定性伪随机**（地块索引 + 播种时刻 + 窗口序号）决定：
 *   是否发生照料事件（低概率 CARE_TIMING.chance）、事件类型与窗口内发生时刻。
 *   种子不依赖 Math.random，离线与在线、任意设备回放结果一致，便于测试复现。
 * - 事件一旦发生，对应照料状态持续到玩家执行浇水/施肥/除虫；期间生长速率下降。
 * - 生长改用「累计有效生长秒数」growth：健康时 1 倍速，每项照料状态 -20%，
 *   最低 CARE_TIMING.minRate 倍。成熟判定为 growth >= growTime。
 * - 成熟即退出照料周期（v0.15），三项状态清除，只待收割。
 */

export const TILE_STATE = {
  EMPTY: 'empty',        // 空置，可播种
  GROWING: 'growing',    // 生长中
  READY: 'ready',        // 可收获
};

/**
 * 照料事件与生长减速参数（Demo 基线，策划改这里即可，不需要动逻辑）。
 */
export const CARE_TIMING = {
  windowSec: 6,          // 固定检查窗口长度（秒）
  chance: 0.2,           // 每个窗口发生照料事件的概率（低概率）
  penaltyPerState: 0.2,  // 每项未处理照料状态使生长速度下降 20%
  minRate: 0.4,          // 生长速度下限（三项全中仍保留 40% 速度）
};

/** 32 位确定性 hash：同一组参数永远得到同一伪随机值 */
function hash32(...parts) {
  let h = 2166136261;
  for (const p of parts) {
    h ^= p | 0;
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}

const CARE_KINDS = ['dry', 'lowFert', 'pest'];

class FarmTile {
  /**
   * @param {number} index 地块索引
   * @param {{x:number,y:number}|null} coords 世界坐标（v0.18：每块地都是独立可移动单元）
   */
  constructor(index, coords = null) {
    this.index = index;              // 地块序号（参与随机种子）
    // v0.18：地块位置从「网格公式推导」改为「实体自有坐标」。
    // 初始值由 GameState 按等距网格注入；移动后随存档保存，命中与绘制共用。
    this.cx = coords?.x ?? 0;
    this.cy = coords?.y ?? 0;
    this.state = TILE_STATE.EMPTY;   // 当前状态
    this.cropId = null;              // 种植的作物ID
    this.plantedAt = 0;              // 播种时间戳（秒）
    this.growTime = 0;               // 健康状态下所需生长时长（秒）
    this.wateredAt = 0;              // 上次浇水时间
    this.fertilizedAt = 0;           // 上次施肥时间
    this.dewormedAt = 0;             // 上次除虫时间
    this.growth = 0;                 // 累计有效生长秒数（减速后）
    this.lastSettleAt = 0;           // 上次结算到的时间戳
    this.care = { dry: false, lowFert: false, pest: false }; // 当前生效的照料状态
    // v0.20：标记该耕地是否由商店「种植块」长出。只有这类地块在重摆时吸附田格；
    // 原始地块保持精确摆放，不改变 v0.18 既有手感。旧档无此字段默认 false。
    this.fromPlot = false;
  }

  /**
   * 播种
   * @param {string} cropId 作物ID
   * @param {number} growTime 健康生长时长（秒）
   * @param {number} now 当前时间戳（秒）
   */
  plant(cropId, growTime, now) {
    this.state = TILE_STATE.GROWING;
    this.cropId = cropId;
    this.growTime = growTime;
    this.plantedAt = now;
    this.wateredAt = now;
    this.fertilizedAt = now;
    this.dewormedAt = now;
    this.growth = 0;
    this.lastSettleAt = now;
    this.care = { dry: false, lowFert: false, pest: false };
  }

  /** 当前生长速率：每项未处理状态 -20%，下限 40% */
  _rate() {
    const active = CARE_KINDS.reduce((n, k) => n + (this.care[k] ? 1 : 0), 0);
    return Math.max(CARE_TIMING.minRate, 1 - active * CARE_TIMING.penaltyPerState);
  }

  /**
   * 某个检查窗口的照料事件（确定性伪随机）。
   * @returns {{kind:string, at:number}|null} 事件类型与发生时刻
   */
  _eventAtWindow(win) {
    const seedA = this.index * 73856093 ^ this.plantedAt * 19349663;
    const roll = hash32(seedA, win, 0x9E3779B9) / 4294967296;
    if (roll >= CARE_TIMING.chance) return null;
    const kind = CARE_KINDS[hash32(seedA, win, 0x85EBCA6B) % CARE_KINDS.length];
    const offset = hash32(seedA, win, 0xC2B2AE35) % CARE_TIMING.windowSec;
    return { kind, at: this.plantedAt + win * CARE_TIMING.windowSec + offset };
  }

  /**
   * 结算 [lastSettleAt, now) 的有效生长量：按检查窗口切段，事件发生后速率下降。
   * 幂等：同一 now 重复调用不会重复累计。
   */
  _settle(now) {
    if (this.state !== TILE_STATE.GROWING || now <= this.lastSettleAt) return;
    let t = this.lastSettleAt;
    while (t < now) {
      const win = Math.max(0, Math.floor((t - this.plantedAt) / CARE_TIMING.windowSec));
      const winStart = this.plantedAt + win * CARE_TIMING.windowSec;
      const winEnd = winStart + CARE_TIMING.windowSec;
      const segEnd = Math.min(now, winEnd);
      const ev = this._eventAtWindow(win);

      if (ev && ev.at <= t) {
        // 事件已在之前发生（离线或早于本段起点），整段按减速计
        this.care[ev.kind] = true;
        this.growth += (segEnd - t) * this._rate();
      } else if (ev && ev.at < segEnd) {
        // 事件在本段中途发生：前后分段累计
        this.growth += (ev.at - t) * this._rate();
        this.care[ev.kind] = true;
        this.growth += (segEnd - ev.at) * this._rate();
      } else {
        this.growth += (segEnd - t) * this._rate();
      }
      t = segEnd;
    }
    this.lastSettleAt = now;
  }

  /**
   * 刷新成熟度（先结算生长，支持离线）
   * @param {number} now 当前时间戳（秒）
   */
  refresh(now) {
    if (this.state !== TILE_STATE.GROWING) return;
    this._settle(now);
    if (this.growth >= this.growTime) {
      this.state = TILE_STATE.READY;
      this._clearCareAtMaturity();
    }
  }

  /**
   * 成熟时清除照料状态：三项状态关闭，计时抬到成熟时刻。
   * 用「实际结算时刻」兼容减速导致的延后成熟。
   */
  _clearCareAtMaturity() {
    CARE_KINDS.forEach(k => { this.care[k] = false; });
    const matureAt = Math.max(this.lastSettleAt, this.plantedAt + this.growTime);
    this.wateredAt = Math.max(this.wateredAt, matureAt);
    this.fertilizedAt = Math.max(this.fertilizedAt, matureAt);
    this.dewormedAt = Math.max(this.dewormedAt, matureAt);
  }

  /**
   * 获取生长进度 0~1
   * @param {number} now 当前时间戳（秒）
   */
  progress(now) {
    if (this.state === TILE_STATE.READY) return 1;
    if (this.state !== TILE_STATE.GROWING) return 0;
    this._settle(now);
    return Math.min(1, this.growth / this.growTime);
  }

  /** 地块是否干燥（仅生长中；先结算到 now 让随机事件生效） */
  isDry(now) {
    if (this.state !== TILE_STATE.GROWING) return false;
    this._settle(now);
    return this.care.dry;
  }

  /** 地块肥力是否不足（仅生长中） */
  isLowFertility(now) {
    if (this.state !== TILE_STATE.GROWING) return false;
    this._settle(now);
    return this.care.lowFert;
  }

  /** 作物是否生虫（仅生长中） */
  hasPest(now) {
    if (this.state !== TILE_STATE.GROWING) return false;
    this._settle(now);
    return this.care.pest;
  }

  /** 浇水：先结算已有进度，再关闭干燥状态 */
  water(now) {
    this._settle(now);
    this.wateredAt = now;
    this.care.dry = false;
  }

  /** 施肥：先结算已有进度，再关闭肥力不足状态 */
  fertilize(now) {
    this._settle(now);
    this.fertilizedAt = now;
    this.care.lowFert = false;
  }

  /** 除虫：先结算已有进度，再关闭虫害状态 */
  deworm(now) {
    this._settle(now);
    this.dewormedAt = now;
    this.care.pest = false;
  }

  /**
   * 收获后清空地块
   */
  clear() {
    this.state = TILE_STATE.EMPTY;
    this.cropId = null;
    this.plantedAt = 0;
    this.growTime = 0;
    this.wateredAt = 0;
    this.fertilizedAt = 0;
    this.dewormedAt = 0;
    this.growth = 0;
    this.lastSettleAt = 0;
    this.care = { dry: false, lowFert: false, pest: false };
  }

  /**
   * 序列化为存档数据
   */
  toJSON() {
    return {
      cx: this.cx,
      cy: this.cy,
      state: this.state,
      cropId: this.cropId,
      plantedAt: this.plantedAt,
      growTime: this.growTime,
      wateredAt: this.wateredAt,
      fertilizedAt: this.fertilizedAt,
      dewormedAt: this.dewormedAt,
      growth: this.growth,
      lastSettleAt: this.lastSettleAt,
      care: { ...this.care },
      fromPlot: this.fromPlot,
    };
  }

  /**
   * 从存档数据恢复。
   * 旧档无 growth / care 时按「已过去的时间就是健康生长时间」回退，
   * 保证历史存档不会突然倒退；成熟态一律清照料。
   */
  static fromJSON(data, index, coords = null) {
    const tile = new FarmTile(index, coords);
    if (!data) return tile;
    // 旧档无坐标字段时回退到等距网格原位，保证历史存档不跑位
    tile.cx = data.cx ?? coords?.x ?? 0;
    tile.cy = data.cy ?? coords?.y ?? 0;
    tile.state = data.state || TILE_STATE.EMPTY;
    tile.cropId = data.cropId || null;
    tile.plantedAt = data.plantedAt || 0;
    tile.growTime = data.growTime || 0;
    const base = tile.plantedAt;
    tile.wateredAt = data.wateredAt ?? base;
    tile.fertilizedAt = data.fertilizedAt ?? base;
    tile.dewormedAt = data.dewormedAt ?? base;

    const elapsed = Math.max(0, Math.floor(Date.now() / 1000) - tile.plantedAt);
    tile.growth = data.growth ?? Math.min(tile.growTime, elapsed);
    tile.lastSettleAt = data.lastSettleAt ?? tile.plantedAt + elapsed;
    tile.care = {
      dry: data.care?.dry ?? false,
      lowFert: data.care?.lowFert ?? false,
      pest: data.care?.pest ?? false,
    };
    tile.fromPlot = !!data.fromPlot;
    if (tile.state === TILE_STATE.READY) {
      tile.growth = tile.growTime;
      tile._clearCareAtMaturity();
    }
    return tile;
  }
}

export default FarmTile;
