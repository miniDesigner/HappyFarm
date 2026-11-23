/**
 * 游戏状态与玩法逻辑核心
 *
 * 职责：统筹玩家数据、农场地块、工坊、订单，实现最小可玩闭环：
 *   播种 → 生长(离线累积) → 收获 → 售卖/加工 → 完成订单 → 经验升级 → 解锁
 *
 * 所有玩法操作在此收敛为方法，UI 层只负责调用与展示，保证逻辑与表现分离。
 */

import Player from '../entity/Player.js';
import FarmTile, { TILE_STATE } from '../entity/FarmTile.js';
import Workshop, { SLOT_STATE } from '../entity/Workshop.js';
import AnimalHabitat, { HABITAT_STATE } from '../entity/AnimalHabitat.js';
import SaveSystem from '../system/SaveSystem.js';
import {
  getGameConfig, getCrop, getRecipe, getOrders, getLevels, calcLevel,
  getAnimal, getGood,
} from '../data/ConfigLoader.js';

class GameState {
  constructor() {
    this.player = new Player();
    this.tiles = [];
    this.workshop = new Workshop();
    this.habitats = [];            // 动物舍槽位（阶段三养殖系统）
    this.offlineReport = null;     // 离线收益报告（供 UI 展示）
    this._listeners = [];          // 状态变更监听器
    this._orderCursor = 0;         // 订单补位游标：指向下一个待补充的订单索引（D-05）
  }

  /**
   * 初始化游戏状态：优先读存档，否则新游戏
   */
  init() {
    const cfg = getGameConfig();
    const save = SaveSystem.load();
    const habitatCount = cfg.animalHabitatSlots || 3;
    if (save && save.player) {
      // 恢复存档
      this.player = Player.fromJSON(save.player);
      this.tiles = (save.tiles || []).map((t, i) => FarmTile.fromJSON(t, i));
      this.workshop = Workshop.fromJSON(save.workshop);
      // 恢复动物舍（旧存档无此字段时补空槽，保证向后兼容）
      this.habitats = (save.habitats || []).map((h, i) => AnimalHabitat.fromJSON(h, i));
      // 补齐地块/动物舍数量（防止配置变更后数量不足）
      const total = cfg.farm.cols * cfg.farm.rows;
      while (this.tiles.length < total) this.tiles.push(new FarmTile(this.tiles.length));
      while (this.habitats.length < habitatCount) this.habitats.push(new AnimalHabitat(this.habitats.length));
      this._applyOffline(save.savedAt || this.player.lastSaveAt);
    } else {
      // 新游戏
      this.player.gold = cfg.economy.initialGold;
      this.player.diamonds = cfg.economy.initialDiamonds;
      const total = cfg.farm.cols * cfg.farm.rows;
      for (let i = 0; i < total; i++) this.tiles.push(new FarmTile(i));
      for (let i = 0; i < habitatCount; i++) this.habitats.push(new AnimalHabitat(i));
      this._refreshOrders();
    }
    this._refreshAll();
    return this;
  }

  /**
   * 应用离线收益：结算离线期间成熟的作物与加工
   *
   * 原理：地块/工坊的起始时间戳是真实时间，读档时只需用「当前真实时间」刷新，
   * 成熟判定自然成立，无需虚拟时间偏移。离线时长仅用于生成欢迎报告与上限提示。
   *
   * @param {number} savedAt 存档时间戳
   */
  _applyOffline(savedAt) {
    const cfg = getGameConfig();
    const { seconds, capped } = SaveSystem.offlineDuration(savedAt, cfg.economy.offlineCapHours);
    const now = this.now();
    let readyCrops = 0;
    let readyWorkshop = false;
    this.tiles.forEach(t => {
      const before = t.state;
      t.refresh(now);
      if (before === TILE_STATE.GROWING && t.state === TILE_STATE.READY) readyCrops++;
    });
    const beforeWs = this.workshop.state;
    this.workshop.refresh(now);
    if (beforeWs === SLOT_STATE.PROCESSING && this.workshop.state === SLOT_STATE.DONE) readyWorkshop = true;
    let readyAnimals = 0;
    (this.habitats || []).forEach(h => {
      const before = h.state;
      h.refresh(now);
      if (before === HABITAT_STATE.PRODUCING && h.state === HABITAT_STATE.READY) readyAnimals++;
    });
    this.offlineReport = (readyCrops > 0 || readyWorkshop || readyAnimals > 0)
      ? { readyCrops, readyWorkshop, readyAnimals, capped, seconds } : null;
  }

  /**
   * 当前逻辑时间（秒，真实时间）
   * 正式版改为服务器时间戳即可，逻辑不变。
   */
  now() {
    return Math.floor(Date.now() / 1000);
  }

  /** 刷新所有地块、工坊与动物舍状态 */
  _refreshAll() {
    const now = this.now();
    this.tiles.forEach(t => t.refresh(now));
    this.workshop.refresh(now);
    (this.habitats || []).forEach(h => h.refresh(now));
  }

  /**
   * 播种
   * @param {number} tileIndex 地块索引
   * @param {string} cropId 作物ID
   * @returns {{ok:boolean, msg:string}}
   */
  plant(tileIndex, cropId) {
    const tile = this.tiles[tileIndex];
    const crop = getCrop(cropId);
    if (!tile || tile.state !== TILE_STATE.EMPTY) return { ok: false, msg: '这块地不能播种' };
    if (!crop) return { ok: false, msg: '未知作物' };
    // 等级校验下沉到逻辑层（D-04）：UI 灰显之外，绕过 UI 直接调用也被拦截
    const lv = calcLevel(this.player.totalExp).level;
    if (lv < crop.unlockLevel) return { ok: false, msg: `需达到 ${crop.unlockLevel} 级才能种${crop.name}` };
    if (this.player.gold < crop.seedCost) return { ok: false, msg: '金币不足' };
    this.player.gold -= crop.seedCost;
    tile.plant(cropId, crop.growTime, this.now());
    this._notify();
    return { ok: true, msg: `种下了${crop.name}` };
  }

  /**
   * 收获（含 5% 暴击双倍）
   * @param {number} tileIndex 地块索引
   * @returns {{ok:boolean, msg:string, crit?:boolean}}
   */
  harvest(tileIndex) {
    const tile = this.tiles[tileIndex];
    if (!tile || tile.state !== TILE_STATE.READY) return { ok: false, msg: '还没成熟' };
    const crop = getCrop(tile.cropId);
    let amount = crop.yield;
    const crit = Math.random() < 0.05;
    if (crit) amount *= 2;
    this.player.addGood(crop.id, amount);
    this.player.totalExp += crop.exp;
    tile.clear();
    this._notify();
    return { ok: true, msg: `收获${crop.name}×${amount}${crit ? ' 暴击双倍!' : ''}`, crit };
  }

  /**
   * 售卖仓库中的商品
   * @param {string} goodId 商品ID
   * @param {number} amount 数量（默认全部）
   * @returns {{ok:boolean, msg:string}}
   */
  sell(goodId, amount = null) {
    const have = this.player.getGood(goodId);
    if (have <= 0) return { ok: false, msg: '仓库里没有这个商品' };
    const qty = amount === null ? have : Math.min(amount, have);
    // 售价优先取配方配置，其次作物配置
    const recipe = getRecipe(goodId);
    const crop = getCrop(goodId);
    const price = recipe ? recipe.sellPrice : (crop ? crop.sellPrice : 0);
    this.player.removeGood(goodId, qty);
    this.player.gold += price * qty;
    this._notify();
    return { ok: true, msg: `售出获得 ${price * qty} 金币` };
  }

  /**
   * 工坊：开始加工
   * @param {string} recipeId 配方ID
   * @returns {{ok:boolean, msg:string}}
   */
  startProcess(recipeId) {
    if (this.workshop.state !== SLOT_STATE.IDLE) return { ok: false, msg: '工坊正在工作中' };
    const recipe = getRecipe(recipeId);
    if (!recipe) return { ok: false, msg: '未知配方' };
    const lv = calcLevel(this.player.totalExp).level;
    if (lv < recipe.unlockLevel) return { ok: false, msg: `需达到 ${recipe.unlockLevel} 级` };
    // 校验原料
    for (const [good, need] of Object.entries(recipe.inputs)) {
      if (this.player.getGood(good) < need) return { ok: false, msg: `${good} 原料不足` };
    }
    // 扣原料
    for (const [good, need] of Object.entries(recipe.inputs)) {
      this.player.removeGood(good, need);
    }
    this.workshop.start(recipe, this.now());
    this._notify();
    return { ok: true, msg: `开始制作${recipe.name}` };
  }

  /**
   * 工坊：取出成品
   * @returns {{ok:boolean, msg:string}}
   */
  collectProcess() {
    const result = this.workshop.collect();
    if (!result) return { ok: false, msg: '还没有成品' };
    this.player.addGood(result.good, result.amount);
    this.player.totalExp += getRecipe(result.good)?.exp || 0;
    this._notify();
    return { ok: true, msg: `取出成品 ×${result.amount}` };
  }

  // ===== 阶段三：养殖系统（GDD 4.3） =====

  /**
   * 建造动物舍
   * @param {number} slotIndex 槽位索引
   * @param {string} animalId 动物类型ID
   * @returns {{ok:boolean, msg:string}}
   */
  buildHabitat(slotIndex, animalId) {
    const h = this.habitats[slotIndex];
    const animal = getAnimal(animalId);
    if (!h) return { ok: false, msg: '动物舍槽位不存在' };
    if (h.state !== HABITAT_STATE.EMPTY) return { ok: false, msg: '该槽位已建造' };
    if (!animal) return { ok: false, msg: '未知动物' };
    const lv = calcLevel(this.player.totalExp).level;
    if (lv < animal.unlockLevel) return { ok: false, msg: `需达到 ${animal.unlockLevel} 级才能建造${animal.name}` };
    if (this.player.gold < animal.buildCost) return { ok: false, msg: '金币不足，无法建造' };
    this.player.gold -= animal.buildCost;
    h.build(animalId, animal.produceTime, this.now());
    this._notify();
    return { ok: true, msg: `建造了${animal.name}` };
  }

  /**
   * 喂养动物（开始生产）
   * @param {number} slotIndex 槽位索引
   * @returns {{ok:boolean, msg:string}}
   */
  feedHabitat(slotIndex) {
    const h = this.habitats[slotIndex];
    if (!h || h.state !== HABITAT_STATE.IDLE) return { ok: false, msg: '该动物舍现在不能喂养' };
    const animal = getAnimal(h.animalId);
    if (!animal) return { ok: false, msg: '未知动物' };
    if (this.player.gold < animal.feedCost) return { ok: false, msg: '金币不足，无法喂养' };
    this.player.gold -= animal.feedCost;
    h.feed(this.now());
    this._notify();
    return { ok: true, msg: `喂养了${animal.animal}，开始产出${animal.productName}` };
  }

  /**
   * 收取动物产物
   * @param {number} slotIndex 槽位索引
   * @returns {{ok:boolean, msg:string}}
   */
  collectHabitat(slotIndex) {
    const h = this.habitats[slotIndex];
    if (!h || h.state !== HABITAT_STATE.READY) return { ok: false, msg: '还没有产物可收取' };
    const animal = getAnimal(h.animalId);
    this.player.addGood(animal.product, animal.yield);
    this.player.totalExp += animal.exp;
    if (!h.collect()) return { ok: false, msg: '收取失败' };
    this._notify();
    return { ok: true, msg: `收取${animal.productName}×${animal.yield}` };
  }

  /**
   * 获取动物舍视图列表（含配置与进度，供 UI 展示）
   */
  getHabitatViews() {
    const now = this.now();
    return this.habitats.map(h => {
      const animal = h.animalId ? getAnimal(h.animalId) : null;
      return {
        index: h.index,
        state: h.state,
        animal,
        progress: h.progress(now),
        goodName: animal ? (getGood(animal.product)?.name || animal.productName) : '',
      };
    });
  }

  /**
   * 刷新当前可用订单（按等级筛选，最多3个）
   * @param {boolean} reset true=全量重置（初始化/升级），false=保留活跃订单并补空缺（交付后补位）
   * @param {string|null} excludeId 补位时需要排除的订单ID（刚交付的订单，避免立刻回填）
   */
  _refreshOrders(reset = false, excludeId = null) {
    const lv = calcLevel(this.player.totalExp).level;
    const available = getOrders().filter(o => o.unlockLevel <= lv);
    if (reset) {
      // 升级/初始化：取当前等级下前 3 个订单
      this.player.activeOrders = available.slice(0, 3).map(o => o.id);
      return;
    }
    // 补位：保留活跃订单，从游标位置轮转扫描，取未激活且非刚交付的订单补足到 3 个
    const kept = this.player.activeOrders.filter(id => available.some(o => o.id === id));
    // 最多扫描 available.length 轮即可覆盖所有候选；每轮推进一个游标位
    for (let step = 0; step < available.length && kept.length < 3; step++) {
      const candidate = available[this._orderCursor % available.length];
      this._orderCursor = (this._orderCursor + 1) % available.length;
      if (candidate.id === excludeId) continue; // 跳过刚交付的订单
      if (!kept.includes(candidate.id)) kept.push(candidate.id);
    }
    this.player.activeOrders = kept;
  }

  /**
   * 完成订单
   * @param {string} orderId 订单ID
   * @returns {{ok:boolean, msg:string}}
   */
  completeOrder(orderId) {
    const order = getOrders().find(o => o.id === orderId);
    if (!order) return { ok: false, msg: '订单不存在' };
    if (!this.player.activeOrders.includes(orderId)) return { ok: false, msg: '订单未激活' };
    const lv = calcLevel(this.player.totalExp).level;
    const prevLevel = lv;
    if (!this.player.hasGoods(order.require)) return { ok: false, msg: '商品不足，无法交付' };
    for (const [good, need] of Object.entries(order.require)) {
      this.player.removeGood(good, need);
    }
    this.player.gold += order.rewardGold;
    this.player.totalExp += order.rewardExp;
    // 交付后自动补位（D-05）：先移除已交付订单，再从已解锁池中补充新订单到满 3 个
    this.player.activeOrders = this.player.activeOrders.filter(id => id !== orderId);
    const newLevel = calcLevel(this.player.totalExp).level;
    // 升级时全量重置；否则补位并排除刚交付的订单
    if (newLevel > prevLevel) this._refreshOrders(true);
    else this._refreshOrders(false, orderId);
    this._notify();
    return { ok: true, msg: `完成订单！+${order.rewardGold}金币 +${order.rewardExp}经验`, levelUp: newLevel > prevLevel };
  }

  /**
   * 获取订单对象列表（含完成状态）
   */
  getOrderViews() {
    return this.player.activeOrders.map(id => {
      const order = getOrders().find(o => o.id === id);
      return { ...order, canComplete: this.player.hasGoods(order.require) };
    });
  }

  /** 获取当前等级信息 */
  getLevelInfo() {
    return calcLevel(this.player.totalExp);
  }

  /** 保存游戏 */
  save() {
    this.player.lastSaveAt = Math.floor(Date.now() / 1000);
    SaveSystem.save(this);
  }

  /** 注册状态变更监听器 */
  onChange(fn) { this._listeners.push(fn); }

  /** 通知状态变更 */
  _notify() {
    this._refreshAll();
    this._listeners.forEach(fn => fn(this));
  }
}

export default GameState;
