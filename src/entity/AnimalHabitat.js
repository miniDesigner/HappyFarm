/**
 * 动物围栏实体（阶段三养殖系统，GDD 4.3 / v0.46 §4.37）
 *
 * 职责：维护一栋养殖建筑（围栏）内的「多只动物实例」状态机：
 *   move（围栏内移动，可喂养）→ producing（喂养后边走边产）→ nesting（蹲下有蛋，可收取）
 *   → resting（收取后趴窝，直到玩家喂养才重新 move）
 *
 * 顶层 state/animalId/producedAt/produceTime 保留为「建筑级聚合视图」，
 * 供旧版 getHabitatViews / 离线结算 / 存档迁移继续工作；
 * 真正在渲染与拖拽操作中使用的是 animals[] 里的个体实例。
 *
 * 时间全部是真实秒时间戳（state.now()）；个体的 homeU/homeV/phase/speed 只用于
 * 由 ui.time 驱动的平滑位移，一次性生成并存档，保证刷新前后位置一致。
 */

export const HABITAT_STATE = {
  EMPTY: 'empty',        // 围栏里没有动物
  IDLE: 'idle',          // 有动物、都可喂养
  PRODUCING: 'producing',// 至少一只在生产
  READY: 'ready',        // 至少一只蹲下有蛋
};

/** v0.46：单只动物的四阶段 */
export const ANIMAL_STAGE = {
  MOVE: 'move',          // 围栏内随机移动 · 可喂养
  PRODUCING: 'producing',// 喂养后继续移动并产蛋
  NESTING: 'nesting',    // 有蛋蹲下 · 可收取
  RESTING: 'resting',    // 收取后趴窝 · 需喂养才恢复
};

/** 确定性伪随机（同一 uid 永远得到同一位置/步速） */
function hash01(n) {
  const x = Math.sin((n + 1) * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** v0.46：收蛋后趴窝的默认时长（秒），可由配置覆盖 */
const DEFAULT_REST_TIME = 6;

/**
 * 生成一只动物实例。
 * 黄金角分布让同一围栏里的位置天然散开，不靠 Math.random()，读档后不会跳位。
 */
function createAnimal(uid, animalId, produceTime, stage = ANIMAL_STAGE.MOVE, producedAt = 0, restUntil = 0) {
  const k = uid % 1000;
  const angle = k * 2.39996;
  return {
    uid,
    animalId,
    stage,
    producedAt,
    produceTime: produceTime || 0,
    restUntil,
    homeU: Math.cos(angle) * 0.68 + (hash01(k * 3 + 1) - 0.5) * 0.1,
    homeV: Math.sin(angle) * 0.52 + (hash01(k * 3 + 2) - 0.5) * 0.1,
    phase: hash01(k * 3 + 3) * Math.PI * 2,
    speed: 0.8 + hash01(k * 7 + 5) * 0.7,
  };
}

class AnimalHabitat {
  /**
   * @param {number} index 围栏槽位索引
   */
  constructor(index) {
    this.index = index;
    this.state = HABITAT_STATE.EMPTY;
    this.animalId = null;      // 建筑内动物的类型（chicken/cow/sheep）
    this.producedAt = 0;       // 建筑级聚合：最早开始生产的秒时间戳
    this.produceTime = 0;      // 生产总时长（秒）
    this.animals = [];         // v0.46：个体实例列表
    this.restTime = DEFAULT_REST_TIME;
  }

  /** 生成下一只动物的 uid（槽位内自增，稳定可存档） */
  nextUid() {
    let max = 0;
    for (const a of this.animals) max = Math.max(max, a.uid % 1000);
    return this.index * 1000 + max + 1;
  }

  /**
   * 放入一只动物（商店拖拽入住）。
   * 同类动物可继续放入直至满容；不同类不能混养。
   */
  addAnimal(animalId, produceTime, capacity = 1, restTime = DEFAULT_REST_TIME) {
    if (this.animals.length >= capacity) return { ok: false, reason: '围栏已满' };
    if (this.animals.length && this.animals[0].animalId !== animalId) {
      return { ok: false, reason: '这栋围栏只养同类动物' };
    }
    const a = createAnimal(this.nextUid(), animalId, produceTime, ANIMAL_STAGE.MOVE);
    this.animals.push(a);
    this.animalId = animalId;
    this.produceTime = produceTime;
    this.restTime = restTime || DEFAULT_REST_TIME;
    this.state = HABITAT_STATE.IDLE;
    return { ok: true, animal: a };
  }

  /** 旧接口兼容：建造即放入第一只动物（测试与旧存档迁移用） */
  build(animalId, produceTime, now, capacity = 1, restTime = DEFAULT_REST_TIME) {
    if (!this.animals.length) this.addAnimal(animalId, produceTime, capacity, restTime);
    return true;
  }

  /** 按阶段判定某只动物能否执行操作 */
  canActOn(action, animal) {
    if (!animal) return false;
    if (action === 'feed') {
      return animal.stage === ANIMAL_STAGE.MOVE || animal.stage === ANIMAL_STAGE.RESTING;
    }
    if (action === 'collect') return animal.stage === ANIMAL_STAGE.NESTING;
    return false;
  }

  /** 喂养单只动物（趴窝的鸡喂完会重新起身移动 = 开始产蛋） */
  feedAnimal(uid, now) {
    const a = this.animals.find(x => x.uid === uid);
    if (!this.canActOn('feed', a)) return null;
    a.stage = ANIMAL_STAGE.PRODUCING;
    a.producedAt = now;
    a.produceTime = a.produceTime || this.produceTime;
    a.restUntil = 0;
    this.refresh(now);
    return a;
  }

  /**
   * 收取单只动物产物；收完进入 resting（趴窝），必须再次喂养才会恢复移动。
   */
  collectAnimal(uid, now) {
    const a = this.animals.find(x => x.uid === uid);
    if (!this.canActOn('collect', a)) return null;
    a.stage = ANIMAL_STAGE.RESTING;
    a.restUntil = now + this.restTime;
    a.producedAt = 0;
    this.refresh(now);
    return a;
  }

  /** 旧接口兼容：喂养围栏内第一只可喂养动物 */
  feed(now = 0) {
    const a = this.animals.find(x => this.canActOn('feed', x));
    return !!this.feedAnimal(a?.uid, now);
  }

  /** 旧接口兼容：收取围栏内第一只蹲下动物 */
  collect(now = 0) {
    const a = this.animals.find(x => this.canActOn('collect', x));
    return !!this.collectAnimal(a?.uid, now);
  }

  /** 根据当前时间刷新每只动物的阶段，并重算建筑级聚合状态（支持离线） */
  refresh(now) {
    if (!this.animals.length) {
      this.state = HABITAT_STATE.EMPTY;
      this.producedAt = 0;
      return;
    }
    let firstNesting = null;
    let firstProducing = null;
    for (const a of this.animals) {
      if (a.stage === ANIMAL_STAGE.PRODUCING && now - a.producedAt >= a.produceTime) {
        a.stage = ANIMAL_STAGE.NESTING;
      }
      // v0.46：趴窝不会自动起身——必须玩家喂养才重新进入移动/生产状态
      if (a.stage === ANIMAL_STAGE.NESTING && !firstNesting) firstNesting = a;
      if (a.stage === ANIMAL_STAGE.PRODUCING && !firstProducing) firstProducing = a;
    }
    this.state = firstNesting ? HABITAT_STATE.READY
      : firstProducing ? HABITAT_STATE.PRODUCING : HABITAT_STATE.IDLE;
    this.producedAt = (firstNesting || firstProducing)?.producedAt || 0;
    if (!this.animalId) this.animalId = this.animals[0].animalId;
  }

  /** 建筑级生产进度 0~1（取第一只在产/蹲下的动物） */
  progress(now) {
    const a = this.animals.find(x => x.stage === ANIMAL_STAGE.NESTING || x.stage === ANIMAL_STAGE.PRODUCING);
    if (!a) return 0;
    if (a.stage === ANIMAL_STAGE.NESTING) return 1;
    if (!a.produceTime) return 0;
    return Math.min(1, Math.max(0, (now - a.producedAt) / a.produceTime));
  }

  /** 各阶段数量（操作栏摘要用） */
  stageCounts() {
    const counts = { move: 0, producing: 0, nesting: 0, resting: 0 };
    for (const a of this.animals) counts[a.stage] = (counts[a.stage] || 0) + 1;
    return counts;
  }

  toJSON() {
    return {
      state: this.state, animalId: this.animalId,
      producedAt: this.producedAt, produceTime: this.produceTime,
      restTime: this.restTime,
      animals: this.animals.map(a => ({ ...a })),
    };
  }

  static fromJSON(data, index) {
    const h = new AnimalHabitat(index);
    if (!data) return h;
    h.state = data.state || HABITAT_STATE.EMPTY;
    h.animalId = data.animalId || null;
    h.producedAt = data.producedAt || 0;
    h.produceTime = data.produceTime || 0;
    h.restTime = data.restTime || DEFAULT_REST_TIME;
    if (Array.isArray(data.animals)) {
      h.animals = data.animals.map((a, i) => {
        const uid = Number.isFinite(a.uid) && a.uid % 1000 > 0
          ? a.uid : index * 1000 + i + 1;
        const made = createAnimal(uid, a.animalId || h.animalId, a.produceTime || h.produceTime);
        return {
          ...made,
          stage: a.stage || ANIMAL_STAGE.MOVE,
          producedAt: a.producedAt || 0,
          restUntil: a.restUntil || 0,
        };
      });
    } else if (h.animalId && h.state !== HABITAT_STATE.EMPTY) {
      // 旧档：一栏一动物 → 合成一只实例，阶段按旧顶层状态映射
      const stage = h.state === HABITAT_STATE.READY ? ANIMAL_STAGE.NESTING
        : h.state === HABITAT_STATE.PRODUCING ? ANIMAL_STAGE.PRODUCING : ANIMAL_STAGE.MOVE;
      h.animals.push(createAnimal(
        index * 1000 + 1, h.animalId, h.produceTime, stage, h.producedAt || 0));
    }
    return h;
  }
}

export default AnimalHabitat;
