/**
 * 动物舍实体（阶段三养殖系统，GDD 4.3）
 *
 * 职责：维护单个动物舍的状态机与生产计时：
 *   EMPTY（未建造）→ IDLE（已建造待喂养）→ PRODUCING（生产中）→ READY（可收取）
 * 生产按真实时间戳计算，支持离线继续产出——读档时用当前时间重新判定。
 * "心情值"以交互反馈体现（收取即回复），不做负面惩罚，契合治愈定位。
 */

export const HABITAT_STATE = {
  EMPTY: 'empty',        // 未建造
  IDLE: 'idle',          // 已建造，待喂养
  PRODUCING: 'producing',// 喂养后生产中
  READY: 'ready',        // 产物可收取
};

class AnimalHabitat {
  /**
   * @param {number} index 动物舍槽位索引
   */
  constructor(index) {
    this.index = index;
    this.state = HABITAT_STATE.EMPTY;
    this.animalId = null;      // 动物舍类型（chicken/cow/sheep）
    this.producedAt = 0;       // 开始生产时间戳（秒）
    this.produceTime = 0;      // 生产总时长（秒）
  }

  /** 建造动物舍 */
  build(animalId, produceTime, now) {
    this.state = HABITAT_STATE.IDLE;
    this.animalId = animalId;
    this.producedAt = 0;
    this.produceTime = produceTime;
  }

  /** 喂养并开始生产 */
  feed(now) {
    if (this.state !== HABITAT_STATE.IDLE) return false;
    this.state = HABITAT_STATE.PRODUCING;
    this.producedAt = now;
    return true;
  }

  /** 根据当前时间刷新产出状态（支持离线） */
  refresh(now) {
    if (this.state !== HABITAT_STATE.PRODUCING) return;
    if (now - this.producedAt >= this.produceTime) this.state = HABITAT_STATE.READY;
  }

  /** 生产进度 0~1 */
  progress(now) {
    if (this.state === HABITAT_STATE.READY) return 1;
    if (this.state !== HABITAT_STATE.PRODUCING) return 0;
    return Math.min(1, Math.max(0, (now - this.producedAt) / this.produceTime));
  }

  /** 收取产物后回到待喂养状态 */
  collect() {
    if (this.state !== HABITAT_STATE.READY) return false;
    this.state = HABITAT_STATE.IDLE;
    this.producedAt = 0;
    return true;
  }

  toJSON() {
    return {
      state: this.state, animalId: this.animalId,
      producedAt: this.producedAt, produceTime: this.produceTime,
    };
  }

  static fromJSON(data, index) {
    const h = new AnimalHabitat(index);
    if (!data) return h;
    h.state = data.state || HABITAT_STATE.EMPTY;
    h.animalId = data.animalId || null;
    h.producedAt = data.producedAt || 0;
    h.produceTime = data.produceTime || 0;
    return h;
  }
}

export default AnimalHabitat;
