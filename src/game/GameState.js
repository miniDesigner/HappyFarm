/**
 * 游戏状态与玩法逻辑核心
 *
 * 职责：统筹玩家数据、农场地块、工坊、订单，实现最小可玩闭环：
 *   播种 → 生长(离线累积) → 收获 → 加工/交付订单 → 经验升级 → 解锁
 *
 * 所有玩法操作在此收敛为方法，UI 层只负责调用与展示，保证逻辑与表现分离。
 */

import Player from '../entity/Player.js';
import FarmTile, { TILE_STATE } from '../entity/FarmTile.js';
import Workshop, { SLOT_STATE, PRODUCTION_QUEUE } from '../entity/Workshop.js';
import AnimalHabitat, { HABITAT_STATE, ANIMAL_STAGE } from '../entity/AnimalHabitat.js';
import SaveSystem from '../system/SaveSystem.js';
import FriendService from '../services/FriendService.js';
import { track as trackEvent } from '../services/AnalyticsService.js';
import { isoParams, gridToScreen } from '../utils/iso.js';
import {
  getGameConfig, getDemoConfig, getDemoSteps, getDemoStep, getBuildConfig, getCrop, getCrops, getRecipe, getRecipes,
  getFeedRecipes, getFeedRecipe, getAnimalFeedGood, getFeedGoodName, getOrders, getLevels,
  getAnimal, getAnimals, getGood, getItemType, getShopItem, getShopItems, getPlacementConfig, getUnlocks,
  getSocialConfig, getStallSlotConfig, getStallItemConfig, getNewspaperConfig, getGoodUnlockLevel,
  isUnlocked, getUnlockLevel, getUnlocksAtLevel,
  getLongTermObstacles, getObstacleKind, getStorageUpgrades,
  getSaleChannels, getSaleChannel, getProsperityConfig, getAutomationLevels, getAutomationLevel,
  getAchievements, getAchievement, getCodexGroups, getProcessChains,
} from '../data/ConfigLoader.js';

class GameState {
  constructor() {
    this.player = new Player();
    this.tiles = [];
    this.workshop = new Workshop();
    // v0.44：饲料厂拥有独立生产槽，与工坊并行，不抢同一个配方槽
    this.feedMill = new Workshop();
    this.habitats = [];            // 动物舍槽位（阶段三养殖系统）
    // v0.7 建造系统：玩家从商店购买并放置在场景中的建筑实例
    // 每项 { uid, shopId, cx, cy, slot? }；cx/cy 为世界坐标，slot 为绑定的动物舍槽位
    this.placedBuildings = [];
    this._nextBuildingUid = 1;
    // v0.18：场景默认建筑的位置覆盖表（key=sceneProps 的 key）。
    // 配置里的 cx/cy 只是初始位置；玩家重摆后写这里并随存档保存。
    this.propPositions = {};
    this.offlineReport = null;     // 离线收益报告（供 UI 展示）
    this._listeners = [];          // 状态变更监听器
    this._orderCursor = 0;         // 订单刷新游标：整批刷新时从此处轮转取订单（v0.10）
    // v0.10：订单池被清空（全部完成或放弃）后的整批刷新时刻（秒级时间戳，0=未在等待）
    this.orderRefreshAt = 0;
    this._lastTickSec = 0;         // tick 节流：秒级变化才检查订单刷新
    // 玩家设置（住房面板里可切换，随存档持久化；旧档缺字段时用默认值）
    // v0.51：振动反馈已移除，设置项只保留 panHint
    this.settings = { panHint: true };
    // 十一步 Demo 状态（GDD v0.60 §12.1）：step 1~11
    this.demo = this._newDemoState();
    // v0.22 起无锁地块：unlockedTiles 仅作统计/存档兼容字段，恒等于地块总数。
    // v0.26：新游戏只有 initialUnlocked(4) 块真实耕地，其余位置不存在地块；
    // 新耕地全部由商店购买种植块拖入放置（往 tiles 数组 push）。
    this.unlockedTiles = getGameConfig().farm.initialUnlocked;
    this.clearedObstacles = []; // v0.22：已清理的可建造障碍 ID（土地扩建付费清理，Demo 通路）
    // v0.78 P0-B：长线清障（110 障碍/5 工具），与 Demo 的 clearedObstacles 完全隔离
    this.clearedLongTermObstacles = [];
    // v0.78 P0-C：粮仓/仓库升级等级（1..5），影响 getCapacity
    this.storageLevels = { granary: 1, warehouse: 1 };
    this._lastLevel = 1;       // 上次记录等级，用于经验升级后刷新订单池
    this.pendingLevelUp = null; // v0.14：待 UI 消费的升级事件 { level, title, unlocks }
    // v0.54：社交状态（好友列表 / 访问快照 / 摊位库存 / 每日限购）
    // 云端不可用时只保留系统好友摩若；所有字段均随存档持久化，旧档缺字段自动补默认。
    this.social = this._newSocialState();
    // v0.80：长线经营系统（出售渠道/繁华度/成就/图鉴/自动化），与社交状态彼此独立
    this.business = this._newBusinessState();
  }

  /** v0.80：新建长线经营状态；旧档缺字段时全部按此补齐 */
  _newBusinessState() {
    return {
      stats: {},          // 累计统计键 → 次数（成就进度源）
      discovered: {},     // 图鉴发现记录 { goodId|shopId: true }
      achievements: {},   // 成就领取记录 { achievementId: { claimed: true, at: ts } }
      automation: {},     // 自动化已购等级 { automationId: 1 }
      codexClaimed: {},   // 图鉴组奖励领取记录
      daily: { date: '', counts: {}, earned: 0 },
      weekly: { key: '', counts: {}, earned: 0 },
    };
  }

  /**
   * v0.80：本地日/周窗口键。周以周一为起点，按设备时区，与社交的 dailyDate 同口径。
   */
  _periodKeys() {
    const d = new Date();
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const key = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
    return { date, key };
  }

  /** 跨日/跨周重置出售次数与收入统计（不改变累计 stats） */
  _ensureBusinessPeriods() {
    const { date, key } = this._periodKeys();
    const b = this.business || (this.business = this._newBusinessState());
    if (!b.daily || b.daily.date !== date) b.daily = { date, counts: {}, earned: 0 };
    if (!b.weekly || b.weekly.key !== key) b.weekly = { key, counts: {}, earned: 0 };
  }

  /** 累计统计投递（成就与渠道限额共用），不触发重绘通知 */
  bumpStat(stat, amount = 1) {
    if (!stat) return;
    const b = this.business || (this.business = this._newBusinessState());
    b.stats[stat] = Math.max(0, (Number(b.stats[stat]) || 0) + Math.max(0, Number(amount) || 0));
  }

  /** 新建社交状态：摩若永远在列表首位 */
  _newSocialState() {
    return {
      friends: [FriendService.getMoruoFriend()],
      friendsSource: 'local',
      visiting: null,          // 当前访问的好友农场 { friendId, name, ... }
      stalls: {},              // { friendId: { goodId: stock } }，self 表示自己的摊位
      dailyBuyCount: 0,
      dailyDate: '',
      sold: {},                // 自己摊位今日售出 { goodId: count }
      bought: {},              // 自己今日买入 { 'friendId:goodId': count }
      visits: {},              // { friendId: count }
      lastRestockAt: 0,
      // v0.56：玩家自己的 8 个摊位槽（与摩若的默认摊位库存分离）
      stallSlots: this._newStallSlots(),
      // v0.59：邮报缓存（每次打开重新整理，不随存档持久化）
      newspaper: null,
    };
  }

  /** v0.56：按配置生成空摊位槽；前 free 槽解锁，后续槽位待钻石解锁 */
  _newStallSlots() {
    const cfg = getStallSlotConfig();
    const total = Math.max(1, Math.floor(Number(cfg.total) || 8));
    const free = Math.min(total, Math.max(0, Math.floor(Number(cfg.free) ?? 6)));
    return Array.from({ length: total }, (_, index) => ({
      index, unlocked: index < free, goodId: null, qty: 0, price: 0, sold: 0,
    }));
  }

  /** v0.56：旧档补齐摊位槽；前 free 槽强制解锁，后两槽沿用存档解锁状态 */
  _ensureStallSlots() {
    const def = this._newStallSlots();
    const cur = Array.isArray(this.social.stallSlots) ? this.social.stallSlots : [];
    this.social.stallSlots = def.map((slot, i) => {
      const old = cur[i];
      if (!old || typeof old !== 'object') return slot;
      return {
        index: i,
        unlocked: slot.unlocked || old.unlocked === true,
        goodId: old.goodId && getGood(old.goodId) ? old.goodId : null,
        qty: Math.max(0, Math.floor(Number(old.qty) || 0)),
        price: Math.max(0, Math.floor(Number(old.price) || 0)),
        sold: Math.max(0, Math.floor(Number(old.sold) || 0)),
      };
    });
    // 空槽不应残留数量/价格，避免旧档异常值影响上架校验
    for (const slot of this.social.stallSlots) {
      if (!slot.goodId || slot.qty <= 0) { slot.goodId = null; slot.qty = 0; slot.price = 0; }
    }
  }

  /** 本地日期键（按玩家设备时区，避免 UTC 跨天偏差） */
  _todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** 跨天重置每日计数，并按时间间隔补货（本地模拟摊位） */
  _checkSocialDaily() {
    const cfg = getSocialConfig();
    const today = this._todayKey();
    if (this.social.dailyDate !== today) {
      this.social.dailyDate = today;
      this.social.dailyBuyCount = 0;
      this.social.sold = {};
      this.social.bought = {};
      this.social.lastRestockAt = 0;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const restock = Number(cfg.restockSeconds) || 300;
    if (!this.social.lastRestockAt || nowSec - this.social.lastRestockAt >= restock) {
      this.social.lastRestockAt = nowSec;
      this._restockStalls();
    }
    this._ensureStallSlots();
  }

  /** 摩若摊位库存回到配置初值；玩家自己的摊位改用 8 槽上架数据，不再走固定库存表 */
  _restockStalls() {
    const defaults = {};
    for (const g of (getSocialConfig().stall?.goods || [])) defaults[g.goodId] = Number(g.stock) || 0;
    this.social.stalls = {
      ...(this.social.stalls || {}),
      moruo: { ...defaults },
    };
  }

  /** 取某好友的摊位库存表，缺失时按配置初始化 */
  _stallStock(friendId) {
    const key = friendId || 'self';
    if (!this.social.stalls?.[key]) {
      const defaults = {};
      for (const g of (getSocialConfig().stall?.goods || [])) defaults[g.goodId] = Number(g.stock) || 0;
      this.social.stalls[key] = defaults;
    }
    return this.social.stalls[key];
  }

  /**
   * 地块默认世界坐标。
   * 只在新建/旧档补齐时使用；玩家移动后的坐标以地块实体存档为准。
   * v0.27：开局 4 块按 2×2「田」字形排布（等距投影下呈菱形）；
   * 扩展地块从 (2,0) 起按行优先占据未占用格，避免与开局田字形重合。
   */
  _defaultTileCoords(index) {
    const cfg = getGameConfig();
    const p = isoParams(cfg.iso);
    const starter = cfg.farm.initialUnlocked;
    if (index < starter) {
      return gridToScreen(index % 2, Math.floor(index / 2), p);
    }
    const occupied = new Set(['0,0', '1,0', '0,1', '1,1']);
    let nth = 0;
    const target = index - starter;
    for (let row = 0; row < cfg.farm.rows + 10; row++) {
      for (let col = 0; col < cfg.farm.cols; col++) {
        if (occupied.has(`${col},${row}`)) continue;
        if (nth++ === target) return gridToScreen(col, row, p);
      }
    }
    return gridToScreen(index % cfg.farm.cols, Math.floor(index / cfg.farm.cols), p);
  }

  /** 读取场景默认建筑的当前位置（配置初值 + 可重摆建筑的存档覆盖） */
  getPropPosition(key) {
    const prop = getGameConfig().layout.sceneProps?.[key];
    if (!prop) return null;
    // v0.35：只有白名单内的建筑接受玩家重摆覆盖。住房/订单板关闭移动后，
    // 旧存档残留的 propPositions 变为惰性数据，画面回到配置中的初始布局。
    const movable = (getPlacementConfig().movableSceneProps || []).includes(key);
    const override = movable ? this.propPositions?.[key] : null;
    return { ...prop, cx: override?.cx ?? prop.cx, cy: override?.cy ?? prop.cy };
  }

  /**
   * v0.32：带 owner 的禁放区跟随对应建筑的当前位置。
   * 主屋可重摆后，禁放圈必须跟着走，否则会在原地留下「看不见的墙」。
   */
  _noBuildZones() {
    return (getPlacementConfig().noBuild || []).map(zone => {
      if (!zone.owner) return zone;
      const prop = this.getPropPosition(zone.owner);
      return prop ? { ...zone, x: prop.cx, y: prop.cy } : zone;
    });
  }

  /**
   * v0.61 旧档迁移：基础/混合饲料（feed）统一折算成鸡饲料；
   * 在制或待取槽位的旧配方按语义改指鸡/牛饲料，保证读档后仍能取出并喂养。
   */
  _migrateLegacyFeed() {
    const inv = this.player?.inventory;
    if (inv && Object.prototype.hasOwnProperty.call(inv, 'feed')) {
      const n = Math.max(0, Number(inv.feed) || 0);
      if (n > 0) inv.chickenFeed = (Number(inv.chickenFeed) || 0) + n;
      delete inv.feed;
    }
    const remap = { feed: 'chickenFeed', cornFeed: 'chickenFeed', mixedFeed: 'cowFeed' };
    for (const slot of this.feedMill?.slots || []) {
      const next = remap[slot.recipeId];
      if (!next) continue;
      slot.recipeId = next;
      if (slot.outputGood === 'feed') slot.outputGood = getFeedRecipe(next)?.output || next;
    }
  }

  /**
   * v0.67：旧档里若还残留小麦/玉米种子，按 1:1 折算成对应作物进粮仓后彻底删除道具。
   * 不凭空吞库存，也不给新体系留下任何种子入口；新档不会走到这里。
   */
  _migrateLegacySeeds() {
    const remap = { wheatSeed: 'wheat', cornSeed: 'corn' };
    for (const [seedId, cropId] of Object.entries(remap)) {
      const n = Math.max(0, Number(this.player.getGood(seedId)) || 0);
      if (n > 0) {
        this.player.removeGood(seedId, n);
        this.player.addGood(cropId, n);
      }
      delete this.player.inventory[seedId];
      delete this.player.granary[seedId];
    }
  }

  /** 创建一份全新的十四步 Demo 状态 */
  _newDemoState() {
    return {
      step: 1,
      completed: false,
      // v0.60：累计次数（步骤目标由 GAME.demo.steps[].goal 配置，旧档从 flags 推导）
      counters: {
        // 长线玩法保留，兼容旧档与旧测试
        planted: 0, harvested: 0, orderDone: 0, builtPlot: 0,
        expanded: 0, builtWorkshop: 0, processed: 0, processedOrderDone: 0,
        builtFeedmill: 0, builtCoop: 0, animalHoused: 0, fedAnimal: 0, collectedAnimal: 0,
        // v0.60：十一步 Demo 新增分项计数
        harvestedWheat: 0, plantedWheat: 0, plantedCorn: 0, processedCornFeed: 0, eggOrderDone: 0,
        // v0.64：社交拓展三步的分项计数（v0.67：买种子改为买作物）
        moruoMessageRead: 0, visitedMoruo: 0, boughtWheat: 0, boughtCorn: 0,
      },
      flags: {
        planted: false, harvested: false, orderDone: false, builtPlot: false,
        expanded: false, builtWorkshop: false, processed: false, processedOrderDone: false,
        builtFeedmill: false, builtCoop: false, animalHoused: false, fedAnimal: false, collectedAnimal: false,
        harvestedWheat: false, plantedWheat: false, plantedCorn: false,
        processedCornFeed: false, eggOrderDone: false,
        moruoMessageRead: false, visitedMoruo: false,
        boughtWheat: false, boughtCorn: false,
      },
    };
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
      // v0.39：设置项向后兼容，旧档缺字段时沿用上面的默认值
      this.settings = { ...this.settings, ...(save.settings || {}) };
      // v0.51：旧档中的 vibration 开关已失效，读档后剔除，避免继续写回存档
      delete this.settings.vibration;
      this.player = Player.fromJSON(save.player);
      // v0.67：旧种子库存折算成对应作物后删除道具，读档即完成迁移
      this._migrateLegacySeeds();
      this.tiles = (save.tiles || []).map((t, i) => FarmTile.fromJSON(t, i, this._defaultTileCoords(i)));
      this.workshop = Workshop.fromJSON(save.workshop);
      // v0.44：旧档没有 feedMill 字段时得到空闲槽，已建饲料厂由 placedBuildings 判定
      this.feedMill = Workshop.fromJSON(save.feedMill);
      // v0.61：旧档通用饲料库存与在制配方迁移到动物专属饲料
      this._migrateLegacyFeed();
      // 恢复动物舍（旧存档无此字段时补空槽，保证向后兼容）
      this.habitats = (save.habitats || []).map((h, i) => AnimalHabitat.fromJSON(h, i));
      // 恢复已放置建筑（旧存档无此字段时为空；其建造效果已固化在 flags/unlockedTiles/habitats 中，不重复结算）
      const savedPlaced = save.demo?.placedBuildings || save.placedBuildings;
      // v0.20：旧档里的「种植块」是浮空装饰实例，其效果已固化在 tiles/unlockedTiles；
      // 新模型下它已由真实耕地实体表达，读档时丢弃，避免继续绘制浮空土块。
      this.placedBuildings = Array.isArray(savedPlaced)
        ? savedPlaced.filter(b => b?.shopId !== 'plot').map(b => ({ ...b }))
        : [];
      // v0.21 存档迁移：旧版「买动物舍即自带动物」的建筑，补回 animalId 标记，
      // 避免新模型把它当成空栏位重复售卖动物。
      for (const b of this.placedBuildings) {
        if (['chicken', 'cow', 'sheep'].includes(b.shopId) && Number.isInteger(b.slot)) {
          const h = this.habitats[b.slot];
          if (h && h.state !== HABITAT_STATE.EMPTY && h.animalId) b.animalId = h.animalId;
        }
      }
      this._nextBuildingUid = this.placedBuildings.reduce((mx, b) => Math.max(mx, (b.uid || 0) + 1), 1);
      // v0.10 存档兼容：旧档没有 orderRefreshAt，空池时按「刚清空」重新计时
      this.orderRefreshAt = Number(save.demo?.orderRefreshAt || 0);
      // 恢复五步 Demo 进度（旧存档无此字段时保持新游戏默认状态）
      const d = save.demo;
      if (d) {
        this.demo = {
          step: d.step || 1,
          completed: !!d.completed,
          // v0.52：旧档无 counters，读档时从 flags 推导（每个 true 记 1 次）；读档推进不补发步骤奖励
          counters: { ...this.demo.counters, ...(d.counters || {}) },
          flags: { ...this.demo.flags, ...(d.flags || {}) },
        };
        for (const key of Object.keys(this.demo.counters)) {
          if (!this.demo.counters[key] && this.demo.flags[key]) this.demo.counters[key] = 1;
        }
        // v0.67：旧 STEP14「买两种种子」计数迁移到「买小麦/玉米」，避免老玩家 Demo 倒退
        const migrateBought = (from, to) => {
          const oldCount = Number(this.demo.counters[from]) || 0;
          if (oldCount > 0 && !(Number(this.demo.counters[to]) > 0)) {
            this.demo.counters[to] = oldCount;
            this.demo.flags[to] = true;
          }
          delete this.demo.counters[from];
          delete this.demo.flags[from];
        };
        migrateBought('boughtWheatSeed', 'boughtWheat');
        migrateBought('boughtCornSeed', 'boughtCorn');
        // v0.60：旧档旗标迁移到十一步分项计数。收割按 4 块折算；
        // 旧养殖闭环已走过的玩家视为已经会种玉米/制饲料，避免新 Demo 卡在 STEP7/8。
        const migrateFlag = (from, to, count = 1) => {
          if (!d.flags?.[from] || this.demo.flags[to]) return;
          this.demo.flags[to] = true;
          this.demo.counters[to] = Math.max(Number(this.demo.counters[to]) || 0, count);
        };
        migrateFlag('harvested', 'harvestedWheat', 4);
        migrateFlag('planted', 'plantedWheat');
        if (d.flags?.fedAnimal) {
          migrateFlag('fedAnimal', 'plantedCorn');
          migrateFlag('fedAnimal', 'processedCornFeed');
          // 旧 Demo 只养 1 只，新 STEP4 需 2 只；老玩家直接折算为已完成
          this.demo.counters.animalHoused = Math.max(Number(this.demo.counters.animalHoused) || 0, 2);
        }
        // v0.9 存档兼容：旧档的 sold 等价于新的「已交付过订单」
        if (d.flags?.sold && !d.flags.orderDone) {
          this.demo.flags.orderDone = true;
          this.demo.counters.orderDone = Math.max(1, this.demo.counters.orderDone);
        }
        this._suppressDemoReward = true;
        // v0.22：旧档的 unlockedTiles 不再作为锁判定，统一以实际地块数为准
        this.clearedObstacles = Array.isArray(d.clearedObstacles) ? [...d.clearedObstacles] : [];
        // v0.78 P0-B/C：长线清障与仓储升级（旧档缺字段补默认）
        this.clearedLongTermObstacles = Array.isArray(d.clearedLongTermObstacles) ? [...d.clearedLongTermObstacles] : [];
        this.storageLevels = {
          granary: Math.min(5, Math.max(1, Number(d.storageLevels?.granary) || 1)),
          warehouse: Math.min(5, Math.max(1, Number(d.storageLevels?.warehouse) || 1)),
        };
        this.player.storageLevels = { ...this.storageLevels }; // 与 Player 容量读取同源
        // v0.18：恢复场景默认建筑的重摆位置
        this.propPositions = d.propPositions && typeof d.propPositions === 'object' ? { ...d.propPositions } : {};
      }
      // 旧档兼容：只补齐到开局底线（4 块），不删除玩家已购买/已生成的多余耕地
      const total = cfg.farm.initialUnlocked;
      while (this.tiles.length < total) {
        const i = this.tiles.length;
        this.tiles.push(new FarmTile(i, this._defaultTileCoords(i)));
      }
      while (this.habitats.length < habitatCount) this.habitats.push(new AnimalHabitat(this.habitats.length));
      this.unlockedTiles = this.tiles.length; // v0.22：统计字段恒等于实际地块数
      this._applyOffline(save.savedAt || this.player.lastSaveAt);
    } else {
      // 新游戏
      this.player.gold = cfg.economy.initialGold;
      this.player.diamonds = cfg.economy.initialDiamonds;
      // v0.27：粮仓开局为空（starterCrops 缺省为空），第一轮种粮来自收割开局成熟小麦
      for (const [cropId, qty] of Object.entries(cfg.economy.starterCrops || {})) {
        this.player.addGood(cropId, qty);
      }
      // v0.27：开局 4 块田字形耕地全部预置成熟小麦，玩家第一步先收割
      const starterCrop = getCrop('wheat');
      const now = this.now();
      const total = cfg.farm.initialUnlocked;
      for (let i = 0; i < total; i++) {
        const tile = new FarmTile(i, this._defaultTileCoords(i));
        if (starterCrop) {
          tile.plant(starterCrop.id, starterCrop.growTime, now - starterCrop.growTime);
          tile.growth = starterCrop.growTime;
          tile.lastSettleAt = now;
          tile.state = TILE_STATE.READY;
          tile.wateredAt = now;
          tile.fertilizedAt = now;
          tile.dewormedAt = now;
          tile.care = { dry: false, lowFert: false, pest: false };
        }
        this.tiles.push(tile);
      }
      for (let i = 0; i < habitatCount; i++) this.habitats.push(new AnimalHabitat(i));
      this._refreshOrders();
      // v0.60：Demo 初始鸡蛋订单固定上板（不占用常规 3 槽，升级/补单时由 _refreshOrders 保留）
      const demoOrder = getOrders().find(o => o.demoInitial);
      if (demoOrder && !this.player.activeOrders.includes(demoOrder.id)) {
        this.player.activeOrders.unshift(demoOrder.id);
      }
    }
    // v0.54：恢复社交状态；旧档没有 social 字段时保持默认（只有摩若 + 空库存）
    if (save && save.player && save.social && typeof save.social === 'object') {
      const sv = save.social;
      const cloudFriends = Array.isArray(sv.friends) ? sv.friends.filter(f => f?.id && f.id !== 'moruo') : [];
      this.social = {
        ...this.social,
        ...sv,
        friends: [FriendService.getMoruoFriend(), ...cloudFriends],
        stalls: (sv.stalls && typeof sv.stalls === 'object') ? { ...sv.stalls } : {},
        visiting: (sv.visiting && typeof sv.visiting === 'object') ? sv.visiting : null,
        sold: sv.sold || {}, bought: sv.bought || {}, visits: sv.visits || {},
        // v0.56：旧档缺 stallSlots 时由 _ensureStallSlots 补齐
        stallSlots: Array.isArray(sv.stallSlots) ? sv.stallSlots : this._newStallSlots(),
      };
      this._checkSocialDaily();
    }
    // v0.80：恢复长线经营状态；旧档缺字段时用默认值补齐，统计键保持原值不重算
    if (save && save.business && typeof save.business === 'object') {
      const def = this._newBusinessState();
      const b = save.business;
      this.business = {
        stats: { ...(b.stats || {}) },
        discovered: { ...(b.discovered || {}) },
        achievements: { ...(b.achievements || {}) },
        automation: { ...(b.automation || {}) },
        codexClaimed: { ...(b.codexClaimed || {}) },
        daily: b.daily || def.daily,
        weekly: b.weekly || def.weekly,
      };
    }
    this._ensureBusinessPeriods();
    // v0.69：Demo 鸡蛋订单交付前旧档多订单收敛为唯一 o0；交付后沿用常规补单口径
    if (this.isDemoOrderLocked()) this._refreshOrders();
    else if (this.player.activeOrders.length === 0 && !this.orderRefreshAt) this._refreshOrders();
    // 离线期间空池倒计时可能已到期，读档时立即补刷新，不让玩家对着空板干等
    this._checkOrderRefresh();
    this._refreshAll();
    this._checkSocialDaily(); // v0.54：新档/旧档补齐摊位库存与每日计数
    this._lastLevel = this.player.level;
    this.pendingLevelUp = null; // 读档不算「本次升级」，不弹升级提示
    this._advanceDemo();
    this._suppressDemoReward = false; // v0.52：仅读档补算免奖励，之后的正常操作照常发奖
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
    let readyFeedMill = false;
    this.tiles.forEach(t => {
      const before = t.state;
      t.refresh(now);
      if (before === TILE_STATE.GROWING && t.state === TILE_STATE.READY) readyCrops++;
    });
    // v0.48：多队列下任意一条新完成都要进离线报告，不再只看第 1 条队列
    if (this.workshop.refresh(now) > 0) readyWorkshop = true;
    if (this.feedMill.refresh(now) > 0) readyFeedMill = true;
    let readyAnimals = 0;
    (this.habitats || []).forEach(h => {
      const before = h.state;
      h.refresh(now);
      if (before === HABITAT_STATE.PRODUCING && h.state === HABITAT_STATE.READY) readyAnimals++;
    });
    this.offlineReport = (readyCrops > 0 || readyWorkshop || readyFeedMill || readyAnimals > 0)
      ? { readyCrops, readyWorkshop, readyFeedMill, readyAnimals, capped, seconds } : null;
  }

  /**
   * 当前逻辑时间（秒，真实时间）
   * 正式版改为服务器时间戳即可，逻辑不变。
   */
  now() {
    return Math.floor(Date.now() / 1000);
  }

  /** 刷新所有地块、工坊、饲料厂与动物舍状态 */
  _refreshAll() {
    const now = this.now();
    this.tiles.forEach(t => t.refresh(now));
    this.workshop.refresh(now);
    this.feedMill.refresh(now);
    (this.habitats || []).forEach(h => h.refresh(now));
  }

  /* ==================== 五步 Demo 流程（GDD v0.4 §12.1）==================== */

  /**
   * v0.22：锁地块设定已删除，全部地块初始即可播种。
   * 保留本方法只为兼容外部旧调用/测试，恒返回 true。
   */
  isTileUnlocked() {
    return true;
  }

  /**
   * v0.22：往 tiles 数组末尾追加真实可耕地（种植块落地与旧建造入口共用）。
   * 新地块 index 自增、默认坐标沿等距网格继续延伸，立即可播种/命中/重摆/存档。
   * @param {number} count 新增块数
   * @returns {Array<number>} 新地块的 index 列表
   */
  _appendTiles(count) {
    const cap = getGameConfig().demo.maxTiles || 24;
    const added = Math.max(0, Math.min(count, cap - this.tiles.length));
    const indices = [];
    for (let i = 0; i < added; i++) {
      const idx = this.tiles.length;
      this.tiles.push(new FarmTile(idx, this._defaultTileCoords(idx)));
      indices.push(idx);
    }
    this.unlockedTiles = this.tiles.length; // 统计字段恒等于实际地块数
    return indices;
  }

  /**
   * 建造田地（v0.60 STEP6，旧称种植块）：扣金币，真正新增 N 块可耕地
   * @returns {{ok:boolean, msg:string}}
   */
  buildPlot() {
    const cfg = getBuildConfig('plot');
    const cap = getGameConfig().demo.maxTiles || 24;
    if (this.tiles.length >= cap) return { ok: false, msg: '耕地已达上限' };
    if (this.player.gold < cfg.cost) return { ok: false, msg: `建造田地需要 ${cfg.cost} 金币` };
    this.player.gold -= cfg.cost;
    const indices = this._appendTiles(cfg.unlockTiles ?? 1);
    this._bumpDemo('builtPlot');
    this._notify();
    return { ok: true, msg: `田地落成！新增 ${indices.length} 块耕地`, tileIndices: indices };
  }

  /**
   * 土地扩建（STEP3 前半）：v0.22 改为清理农场的树/石障碍，扩大可建造区域。
   * 已清理的障碍 ID 存 clearedObstacles，canPlaceAt/canMoveTo 据此放开禁放圈。
   * @returns {{ok:boolean, msg:string}}
   */
  expandLand() {
    const demoCfg = getDemoConfig();
    if (this.demo.flags.expanded) return { ok: false, msg: '农场已清理完毕' };
    if (!this.demo.flags.builtPlot) return { ok: false, msg: '请先建造种植块' };
    if (this.player.gold < demoCfg.expandCost) return { ok: false, msg: `清理农场需要 ${demoCfg.expandCost} 金币` };
    const obstacles = getPlacementConfig().clearableObstacles || [];
    const remaining = obstacles.filter(o => !this.clearedObstacles.includes(o.id));
    if (remaining.length === 0) return { ok: false, msg: '没有需要清理的障碍了' };
    this.player.gold -= demoCfg.expandCost;
    this.clearedObstacles = obstacles.map(o => o.id);
    this._bumpDemo('expanded');
    this._notify();
    return { ok: true, msg: `清理完成！移走 ${remaining.length} 处树石，可建造区域扩大`, cleared: remaining.length };
  }

  /** v0.22：指定世界点是否落在「未清理障碍」的禁放圈内 */
  isBlockedByObstacle(wx, wy) {
    return (getPlacementConfig().clearableObstacles || []).some(o =>
      !this.clearedObstacles.includes(o.id) && Math.hypot(wx - o.cx, wy - o.cy) < o.r);
  }

  // ===== v0.78 P0-B：长线清障系统（与 Demo expandLand 完全隔离）=====

  /** 未清理的长线障碍列表（供渲染画热区/美术） */
  getRemainingLongTermObstacles() {
    const cleared = new Set(this.clearedLongTermObstacles);
    return getLongTermObstacles().filter(o => !cleared.has(o.id));
  }

  /** 长线清障总进度 */
  getExpansionProgress() {
    const total = getLongTermObstacles().length;
    const cleared = this.clearedLongTermObstacles.length;
    return { total, cleared, remaining: total - cleared, percent: total ? cleared / total : 0 };
  }

  /**
   * 点击障碍后的状态视图：类型/工具/持有量/所需滑动次数/是否可清。
   * 未知障碍返回 null。
   */
  getObstacleView(id) {
    const o = getLongTermObstacles().find(x => x.id === id);
    if (!o) return null;
    if (this.clearedLongTermObstacles.includes(id)) return { ...o, cleared: true, canClear: false };
    const kind = getObstacleKind(o.kind) || {};
    const have = this.player.getGood(o.tool);
    return {
      ...o,
      kindName: kind.name || o.kind,
      icon: kind.icon || '🪨',
      toolName: kind.toolName || o.tool,
      swipes: kind.swipes || 2,
      have,
      canClear: have >= 1,
      cleared: false,
      reason: have >= 1 ? '' : `需要 ${kind.toolName || o.tool} ×1（高级订单/交易获得）`,
    };
  }

  /**
   * 滑动清理完成：校验工具 → 扣 1 工具 → 标记障碍已清 → 释放禁放圈。
   * 工具专一匹配（每种障碍只吃对应工具），工具不可生产。
   * @param {string} id 障碍 ID
   * @returns {{ok:boolean,msg:string}}
   */
  clearLongTermObstacle(id) {
    const view = this.getObstacleView(id);
    if (!view) return { ok: false, msg: '障碍不存在' };
    if (view.cleared) return { ok: false, msg: '该障碍已清理' };
    if (!view.canClear) return { ok: false, msg: view.reason };
    this.player.removeGood(view.tool, 1);
    this.clearedLongTermObstacles.push(id);
    this._notify();
    trackEvent('obstacle_clear', { kind: view.kind, tool: view.tool });
    const p = this.getExpansionProgress();
    return { ok: true, msg: `清理完成！${view.kindName}已移除（进度 ${p.cleared}/${p.total}）`, tool: view.tool };
  }

  // ===== v0.78 P0-C：仓储双材料升级 =====

  /** 取某存储当前等级与容量 */
  getStorageLevel(store) { return this.storageLevels?.[store] || 1; }

  /** 取某存储下一级升级视图（成本/是否可升/缺料提示），满级返回 null */
  getStorageUpgradeView(store) {
    const cfg = getStorageUpgrades()[store];
    if (!cfg) return null;
    const cur = this.getStorageLevel(store);
    // levels[0]=Lv1 初始(null)；levels[N-1] 是升到 LvN 的成本；满级 = levels.length
    const maxLv = cfg.levels.length;
    if (cur >= maxLv) return { store, level: cur, maxLevel: maxLv, maxed: true, canUpgrade: false };
    const cost = cfg.levels[cur]; // 升到 Lv(cur+1) 的成本
    const missingGoods = {};
    for (const [g, n] of Object.entries(cost.goods)) {
      const short = n - this.player.getGood(g);
      if (short > 0) missingGoods[g] = short;
    }
    const goldShort = cost.gold - this.player.gold;
    const canUpgrade = goldShort <= 0 && Object.keys(missingGoods).length === 0;
    let reason = '';
    if (goldShort > 0) reason = `还缺 ${goldShort} 金币`;
    else if (Object.keys(missingGoods).length) {
      reason = '还缺 ' + Object.entries(missingGoods).map(([g, n]) => `${g}×${n}`).join('、');
    }
    return {
      store, level: cur, targetLevel: cur + 1, maxLevel: maxLv, maxed: false,
      newCapacity: cost.capacity, gold: cost.gold, goods: { ...cost.goods },
      missingGoods, goldShort, canUpgrade, reason,
    };
  }

  /** 执行仓储升级：校验金币 + 全部材料，扣除后等级 +1（容量由 Player.getCapacity 读等级） */
  upgradeStorage(store) {
    const view = this.getStorageUpgradeView(store);
    if (!view) return { ok: false, msg: '存储类型不存在' };
    if (view.maxed) return { ok: false, msg: '已是最高等级' };
    if (!view.canUpgrade) return { ok: false, msg: view.reason };
    this.player.gold -= view.gold;
    for (const [g, n] of Object.entries(view.goods)) this.player.removeGood(g, n);
    this.storageLevels[store] = view.targetLevel;
    this.player.storageLevels = { ...this.storageLevels }; // 容量读取的唯一源在 Player
    this._notify();
    trackEvent('storage_upgrade', { store, level: view.targetLevel });
    const label = store === 'granary' ? '粮仓' : '仓库';
    return {
      ok: true,
      msg: `${label}升级到 Lv${view.targetLevel}！容量提升至 ${view.newCapacity}`,
      level: view.targetLevel, capacity: view.newCapacity,
    };
  }

  /**
   * 建造加工坊（STEP3 后半）：扩建后才能建，落成后开启加工与加工订单
   * @returns {{ok:boolean, msg:string}}
   */
  buildWorkshop() {
    const cfg = getBuildConfig('workshop');
    if (this.demo.flags.builtWorkshop) return { ok: false, msg: '加工坊已经建好了' };
    if (!this.demo.flags.expanded) return { ok: false, msg: '需要先清理农场障碍' };
    if (this.player.gold < cfg.cost) return { ok: false, msg: `建造加工坊需要 ${cfg.cost} 金币` };
    this.player.gold -= cfg.cost;
    this._bumpDemo('builtWorkshop');
    this._notify();
    return { ok: true, msg: '加工坊落成！可以加工物资了' };
  }

  /**
   * 获取建造列表视图（UI 灰显与逻辑校验共用一个来源）
   * @returns {Array<{id:string,name:string,cost:number,available:boolean,reason:string,done:boolean}>}
   */
  getBuildViews() {
    const demoCfg = getDemoConfig();
    const cap = getGameConfig().demo.maxTiles || 24;
    const plotCfg = getBuildConfig('plot');
    const wsCfg = getBuildConfig('workshop');
    const make = (id, name, cost, available, reason, done) => ({ id, name, cost, available, reason, done });
    return [
      make('plot', plotCfg.name, plotCfg.cost,
        this.tiles.length < cap && this.player.gold >= plotCfg.cost,
        this.tiles.length >= cap ? '耕地已满' : '金币不足',
        this.demo.flags.builtPlot),
      make('expand', '清理农场', demoCfg.expandCost,
        !this.demo.flags.expanded && this.demo.flags.builtPlot && this.player.gold >= demoCfg.expandCost,
        this.demo.flags.expanded ? '已清理'
          : (!this.demo.flags.builtPlot ? '需先建田地' : (this.player.gold < demoCfg.expandCost ? '金币不足' : '')),
        this.demo.flags.expanded),
      make('workshop', wsCfg.name, wsCfg.cost,
        !this.demo.flags.builtWorkshop && this.demo.flags.expanded && this.player.gold >= wsCfg.cost,
        this.demo.flags.builtWorkshop ? '已建成'
          : (!this.demo.flags.expanded ? '需先清理农场' : (this.player.gold < wsCfg.cost ? '金币不足' : '')),
        this.demo.flags.builtWorkshop),
    ];
  }

  /* ==================== 建造系统 v0.7：商店购买 + 场景放置 + 长按重摆 ==================== */

  /** 是否已放置了某种 effect 的建筑（workshop 还需兼容旧存档 flags；feedmill 只看实物） */
  _hasPlacedEffect(effect) {
    if (effect === 'workshop' && this.demo.flags.builtWorkshop) return true;
    return this.placedBuildings.some(b => getShopItem(b.shopId)?.effect === effect);
  }

  /** 已被场景建筑绑定的动物栏位索引集合 */
  _boundSlots() {
    const set = new Set();
    for (const b of this.placedBuildings) if (Number.isInteger(b.slot)) set.add(b.slot);
    return set;
  }

  /** 未被建筑占用、且处于空态的动物栏位（养殖建筑落地时申请） */
  _freeShelterSlot() {
    const bound = this._boundSlots();
    return this.habitats.find(h => h.state === HABITAT_STATE.EMPTY && !bound.has(h.index)) || null;
  }

  /**
   * v0.46：某类动物可入住的围栏候选（预览与提交共用）。
   * 一栋围栏可容纳同类多只（鸡舍 7），因此判据从「栏位是否空」改为「是否满容 / 是否混养」。
   */
  _animalTargets(animalId) {
    const capacity = getAnimal(animalId)?.capacity ?? 1;
    return this.placedBuildings
      .filter(b => getShopItem(b.shopId)?.shelterFor === animalId)
      .map(b => {
        const h = Number.isInteger(b.slot) ? this.habitats[b.slot] : null;
        let reason = '';
        if (!h) reason = '养殖围栏栏位异常';
        else if (h.animals.length >= capacity) reason = '围栏已满';
        else if (h.animals.length && h.animals[0].animalId !== animalId) reason = '这栋围栏只养同类动物';
        return { building: b, slot: h, ok: !reason, reason };
      });
  }

  /**
   * v0.46：动物商品在世界坐标处的落点判定。
   * 必须命中对应类型的围栏（世界矩形与渲染热区一致），错配/空地/满容均不成交。
   * @returns {{ok:boolean, reason:string, building?:object, slot?:object}}
   */
  findAnimalTarget(shopId, wx, wy) {
    const item = getShopItem(shopId);
    if (!item || item.effect !== 'animal') return { ok: false, reason: '不是动物商品' };
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return { ok: false, reason: '落点无效' };
    // v0.46：围栏比旧小屋宽，命中矩形同步放大（与 RenderSystem 注册的热区同源）
    const inRect = (b) => wx >= b.cx - 66 && wx <= b.cx + 66 && wy >= b.cy - 52 && wy <= b.cy + 52;
    const candidates = this._animalTargets(item.animalId);
    let best = null;
    for (const t of candidates) {
      if (!inRect(t.building)) continue;
      const dist = Math.hypot(wx - t.building.cx, wy - t.building.cy);
      if (!best || dist < best.dist) best = { ...t, dist };
    }
    if (best) {
      if (!best.ok) return { ok: false, reason: best.reason, building: best.building, slot: best.slot };
      return { ok: true, reason: '', building: best.building, slot: best.slot };
    }
    // 命中了别的类型建筑 → 给出更精确的错配提示
    const wrong = this.placedBuildings.some(b => inRect(b) && getShopItem(b.shopId)?.effect === 'shelter');
    return {
      ok: false,
      reason: wrong ? `${getAnimal(item.animalId)?.animal || '动物'}不能住进这个养殖舍` : '请把动物拖到对应的养殖建筑上',
    };
  }

  /**
   * 商店条目的可购买视图（逻辑层唯一口径，UI 灰显与直接调用共用）
   * @param {string|null} categoryId 建筑分类ID；null=全部分类
   */
  getShopViews(categoryId = null) {
    const lv = this.player.level;
    const cap = getGameConfig().demo.maxTiles || 24; // v0.22：上限改为动态新增耕地数
    return Object.values(getShopItems())
      .filter(item => !categoryId || item.category === categoryId)
      .map(item => {
        let reason = '';
        if (!isUnlocked('shopItem', item.id, lv)) reason = `需 ${getUnlockLevel('shopItem', item.id)} 级`;
        else if (this.player.gold < item.cost) reason = '金币不足';
        else if (item.effect === 'tiles' && this.tiles.length >= cap) reason = '耕地已满';
        else if (item.effect === 'expand') {
          // v0.52：清障扩建是可直接点击执行的「服务型商品」，不进放置模式
          reason = this.demo.flags.expanded ? '已清理'
            : (!this.demo.flags.builtPlot ? '需先建田地' : (this.player.gold < item.cost ? '金币不足' : ''));
        }
        else if (item.effect === 'workshop' && this._hasPlacedEffect('workshop')) reason = '已建成';
        else if (item.effect === 'feedmill' && this._hasPlacedEffect('feedmill')) reason = '已建成';
        else if (item.effect === 'shelter' && !this._freeShelterSlot()
          && !['apiary', 'silkwormHouse'].includes(item.id)) reason = '没有空余栏位';
        else if (item.effect === 'animal') {
          const targets = this._animalTargets(item.animalId);
          reason = targets.length === 0 ? '需先建造对应养殖建筑'
            : (targets.some(t => t.ok) ? '' : (targets[0]?.reason || '围栏已满'));
        }
        return { ...item, available: !reason, reason };
      });
  }

  /** 该商店条目是否为「种植块」（新增耕地、需要吸附到田格的一类） */
  _isPlotItem(shopId) {
    const item = getShopItem(shopId);
    return !!item && (item.effect === 'tiles' || item.id === 'plot');
  }

  /**
   * 世界坐标是否可放置建筑（与渲染预览共用的唯一合法判定）。
   * 禁放：世界边界外 / 核心农田 / 固定建筑 / 主屋与湖区 / T 字横路 / 已放置建筑。
   * @param {number} wx 世界X
   * @param {number} wy 世界Y
   * @param {number|null} excludeUid 重摆时排除自身
   * @param {boolean} isPlot 是否为种植块：改用田格 L1 判重，允许吸附到相邻空格
   */
  canPlaceAt(wx, wy, excludeUid = null, isPlot = false) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return false;
    const cfg = getGameConfig();
    const world = cfg.world;
    if (wx < world.minX + 40 || wx > world.minX + world.width - 40) return false;
    if (wy < world.minY + 40 || wy > world.minY + world.height - 40) return false;

    // v0.18：每块农田都是独立可移动单元，禁放区按地块「当前坐标」动态计算。
    // 普通建筑用扩大的菱形（半宽/半高各 +30）覆盖田缝，避免卡进缝隙；
    // v0.19 种植块要贴着田格摆放，改用与地块一致的 L1 判重，只有同格才算占用。
    const p = isoParams(cfg.iso);
    const padX = p.halfW + 30, padY = p.halfH + 30;
    for (const tile of this.tiles) {
      if (isPlot) {
        if (Math.abs(wx - tile.cx) / p.halfW + Math.abs(wy - tile.cy) / p.halfH < 1.15) return false;
      } else if (Math.abs(wx - tile.cx) / padX + Math.abs(wy - tile.cy) / padY < 1) return false;
    }

    // 场景默认建筑（粮仓/仓库/订单板）按运行时位置判定；商店是左下角 UI 按钮，不占场景空间
    const gap = getPlacementConfig().minGap || 64;
    // v0.77：workshop 固定入口已移除，不再占用不可见的禁放位
    for (const key of ['granary', 'barn', 'orderBoard']) {
      const prop = this.getPropPosition(key);
      if (prop && Math.hypot(wx - prop.cx, wy - prop.cy) < gap) return false;
    }

    // 场景硬禁放区（主屋、湖区）；主屋移动后其禁放圈随行（v0.32）
    for (const zone of this._noBuildZones()) {
      const dx = (wx - zone.x) / zone.rx, dy = (wy - zone.y) / zone.ry;
      if (dx * dx + dy * dy < 1) return false;
    }
    // v0.22：未清理的树/石障碍形成禁放圈，扩建清理后放开
    if (this.isBlockedByObstacle(wx, wy)) return false;
    // T 字横路：v0.34 道路平移后世界坐标 y ≈ 0.5x + 433.5（定稿 y=0.5x+484，减原点后换算）
    if (Math.abs(wy - (0.5 * wx + 433.5)) < (getPlacementConfig().roadBand || 20)) return false;

    // 已放置建筑互不重叠；种植块与种植块之间同样按田格 L1 判重，才能首尾相接
    for (const b of this.placedBuildings) {
      if (b.uid === excludeUid) continue;
      if (isPlot && this._isPlotItem(b.shopId)) {
        if (Math.abs(wx - b.cx) / p.halfW + Math.abs(wy - b.cy) / p.halfH < 1.15) return false;
      } else if (Math.hypot(wx - b.cx, wy - b.cy) < gap) {
        return false;
      }
    }
    return true;
  }

  /**
   * 从商店购买并放置建筑：仅在落点合法时扣费与生效（拖到非法位置=取消，不扣钱）。
   * @returns {{ok:boolean, msg:string, uid?:number}}
   */
  placeBuilding(shopId, wx, wy) {
    const item = getShopItem(shopId);
    if (!item) return { ok: false, msg: '未知商店条目' };
    const view = this.getShopViews().find(v => v.id === shopId);
    if (!view || !view.available) return { ok: false, msg: view?.reason || '当前无法购买' };

    // v0.46：动物不落在空地——必须拖到对应围栏上，满容前都可继续入住。
    if (item.effect === 'animal') {
      const target = this.findAnimalTarget(shopId, wx, wy);
      if (!target.ok) return { ok: false, msg: target.reason };
      const animal = getAnimal(item.animalId);
      const added = target.slot.addAnimal(
        item.animalId, animal.produceTime, animal.capacity ?? 1, animal.restTime);
      if (!added.ok) return { ok: false, msg: added.reason };
      this.player.gold -= item.cost;
      target.building.animalId = item.animalId;
      this._bumpDemo('animalHoused'); // v0.53：STEP5 小鸡入住围栏
      this._notify();
      const count = target.slot.animals.length;
      const capacity = animal.capacity ?? 1;
      return {
        ok: true,
        msg: `${animal.animal}入住围栏（${count}/${capacity}）`,
        uid: target.building.uid, slot: target.slot.index, animalUid: added.animal.uid,
      };
    }

    if (!this.canPlaceAt(wx, wy, null, item.effect === 'tiles')) {
      return { ok: false, msg: '这里不能放置，请换个位置' };
    }

    // v0.23：一次购买只新增 1 块真实可播种空地（历史版本一次 2 块）。
    // 落点所见即所得，不再产生浮空装饰建筑实例。
    if (item.effect === 'tiles') {
      this.player.gold -= item.cost;
      const cap = getGameConfig().demo.maxTiles || 24;
      const p = isoParams(getGameConfig().iso);
      const added = Math.min(item.unlockTiles ?? 1, cap - this.tiles.length);
      // 当前配置只追加 1 块；多块配置时，其余沿等距 4 邻位找合法空格，候选顺序固定。
      const spots = [{ x: wx, y: wy }];
      const neighbors = [
        [1, 0], [0, 1], [0, -1], [-1, 0],
      ];
      for (let i = 1; i < added; i++) {
        const prev = spots[i - 1];
        let found = null;
        for (const [dc, dr] of neighbors) {
          const x = prev.x + (dc - dr) * p.halfW;
          const y = prev.y + (dc + dr) * p.halfH;
          // 排除与已选落点（含主块）重叠：等距 L1 < 1.15 视为同格
          const overlapsPicked = spots.some(s =>
            Math.abs(x - s.x) / p.halfW + Math.abs(y - s.y) / p.halfH < 1.15);
          if (!overlapsPicked && this.canPlaceAt(x, y, null, true)) { found = { x, y }; break; }
        }
        spots.push(found || { x: prev.x + p.halfW, y: prev.y + p.halfH });
      }
      // v0.22/v0.23：真正往 tiles 追加新耕地，落到吸附点即可播种
      const tileIndices = this._appendTiles(added);
      tileIndices.forEach((idx, i) => {
        const tile = this.tiles[idx];
        tile.cx = spots[i].x;
        tile.cy = spots[i].y;
        tile.fromPlot = true;
      });
      this._bumpDemo('builtPlot');
      this._notify();
      return {
        ok: true, msg: `${item.name}已放置 · 新增 ${tileIndices.length} 块耕地`,
        uid: null, tileIndices,
      };
    }

    // 其它建筑：扣费 + 生成实例
    this.player.gold -= item.cost;
    const uid = this._nextBuildingUid++;
    const placed = { uid, shopId, cx: wx, cy: wy };
    if (item.effect === 'workshop') {
      this._bumpDemo('builtWorkshop');
    } else if (item.effect === 'feedmill') {
      this._bumpDemo('builtFeedmill'); // v0.53：STEP5 饲料厂落成
    } else if (item.effect === 'shelter') {
      // v0.21：养殖建筑落地只申请栏位，不自带动物；动物需从「动物」分页另购并拖入。
      if (shopId === 'chicken') this._bumpDemo('builtCoop'); // v0.53：STEP5 鸡舍落成
      let slot = this._freeShelterSlot();
      // v0.80：蜜蜂/蚕是长线新增养殖链。初始 3 个栏位留给鸡/牛/羊，新建筑按需申请新栏位，
      // 不改变既有 3 槽旧档的栏位语义，也不影响「普通栏位已满」的灰显口径。
      if (!slot && ['apiary', 'silkwormHouse'].includes(shopId)) {
        slot = new AnimalHabitat(this.habitats.length);
        this.habitats.push(slot);
      }
      if (!slot) {
        this.player.gold += item.cost; // 兜底回滚：栏位在校验后异常变化
        return { ok: false, msg: '没有空余动物栏位' };
      }
      placed.slot = slot.index;
      placed.animalId = null;
    }
    this.placedBuildings.push(placed);
    this.discoverGood(shopId);
    this._notify();
    return { ok: true, msg: `${item.name}已放置`, uid };
  }

  /**
   * 长按拖动已放置建筑，重新摆放到新位置（免费，治愈误放）。
   */
  moveBuilding(uid, wx, wy) {
    return this.moveByKey(`p:${uid}`, wx, wy);
  }

  /** 读取已放置建筑（供渲染与输入命中） */
  getPlacedBuildings() { return this.placedBuildings; }

  /* ==================== v0.18：统一可移动实体 ==================== */

  /**
   * 所有可重摆对象共用一个视图：商店建筑 p:uid / 场景默认建筑 s:key / 单块农田 t:index。
   * v0.32 临时：订单板 orderBoard 与住房 house 也进入白名单，可长按抓取重摆。
   */
  getMovables() {
    const cfg = getGameConfig();
    const p = isoParams(cfg.iso);
    const list = [];
    for (const tile of this.tiles) {
      list.push({
        key: `t:${tile.index}`, kind: 'tile', index: tile.index,
        name: `地块 ${tile.index + 1}`,
        cx: tile.cx, cy: tile.cy,
        fromPlot: !!tile.fromPlot,
        w: p.halfW * 2, h: p.halfH * 2 + p.depth,
      });
    }
    const names = { granary: '粮仓', barn: '仓库', workshop: '加工坊', orderBoard: '订单板', house: '住房' };
    for (const key of getPlacementConfig().movableSceneProps || []) {
      const prop = this.getPropPosition(key);
      if (!prop) continue;
      list.push({
        key: `s:${key}`, kind: 'prop', propKey: key,
        name: names[key] || key, cx: prop.cx, cy: prop.cy, w: prop.w, h: prop.h,
      });
    }
    for (const b of this.placedBuildings) {
      list.push({
        key: `p:${b.uid}`, kind: 'placed', uid: b.uid, shopId: b.shopId,
        name: getShopItem(b.shopId)?.name || '建筑',
        cx: b.cx, cy: b.cy, w: 76, h: 92,
      });
    }
    return list;
  }

  /** 统一落点判定：世界边界 / 主屋与湖区 / T 字路 / 与其他对象不重叠 */
  canMoveTo(key, wx, wy) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return false;
    const cfg = getGameConfig();
    const world = cfg.world;
    if (wx < world.minX + 40 || wx > world.minX + world.width - 40) return false;
    if (wy < world.minY + 40 || wy > world.minY + world.height - 40) return false;
    const selfPropKey = this.getMovables().find(m => m.key === key)?.propKey;
    for (const zone of this._noBuildZones()) {
      // v0.32：重摆住房自身时豁免它自己的禁放圈，否则连原位都落不回去。
      if (zone.owner && zone.owner === selfPropKey) continue;
      const dx = (wx - zone.x) / zone.rx, dy = (wy - zone.y) / zone.ry;
      if (dx * dx + dy * dy < 1) return false;
    }
    if (this.isBlockedByObstacle(wx, wy)) return false; // v0.22：未清理障碍同样挡住重摆
    if (Math.abs(wy - (0.5 * wx + 433.5)) < (getPlacementConfig().roadBand || 20)) return false;

    const p = isoParams(cfg.iso);
    const gap = getPlacementConfig().minGap || 64;
    const self = this.getMovables().find(m => m.key === key);
    // v0.19：地块与种植块同属「田格对象」，互相之间统一用菱形 L1 判重。
    // 旧的圆形 minGap=64 小于相邻格中心距 60.8，会让吸附到邻格的种植块被自己判非法。
    const gridLike = (m) => m?.kind === 'tile' || (m?.kind === 'placed' && this._isPlotItem(m.shopId));
    const selfIsGrid = !!self && gridLike(self);
    for (const m of this.getMovables()) {
      if (m.key === key) continue;
      if (selfIsGrid && gridLike(m)) {
        // 初始相邻中心 L1=2，阈值 1.15 只挡同格/压盖，不挡对齐吸附
        if (Math.abs(wx - m.cx) / p.halfW + Math.abs(wy - m.cy) / p.halfH < 1.15) return false;
      } else if (Math.hypot(wx - m.cx, wy - m.cy) < gap) {
        return false;
      }
    }
    return true;
  }

  /**
   * v0.19：种植块靠近耕地时自动吸附到等距田格空位。
   * v0.38：只有「靠近其他地块」才吸附；远离时按手指落点自由放置。
   * 只做「算落点 + 合法性校验」，不改状态；放置预览与最终提交共用本方法，所见即所得。
   * 逻辑网格：(col,row) → (x,y) = origin + (col-row)*halfW, (col+row)*halfH；
   * 候选格以每个「其他地块」为锚点、只在邻近 maxSteps 格内生成——不再以手指
   * 落点对应的整数格为原点无限延伸，否则远处空地也会被吸到延伸网格上。
   * @param {number} wx 手指所在世界X
   * @param {number} wy 手指所在世界Y
   * @param {Object} opts { key?:string 重摆对象key, uid?:number 放置时排除自身, isPlot?:boolean }
   * @returns {{x:number,y:number,snapped:boolean,anchor:number|null,distance:number}}
   */
  snapPlotPosition(wx, wy, opts = {}) {
    const raw = { x: wx, y: wy, snapped: false, anchor: null, distance: Infinity };
    if (opts.isPlot === false || !Number.isFinite(wx) || !Number.isFinite(wy)) return raw;
    const cfg = getGameConfig();
    const p = isoParams(cfg.iso);
    const snapCfg = getPlacementConfig();
    const radius = snapCfg.tileSnapRadius || 72;
    const maxSteps = snapCfg.tileSnapMaxSteps || 3;
    const key = opts.key || null;
    const uid = opts.uid ?? null;

    // v0.38：重摆地块时排除自身（t:index）。自身不算「其他地块」，也不算压盖，
    // 否则手指起手就压着自己，永远走不到吸附判定。
    const selfIndex = /^t:(\d+)$/.test(key || '') ? Number(key.split(':')[1]) : -1;

    // 手指正压在「其他田块」上 = 明确要压盖（非法），不救成邻格；只救「差一点没对齐」
    for (const t of this.tiles) {
      if (t.index === selfIndex) continue;
      if (Math.abs(wx - t.cx) / p.halfW + Math.abs(wy - t.cy) / p.halfH < 1) return raw;
    }

    // 锚点：其他真实耕地 + 其他已放置的种植块（重摆时排除自己）
    const anchors = [
      ...this.tiles.filter(t => t.index !== selfIndex)
        .map(t => ({ cx: t.cx, cy: t.cy, id: t.index })),
      ...this.placedBuildings
        .filter(b => b.uid !== uid && `p:${b.uid}` !== key && this._isPlotItem(b.shopId))
        .map(b => ({ cx: b.cx, cy: b.cy, id: b.uid })),
    ];
    if (anchors.length === 0) return raw;

    let best = null;
    for (const a of anchors) {
      // 候选格相对「锚点地块」偏移，最多 maxSteps 格，超出即视为空地自由放置
      for (let dc = -maxSteps; dc <= maxSteps; dc++) {
        for (let dr = -maxSteps; dr <= maxSteps; dr++) {
          if (dc === 0 && dr === 0) continue; // 锚点自身永远占用
          if (Math.abs(dc) + Math.abs(dr) > maxSteps) continue;
          const x = a.cx + (dc - dr) * p.halfW;
          const y = a.cy + (dc + dr) * p.halfH;
          const dist = Math.hypot(wx - x, wy - y);
          if (dist > radius || (best && dist > best.distance + 0.5)) continue;
          const legal = key ? this.canMoveTo(key, x, y) : this.canPlaceAt(x, y, uid, true);
          if (!legal) continue;
          // 同距离时优先靠前的田格（y 大）、再靠右，保证吸附结果稳定可预期
          const better = !best || dist < best.distance - 0.5
            || (Math.abs(dist - best.distance) <= 0.5
              && (y > best.y || (y === best.y && x > best.x)));
          if (better) best = { x, y, snapped: true, anchor: a.id, distance: dist };
        }
      }
    }
    return best || raw;
  }

  /** 按统一 key 重摆；免费，非法落点不改原位 */
  moveByKey(key, wx, wy) {
    const m = this.getMovables().find(x => x.key === key);
    if (!m) return { ok: false, msg: '对象不存在' };
    if (!this.canMoveTo(key, wx, wy)) return { ok: false, msg: '这里不能摆放，已恢复原位' };
    if (m.kind === 'tile') {
      this.tiles[m.index].cx = wx;
      this.tiles[m.index].cy = wy;
    } else if (m.kind === 'prop') {
      this.propPositions[m.propKey] = { cx: wx, cy: wy };
    } else {
      const b = this.placedBuildings.find(x => x.uid === m.uid);
      if (!b) return { ok: false, msg: '建筑不存在' };
      b.cx = wx;
      b.cy = wy;
    }
    this._notify();
    return { ok: true, msg: `${m.name} 已重新摆放` };
  }

  /** 累计次数：新计数优先，旧档由 flags 推导 1 次，保证两种口径都能推进 */
  _demoCount(key) {
    return Math.max(Number(this.demo.counters?.[key]) || 0, this.demo.flags[key] ? 1 : 0);
  }

  /** 操作成功时同时写布尔旗标与累计次数 */
  _bumpDemo(key) {
    this.demo.flags[key] = true;
    this.demo.counters[key] = (Number(this.demo.counters[key]) || 0) + 1;
  }

  /**
   * 根据 GAME.demo.steps[].goal 推进 Demo；达标即发一次性奖励（读档推进不补发）。
   * 每次状态变更后由 _notify() 调用；while 允许一次性补齐多个已达标步骤。
   */
  _advanceDemo() {
    const d = this.demo;
    if (d.completed) return;
    const steps = getDemoSteps();
    while (!d.completed && d.step <= steps.length) {
      const cfg = steps[d.step - 1];
      if (!cfg) break;
      const goals = cfg.goal || {};
      const reached = Object.entries(goals).every(([key, need]) => this._demoCount(key) >= need);
      if (!reached) break;
      const finishedStep = d.step;
      const reward = cfg.reward || {};
      const gold = Number(reward.gold) || 0, exp = Number(reward.exp) || 0, diamonds = Number(reward.diamonds) || 0;
      const goods = reward.goods && typeof reward.goods === 'object' ? { ...reward.goods } : null;
      if (!this._suppressDemoReward) {
        if (gold) this.player.gold += gold;
        if (exp) this.player.addExp(exp);
        if (diamonds) this.player.diamonds += diamonds;
        const grantedGoods = {};
        if (goods) {
          for (const [goodId, qty] of Object.entries(goods)) {
            const actual = this.player.addGood(goodId, Number(qty) || 0);
            if (actual > 0) grantedGoods[goodId] = actual;
          }
        }
        if (gold || exp || diamonds || Object.keys(grantedGoods).length) {
          this.pendingDemoReward = {
            step: d.step, title: cfg.title || `STEP ${d.step}`, gold, exp, diamonds, goods: grantedGoods,
          };
        }
      }
      // v0.78 P1：只在真实推进（非读档补算）时上报，避免同一进度反复计入
      if (!this._suppressDemoReward) trackEvent('demo_step', { step: finishedStep });
      if (d.step >= steps.length) d.completed = true;
      else d.step += 1;
    }
  }

  /**
   * v0.64：摩若来信弹窗——读到 STEP12 且未读过时自动弹出。
   * 只读标记随档保存，关掉一次就不再打扰；读档补算不重复发奖。
   */
  readMoruoMessage() {
    if (this.demo.flags.moruoMessageRead) return { ok: false, msg: '来信已经读过了' };
    this._bumpDemo('moruoMessageRead');
    this._notify();
    return { ok: true, msg: '已读摩若的来信' };
  }

  /** 主循环用：当前是否还有一封待弹出的摩若来信 */
  hasPendingMoruoMessage() {
    return this.demo.step >= 12 && !this.demo.completed && !this.demo.flags.moruoMessageRead;
  }

  /**
   * 获取当前 Demo 流程视图（供 UI 显示当前目标与奖励）
   */
  getDemoView() {
    const cfg = getDemoStep(this.demo.step) || getDemoSteps()[0];
    const goalLabels = {
      planted: '播种', harvested: '收获', orderDone: '交付订单', builtPlot: '田地',
      expanded: '清障', builtWorkshop: '加工坊', processed: '加工', processedOrderDone: '加工订单',
      builtFeedmill: '饲料厂', builtCoop: '鸡舍', animalHoused: '小鸡入住',
      fedAnimal: '喂养', collectedAnimal: '收取鸡蛋',
      harvestedWheat: '收割麦子', plantedWheat: '种植麦子', plantedCorn: '种植玉米',
      processedCornFeed: '玉米饲料', eggOrderDone: '鸡蛋订单',
      moruoMessageRead: '摩若来信', visitedMoruo: '参观摩若',
      boughtWheat: '小麦', boughtCorn: '玉米',
    };
    const parts = Object.entries(cfg?.goal || {}).map(([key, need]) => {
      const cur = Math.min(this._demoCount(key), need);
      return `${goalLabels[key] || key} ${cur}/${need}`;
    });
    const reward = cfg?.reward || {};
    const bits = [];
    if (reward.gold) bits.push(`${reward.gold}金币`);
    if (reward.exp) bits.push(`${reward.exp}经验`);
    if (reward.diamonds) bits.push(`${reward.diamonds}钻石`);
    for (const [goodId, qty] of Object.entries(reward.goods || {})) {
      bits.push(`${getGood(goodId)?.name || goodId}×${qty}`);
    }
    return {
      step: this.demo.step,
      completed: this.demo.completed,
      text: this.demo.completed ? `${getDemoSteps().length} 步 Demo 流程已完成！` : (cfg?.text || ''),
      title: cfg?.title || '',
      progress: parts.join(' · '),
      rewardText: bits.length ? `完成奖励 ${bits.join('/')}` : '无额外奖励',
      reward,
      unlockedTiles: this.unlockedTiles,
    };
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
    // v0.22：已删除锁地块设定，任何地块都可直接播种
    if (!crop) return { ok: false, msg: '未知作物' };
    // 等级校验下沉到逻辑层（D-04）：UI 灰显之外，绕过 UI 直接调用也被拦截
    const lv = this.player.level;
    if (!isUnlocked('crop', cropId, lv)) return { ok: false, msg: `需达到 ${getUnlockLevel('crop', cropId)} 级才能种${crop.name}` };
    // v0.67：彻底回归「收获物即种粮」——只消耗粮仓中的同名作物，无任何种子道具兜底
    if (this.player.getGood(cropId) < 1) {
      return { ok: false, msg: `粮仓没有${crop.name}，先收获作物当种粮，或去好友摊位买${crop.name}` };
    }
    this.player.removeGood(cropId, 1);
    tile.plant(cropId, crop.growTime, this.now());
    this._bumpDemo('planted');
    // v0.60：Demo 分项播种计数（麦子 / 玉米）
    if (cropId === 'wheat') this._bumpDemo('plantedWheat');
    if (cropId === 'corn') this._bumpDemo('plantedCorn');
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
    const stored = this.player.addGood(crop.id, amount);
    this.player.addExp(crop.exp);
    this.discoverGood(crop.id);
    tile.clear();
    this._bumpDemo('harvested');
    if (crop.id === 'wheat') this._bumpDemo('harvestedWheat');
    this._notify();
    return {
      ok: true,
      msg: `收获${crop.name}×${amount}${crit ? ' 暴击双倍!' : ''}${this._overflowSuffix(crop.id, amount, stored)}`,
      crit,
    };
  }

  /* ==================== 农田处理动作（收割/铲除/浇水/施肥/除虫）==================== */

  /**
   * 单个处理动作的条件判定（UI 灰显与逻辑校验共用的唯一口径）。
   * @param {string} action 动作ID：harvest|remove|water|fertilize|deworm
   * @param {number} tileIndex 地块索引
   * @returns {boolean} 当前是否可执行
   */
  canAct(action, tileIndex) {
    const tile = this.tiles[tileIndex];
    if (!tile || tile.state === TILE_STATE.EMPTY) return false;
    const now = this.now();
    switch (action) {
      case 'harvest':   return tile.state === TILE_STATE.READY;      // 收割：已成熟
      case 'remove':    return tile.state === TILE_STATE.GROWING;    // 铲除：未成熟
      case 'water':     return tile.isDry(now);                       // 浇水：地块干燥
      case 'fertilize': return tile.isLowFertility(now);              // 施肥：肥力不足
      case 'deworm':    return tile.hasPest(now);                     // 除虫：作物长虫
      default:          return false;
    }
  }

  /**
   * 执行处理动作。条件不满足时拒绝，绕过 UI 直接调用也安全。
   * @param {string} action 动作ID
   * @param {number} tileIndex 地块索引
   * @returns {{ok:boolean, msg:string, crit?:boolean}}
   */
  doAct(action, tileIndex) {
    const tile = this.tiles[tileIndex];
    if (!this.canAct(action, tileIndex)) {
      const why = {
        harvest: '作物还没成熟', remove: '作物已成熟，不能铲除',
        water: '地块不干燥', fertilize: '肥力充足', deworm: '作物没有长虫',
      }[action] || '当前不能执行该操作';
      return { ok: false, msg: why };
    }
    const now = this.now();
    switch (action) {
      case 'harvest': {
        // 收割复用原收获逻辑（含暴击）
        return this.harvest(tileIndex);
      }
      case 'remove': {
        const crop = getCrop(tile.cropId);
        const name = crop?.name || '作物';
        tile.clear();
        this._notify();
        return { ok: true, msg: `铲除了${name}` };
      }
      case 'water': {
        tile.water(now);
        this._notify();
        return { ok: true, msg: '浇水完成，地块湿润了' };
      }
      case 'fertilize': {
        tile.fertilize(now);
        this._notify();
        return { ok: true, msg: '施肥完成，肥力恢复' };
      }
      case 'deworm': {
        tile.deworm(now);
        this._notify();
        return { ok: true, msg: '除虫完成，作物健康了' };
      }
      default:
        return { ok: false, msg: '未知操作' };
    }
  }

  /** 入库溢出提示：实际入库少于产出时，标明是哪个仓满了、损失多少件 */
  _overflowSuffix(goodId, expected, stored) {
    if (stored >= expected) return '';
    const storeName = getItemType(goodId)?.store === 'granary' ? '粮仓' : '仓库';
    return `（${storeName}已满，${expected - stored} 件未入库）`;
  }

  /**
   * 工坊：开始加工
   * @param {string} recipeId 配方ID
   * @returns {{ok:boolean, msg:string}}
   */
  startProcess(recipeId) {
    if (!this.demo.flags.builtWorkshop) return { ok: false, msg: '请先建造加工坊' };
    if (this.workshop.idleCount() === 0) {
      return { ok: false, msg: this.workshop.hasDone() ? '请先取出成品' : '生产队列已满' };
    }
    const recipe = getRecipe(recipeId);
    if (!recipe) return { ok: false, msg: '未知配方' };
    const lv = this.player.level;
    if (!isUnlocked('recipe', recipeId, lv)) return { ok: false, msg: `需达到 ${getUnlockLevel('recipe', recipeId)} 级` };
    // 校验原料
    for (const [good, need] of Object.entries(recipe.inputs)) {
      if (this.player.getGood(good) < need) return { ok: false, msg: `${good} 原料不足` };
    }
    // 扣原料
    for (const [good, need] of Object.entries(recipe.inputs)) {
      this.player.removeGood(good, need);
    }
    this.workshop.start(recipe, this.now());
    this.bumpStat('craftCount', 1);
    this.bumpStat(`craft:${recipeId}`, 1);
    this._notify();
    trackEvent('craft_start', { recipe: recipeId });
    return { ok: true, msg: `开始制作${recipe.name}` };
  }

  /**
   * 工坊：取出成品
   * @returns {{ok:boolean, msg:string}}
   */
  collectProcess(index) {
    const result = Number.isInteger(index)
      ? this.workshop.collectAt(index, this.now()) : this.workshop.collect(this.now());
    if (!result) return { ok: false, msg: '还没有成品' };
    const stored = this.player.addGood(result.good, result.amount);
    this.player.addExp(getRecipe(result.good)?.exp || 0);
    this.discoverGood(result.good);
    trackEvent('craft_collect', { recipe: result.good, amount: result.amount });
    this._bumpDemo('processed');
    this._notify();
    return { ok: true, msg: `取出成品 ×${result.amount}${this._overflowSuffix(result.good, result.amount, stored)}` };
  }

  /**
   * v0.48：生产建筑解锁队列（工坊 / 饲料厂各自独立，初始 3、最多 5）
   * @param {'workshop'|'feedmill'} kind
   */
  unlockProductionQueue(kind) {
    const isFeed = kind === 'feedmill';
    const ws = isFeed ? this.feedMill : this.workshop;
    const built = isFeed ? this._hasPlacedEffect('feedmill') : this.demo.flags.builtWorkshop;
    if (!built) return { ok: false, msg: isFeed ? '请先建造饲料厂' : '请先建造加工坊' };
    const cost = ws.nextUnlockCost();
    if (cost === null) return { ok: false, msg: '生产队列已达上限 5' };
    if (this.player.diamonds < cost) return { ok: false, msg: `钻石不足（需 ${cost}）` };
    this.player.diamonds -= cost;
    ws.unlock();
    this._notify();
    return { ok: true, msg: `已解锁第 ${ws.unlocked} 条生产队列（-${cost} 钻石）` };
  }

  /** 生产队列视图：队列数、解锁价与每格进度，供面板统一渲染 */
  getProductionQueueView(kind) {
    const ws = kind === 'feedmill' ? this.feedMill : this.workshop;
    return {
      unlocked: ws.unlocked,
      max: PRODUCTION_QUEUE.MAX,
      nextCost: ws.nextUnlockCost(),
      slots: ws.slots.slice(0, ws.unlocked).map((s, i) => ({
        index: i,
        state: s.state,
        progress: ws.progressAt(i, this.now()),
        outputGood: s.outputGood,
        outputAmount: s.outputAmount,
        recipeId: s.recipeId,
      })),
    };
  }

  // ===== v0.44：饲料厂 → 饲料 → 喂养动物闭环 =====

  /** 饲料厂视图（供场景角标与面板展示；built 由已放置建筑决定） */
  getFeedMillView() {
    const ws = this.feedMill;
    // 屋顶角标口径：任意队列有成品=✓，任意队列加工中=进度条
    const active = ws.slots.slice(0, ws.unlocked).find(s => s.state === SLOT_STATE.DONE)
      || ws.slots.find(s => s.state === SLOT_STATE.PROCESSING) || ws.slots[0];
    return {
      built: this._hasPlacedEffect('feedmill'),
      state: active?.state || SLOT_STATE.IDLE,
      progress: active ? ws.progressAt(ws.slots.indexOf(active), this.now()) : 0,
      // v0.61：三种动物饲料分别统计；feedStock 保留为鸡饲料以兼容旧调用
      feedStock: this.player.getGood('chickenFeed'),
      feedStocks: {
        chickenFeed: this.player.getGood('chickenFeed'),
        cowFeed: this.player.getGood('cowFeed'),
        sheepFeed: this.player.getGood('sheepFeed'),
      },
      outputName: getGood(active?.outputGood || 'chickenFeed')?.name || '饲料',
      outputAmount: active?.outputAmount || 0,
      hasProcessing: ws.hasProcessing(),
      hasDone: ws.hasDone(),
      queue: this.getProductionQueueView('feedmill'),
    };
  }

  /** 饲料配方视图：等级 / 生产队列 / 原料不足统一灰显口径 */
  getFeedRecipeViews() {
    const lv = this.player.level;
    const idle = this.feedMill.idleCount() > 0;
    return Object.values(getFeedRecipes()).map(r => {
      let reason = '';
      if (!isUnlocked('feedRecipe', r.id, lv)) reason = `需 ${getUnlockLevel('feedRecipe', r.id)} 级`;
      else if (!idle && this.feedMill.hasDone()) reason = '请先取出成品';
      else if (!idle) reason = '生产队列已满';
      else {
        for (const [good, need] of Object.entries(r.inputs)) {
          if (this.player.getGood(good) < need) {
            reason = `${getGood(good)?.name || good}不足`;
            break;
          }
        }
      }
      return { ...r, available: !reason, reason };
    });
  }

  /** 饲料厂：开始制作（原料从粮仓/仓库扣除，占用独立生产槽） */
  startFeedProcess(recipeId) {
    if (!this._hasPlacedEffect('feedmill')) return { ok: false, msg: '请先建造饲料厂' };
    const recipe = getFeedRecipe(recipeId);
    if (!recipe) return { ok: false, msg: '未知饲料配方' };
    const view = this.getFeedRecipeViews().find(v => v.id === recipeId);
    if (!view || !view.available) return { ok: false, msg: view?.reason || '当前无法制作' };
    for (const [good, need] of Object.entries(recipe.inputs)) this.player.removeGood(good, need);
    this.feedMill.start(recipe, this.now());
    this._notify();
    return { ok: true, msg: `开始制作${recipe.name}` };
  }

  /** 饲料厂：取出成品（feed 进仓库） */
  collectFeedProcess(index) {
    const slot = Number.isInteger(index) ? this.feedMill.slots[index] : this.feedMill.slots[this.feedMill.firstDoneIndex()];
    if (!slot || slot.state !== SLOT_STATE.DONE) return { ok: false, msg: '饲料还没做好' };
    const isChickenFeed = slot.recipeId === 'chickenFeed'; // v0.61：Demo STEP8 只认鸡饲料
    const exp = getFeedRecipe(slot.recipeId)?.exp || 0;
    const result = Number.isInteger(index)
      ? this.feedMill.collectAt(index, this.now()) : this.feedMill.collect(this.now());
    const stored = this.player.addGood(result.good, result.amount);
    this.player.addExp(exp);
    this.discoverGood(result.good);
    if (isChickenFeed) this._bumpDemo('processedCornFeed');
    this._notify();
    const name = getGood(result.good)?.name || '饲料';
    return {
      ok: true,
      msg: `取出${name}×${result.amount}${this._overflowSuffix(result.good, result.amount, stored)}`,
    };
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
    const lv = this.player.level;
    if (!isUnlocked('animal', animalId, lv)) return { ok: false, msg: `需达到 ${getUnlockLevel('animal', animalId)} 级才能建造${animal.name}` };
    if (this.player.gold < animal.buildCost) return { ok: false, msg: '金币不足，无法建造' };
    this.player.gold -= animal.buildCost;
    h.build(animalId, animal.produceTime, this.now());
    // v0.53：旧建造入口同样计入 STEP5（鸡舍 + 首只动物入住）
    if (animalId === 'chicken') this._bumpDemo('builtCoop');
    this._bumpDemo('animalHoused');
    this._notify();
    return { ok: true, msg: `建造了${animal.name}` };
  }

  /** 按动物 uid 找到所在围栏（拖拽操作命中后使用） */
  findHabitatByAnimalUid(uid) {
    return this.habitats.find(h => h.animals.some(a => a.uid === uid)) || null;
  }

  /**
   * 喂养单只动物：v0.61 起只吃自己那一种专属饲料，不再扣金币。
   * v0.46：move / resting 都可喂；喂完重新起身移动，表示开始产出。
   */
  feedAnimalByUid(uid) {
    const h = this.findHabitatByAnimalUid(uid);
    const a = h?.animals.find(x => x.uid === uid);
    if (!a) return { ok: false, msg: '找不到这只动物' };
    if (!h.canActOn('feed', a)) return { ok: false, msg: '这只动物现在不需要喂养' };
    const animal = getAnimal(a.animalId);
    if (!animal) return { ok: false, msg: '未知动物' };
    const feedGood = getAnimalFeedGood(a.animalId);
    const feedName = getFeedGoodName(feedGood);
    const need = animal.feedAmount ?? 1;
    if (this.player.getGood(feedGood) < need) {
      return { ok: false, msg: `${feedName}不足，请先用饲料厂制作${feedName}`, feedGood, need };
    }
    this.player.removeGood(feedGood, need);
    h.feedAnimal(uid, this.now());
    this._bumpDemo('fedAnimal'); // v0.53：STEP5 喂养闭环
    this._notify();
    return {
      ok: true, msg: `${animal.animal}吃掉${feedName}×${need}，开始产出${animal.productName}`,
      animal, need, feedGood,
    };
  }

  /** 收取单只动物的产物；收完这只动物会趴窝，直到再次喂养 */
  collectAnimalByUid(uid) {
    const h = this.findHabitatByAnimalUid(uid);
    const a = h?.animals.find(x => x.uid === uid);
    if (!a) return { ok: false, msg: '找不到这只动物' };
    if (!h.canActOn('collect', a)) return { ok: false, msg: '这只动物还没有产物' };
    const animal = getAnimal(a.animalId);
    if (!animal) return { ok: false, msg: '未知动物' };
    const stored = this.player.addGood(animal.product, animal.yield);
    this.player.addExp(animal.exp);
    this.discoverGood(animal.product);
    h.collectAnimal(uid, this.now());
    this._bumpDemo('collectedAnimal'); // v0.53：STEP5 收取产物
    this._notify();
    return {
      ok: true,
      msg: `收取${animal.productName}×${animal.yield}${this._overflowSuffix(animal.product, animal.yield, stored)}`,
      animal,
    };
  }

  /**
   * 旧接口兼容：喂养围栏内第一只可喂养动物（底部栏轻点时由输入层逐只调用新接口）
   */
  feedHabitat(slotIndex) {
    const h = this.habitats[slotIndex];
    const a = h?.animals.find(x => h.canActOn('feed', x));
    if (!a) return { ok: false, msg: '没有需要喂养的动物' };
    return this.feedAnimalByUid(a.uid);
  }

  /** 旧接口兼容：收取围栏内第一只蹲下动物 */
  collectHabitat(slotIndex) {
    const h = this.habitats[slotIndex];
    const a = h?.animals.find(x => h.canActOn('collect', x));
    if (!a) return { ok: false, msg: '还没有产物可收取' };
    return this.collectAnimalByUid(a.uid);
  }

  /**
   * 获取动物舍视图列表（含配置与进度，供 UI 展示）
   */
  getHabitatViews() {
    const now = this.now();
    return this.habitats.map(h => {
      const animal = h.animalId ? getAnimal(h.animalId) : null;
      const building = this.placedBuildings.find(b => b.slot === h.index && getShopItem(b.shopId)?.effect === 'shelter');
      return {
        index: h.index,
        state: h.state,
        animal,
        progress: h.progress(now),
        goodName: animal ? (getGood(animal.product)?.name || animal.productName) : '',
        // v0.61：喂养按钮灰显口径（本动物的专属饲料是否够吃一次）
        feedGood: animal ? getAnimalFeedGood(animal.id) : null,
        feedName: animal ? getFeedGoodName(getAnimalFeedGood(animal.id)) : '',
        feedAmount: animal?.feedAmount ?? 1,
        feedReady: animal
          ? this.player.getGood(getAnimalFeedGood(animal.id)) >= (animal.feedAmount ?? 1)
          : false,
        // v0.46：围栏个体视图（渲染与拖拽命中共用同一份数据）
        capacity: animal?.capacity ?? 1,
        animals: h.animals.map(a => ({
          uid: a.uid, animalId: a.animalId, stage: a.stage,
          progress: a.produceTime ? Math.min(1, (now - a.producedAt) / a.produceTime) : 0,
        })),
        stageCounts: h.stageCounts(),
        // v0.21：空栏位区分「未建养殖建筑」与「已建建筑待动物入住」
        buildingUid: building?.uid ?? null,
        buildingName: building ? (getShopItem(building.shopId)?.name || '') : '',
        shelterFor: building ? (getShopItem(building.shopId)?.shelterFor || null) : null,
      };
    });
  }

  /* ==================== v0.80 长线经营：8 渠道 / 繁华度 / 成就 / 图鉴 / 自动化 ==================== */

  /** 图鉴发现：首次获得某道具/建筑时登记，并同步链/组完成统计 */
  discoverGood(id) {
    if (!id) return false;
    const b = this.business || (this.business = this._newBusinessState());
    if (b.discovered[id]) return false;
    b.discovered[id] = true;
    const groups = getCodexGroups();
    for (const g of groups) {
      if (!g.items.includes(id)) continue;
      if (g.items.every(item => b.discovered[item])) this.bumpStat(`codexGroup:${g.id}`, 1);
    }
    for (const chain of getProcessChains()) {
      if (!chain.outputs.includes(id)) continue;
      if (chain.outputs.every(item => b.discovered[item])) this.bumpStat(`codexChain:${chain.id}`, 1);
    }
    this.bumpStat(`codex:${id}`, 1);
    return true;
  }

  /** 某道具/建筑是否已发现（图鉴 UI 用） */
  isDiscovered(id) {
    return !!(this.business?.discovered?.[id]);
  }

  /** 统计当前值：普通累计键直接读，繁华/建筑/图鉴等派生键实时计算 */
  _statValue(stat) {
    const b = this.business || (this.business = this._newBusinessState());
    if (Number.isFinite(Number(b.stats[stat]))) return Number(b.stats[stat]) || 0;
    const p = this.getProsperityView();
    switch (stat) {
      case 'prosperity': return p.total;
      case 'buildingCount': return p.buildings;
      case 'decorationCount': return p.decorations;
      case 'facilityCount': return p.facilities;
      case 'automationTotal': return p.automation;
      case 'tileCount': return this.tiles.length;
      case 'storageLevel': return this.getStorageLevel('granary');
      case 'goldEarned': return Number(b.stats.goldEarned) || 0;
      default:
        if (stat.startsWith('codexGroup:')) return b.discovered && this.getCodexViews()
          .find(g => g.id === stat.slice(11))?.complete ? 1 : 0;
        return Number(b.stats[stat]) || 0;
    }
  }

  /**
   * v0.72 §6.2：繁华度 = 建筑×2 + 装饰×1 + 运转设施×3 + 自动化×5 + 渠道×4。
   * 计数只从「已落地建筑 / 已购自动化 / 等级与建筑双门槛的渠道」派生，不写第二份进度。
   */
  getProsperityView() {
    const w = getProsperityConfig().weights;
    const tierList = getProsperityConfig().tiers;
    const buildings = this.placedBuildings.filter(b => getShopItem(b.shopId)?.effect !== 'animal');
    const decorations = buildings.filter(b => getShopItem(b.shopId)?.category === 'decoration').length;
    const facilities = buildings.filter(b => {
      const item = getShopItem(b.shopId);
      return item?.category === 'production' && item.effect !== 'expand';
    }).length;
    const automation = Object.values(this.business?.automation || {}).filter(v => v > 0).length;
    const channelViews = this.getBusinessViews();
    const channels = channelViews.filter(v => v.unlocked).length;
    const parts = [
      { id: 'building', name: '建筑', count: buildings.length, each: w.building, score: buildings.length * w.building },
      { id: 'decoration', name: '装饰', count: decorations, each: w.decoration, score: decorations * w.decoration },
      { id: 'facility', name: '运转设施', count: facilities, each: w.facility, score: facilities * w.facility },
      { id: 'automation', name: '自动化', count: automation, each: w.automation, score: automation * w.automation },
      { id: 'channel', name: '出售渠道', count: channels, each: w.channel, score: channels * w.channel },
    ];
    const total = parts.reduce((s, p) => s + p.score, 0);
    let tier = tierList[0];
    for (const t of tierList) if (total >= t.min) tier = t;
    return { total, tier: tier.title, color: tier.color, next: tierList[tierList.indexOf(tier) + 1] || null,
      buildings: buildings.length, decorations, facilities, automation, channels, parts };
  }

  /** 出售渠道视图（等级/建筑/限额三态灰显的唯一口径） */
  getBusinessViews() {
    this._ensureBusinessPeriods();
    const lv = this.player.level;
    const b = this.business;
    return getSaleChannels().map(c => {
      const period = c.limitPeriod === 'week' ? b.weekly : b.daily;
      const used = Number(period.counts[c.id]) || 0;
      let reason = '';
      if (lv < c.unlockLevel) reason = `需 ${c.unlockLevel} 级`;
      else if (c.requiresBuilding && !this.placedBuildings.some(b => b.shopId === c.requiresBuilding)) {
        reason = `需建造${getShopItem(c.requiresBuilding)?.name || c.requiresBuilding}`;
      } else if (used >= c.limit) reason = c.limitPeriod === 'week' ? '本周次数已用完' : '今日次数已用完';
      return { ...c, used, remaining: Math.max(0, c.limit - used), unlocked: lv >= c.unlockLevel,
        available: !reason, reason };
    });
  }

  /** 指定出售渠道配置（UI 与逻辑共用） */
  getSaleChannel(id) { return getSaleChannel(id); }

  /** 顶级品集合（拍卖/产业园渠道的品级门槛） */
  _topGoods() {
    return new Set(getProcessChains().map(c => c.top));
  }

  /**
   * 通过渠道出售道具：扣库存 → 按固定参考价×渠道倍率结算 → 记限额与成就统计。
   * 商店价格恒定的铁律不受影响：这里只改变「卖出价」，不改动任何购买价。
   */
  sellToChannel(channelId, goodId, qty) {
    const view = this.getBusinessViews().find(v => v.id === channelId);
    if (!view) return { ok: false, msg: '出售渠道不存在' };
    if (!view.available) return { ok: false, msg: view.reason || '渠道暂不可用' };
    const amount = Math.floor(Number(qty));
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, msg: '数量无效' };
    const meta = getGood(goodId);
    if (!meta) return { ok: false, msg: '道具不存在' };
    if (view.minTier === 'top' && !this._topGoods().has(goodId)) {
      return { ok: false, msg: '该渠道只收顶级加工品' };
    }
    if (this.player.getGood(goodId) < amount) return { ok: false, msg: '库存不足' };
    const gold = Math.max(1, Math.round((meta.sellPrice || 1) * view.mul * amount));
    this.player.removeGood(goodId, amount);
    this.player.gold += gold;
    const period = view.limitPeriod === 'week' ? this.business.weekly : this.business.daily;
    period.counts[channelId] = (Number(period.counts[channelId]) || 0) + 1;
    period.earned = (Number(period.earned) || 0) + gold;
    this.bumpStat(`channel:${channelId}`, 1);
    this.bumpStat('channelCount', 1);
    this.bumpStat('goldEarned', gold);
    this.discoverGood(goodId);
    trackEvent('channel_sell', { channel: channelId, good: goodId, qty: amount, gold });
    this._notify();
    return { ok: true, msg: `${view.name}售出${meta.name}×${amount} · +${gold}金币`, gold };
  }

  /** 成就视图：120 条全量输出，进度由统计键派生，领取态随存档持久化 */
  getAchievementViews(filter = null) {
    return getAchievements()
      .filter(a => !filter || a.category === filter)
      .map(a => {
        const progress = Math.min(a.target, this._statValue(a.stat));
        const claimed = !!(this.business?.achievements?.[a.id]?.claimed);
        return { ...a, progress, claimed, claimable: !claimed && progress >= a.target };
      });
  }

  /** 领取成就奖励（每成就仅一次） */
  claimAchievement(id) {
    const a = getAchievement(id);
    if (!a) return { ok: false, msg: '成就不存在' };
    const view = this.getAchievementViews().find(v => v.id === id);
    if (view.claimed) return { ok: false, msg: '该成就已领取' };
    if (!view.claimable) return { ok: false, msg: `进度 ${view.progress}/${a.target}，尚未达成` };
    this.business.achievements[id] = { claimed: true, at: Math.floor(Date.now() / 1000) };
    this.player.gold += a.reward.gold || 0;
    if (a.reward.exp) this.player.addExp(a.reward.exp);
    this.player.diamonds += a.reward.diamonds || 0;
    trackEvent('achievement_claim', { achievement: id, category: a.category });
    this._notify();
    return { ok: true, msg: `成就「${a.name}」达成 · +${a.reward.gold}金币 +${a.reward.exp}经验${a.reward.diamonds ? ` +${a.reward.diamonds}钻石` : ''}` };
  }

  /** 图鉴视图：4 组 76 条，发现态由 business.discovered 派生 */
  getCodexViews() {
    const b = this.business || (this.business = this._newBusinessState());
    return getCodexGroups().map(g => {
      const items = g.items.map(id => ({
        id, discovered: !!b.discovered[id],
        name: getGood(id)?.name || getShopItem(id)?.name || id,
        icon: getGood(id)?.icon || getShopItem(id)?.icon || '❔',
      }));
      const complete = items.every(i => i.discovered);
      return { ...g, items, found: items.filter(i => i.discovered).length, complete,
        claimed: !!(b.codexClaimed?.[g.id]) };
    });
  }

  /** 领取整组图鉴奖励（每组仅一次） */
  claimCodexGroup(id) {
    const b = this.business || (this.business = this._newBusinessState());
    const g = this.getCodexViews().find(x => x.id === id);
    if (!g) return { ok: false, msg: '图鉴不存在' };
    if (!g.complete) return { ok: false, msg: `还需发现 ${g.items.length - g.found} 件道具` };
    if (b.codexClaimed?.[id]) return { ok: false, msg: '该图鉴奖励已领取' };
    b.codexClaimed[id] = true;
    this.player.gold += g.rewardGold || 0;
    trackEvent('codex_claim', { group: id });
    this._notify();
    return { ok: true, msg: `${g.name}集齐 · +${g.rewardGold}金币` };
  }

  /** 自动化视图 */
  getAutomationViews() {
    const lv = this.player.level;
    const owned = this.business?.automation || {};
    return getAutomationLevels().map(a => ({
      ...a, owned: !!owned[a.id], progress: owned[a.id] ? 1 : 0,
      reason: owned[a.id] ? '已启用' : (lv < a.unlockLevel ? `需 ${a.unlockLevel} 级` : ''),
    }));
  }

  /** 购买自动化（一次买断，计入繁华度与统计） */
  upgradeAutomation(id) {
    const a = getAutomationLevel(id);
    if (!a) return { ok: false, msg: '自动化不存在' };
    const view = this.getAutomationViews().find(v => v.id === id);
    if (view.owned) return { ok: false, msg: '已启用' };
    if (this.player.level < a.unlockLevel) return { ok: false, msg: `需 ${a.unlockLevel} 级` };
    if (this.player.gold < a.gold) return { ok: false, msg: `需要 ${a.gold} 金币` };
    this.player.gold -= a.gold;
    this.business.automation[id] = 1;
    this.bumpStat('automationTotal', 1);
    if (a.exp) this.player.addExp(a.exp);
    trackEvent('automation_upgrade', { automation: id });
    this._notify();
    return { ok: true, msg: `${a.name}已启用 · 繁华度 +5` };
  }

  /** 供 SaveSystem 组装存档 */
  getBusinessSaveData() {
    const b = this.business || (this.business = this._newBusinessState());
    return {
      stats: { ...b.stats },
      discovered: { ...b.discovered },
      achievements: { ...b.achievements },
      automation: { ...b.automation },
      codexClaimed: { ...b.codexClaimed },
      daily: { ...b.daily },
      weekly: { ...b.weekly },
    };
  }

  /**
   * v0.63：Demo 前期订单板锁定为唯一初始鸡蛋订单；v0.69 把解锁点提前到 STEP11。
   * 交付 Demo 鸡蛋订单（eggOrderDone）或已进入 STEP12+ 即恢复正常订单系统，
   * 后续摩若来信 / 参观 / 买作物三步不再锁订单。
   */
  isDemoOrderLocked() {
    if (!this.demo || this.demo.completed) return false;
    if (this._demoCount('eggOrderDone') > 0) return false;
    return (Number(this.demo.step) || 1) <= 11;
  }

  /** 初始鸡蛋订单 ID（`demoInitial` 标记，全局唯一） */
  _demoInitialOrderId() {
    return getOrders().find(o => o.demoInitial)?.id || null;
  }

  /**
   * 整批刷新当前可用订单（v0.10，替代旧的「交付后逐张补位」）
   * 按等级筛选后从轮转游标起取最多 3 个；会取消空池倒计时（池已填满）。
   * 触发时机：新游戏初始化、经验升级、空池倒计时到期。
   */
  _refreshOrders() {
    // v0.69：只在 Demo 鸡蛋订单交付前强制留 o0；交付后不再干预订单池
    if (this.isDemoOrderLocked()) {
      const demoId = this._demoInitialOrderId();
      this.player.activeOrders = demoId ? [demoId] : [];
      this.orderRefreshAt = 0;
      return;
    }
    const lv = this.player.level;
    const available = getOrders().filter(o => isUnlocked('order', o.id, lv));
    // v0.60：Demo 初始鸡蛋订单在交付/放弃前始终留在板上，不参与轮转
    const demoOrder = available.find(o => o.demoInitial);
    const keep = demoOrder && this.player.activeOrders.includes(demoOrder.id) ? [demoOrder.id] : [];
    const pool = available.filter(o => !o.demoInitial);
    if (pool.length === 0) {
      this.player.activeOrders = keep;
      return;
    }
    // Demo 初始订单占用 3 槽之一，避免订单面板出现 4 张卡导致底部文案重叠
    const count = Math.min(3 - keep.length, pool.length);
    const rotated = Array.from({ length: count }, (_, i) =>
      pool[(this._orderCursor + i) % pool.length].id);
    this.player.activeOrders = [...keep, ...rotated];
    this._orderCursor = (this._orderCursor + count) % pool.length; // 下次刷新换一批
    this.orderRefreshAt = 0;
  }

  /**
   * 订单被移出池（完成或放弃）后的统一收尾
   * 只有池被清空时才启动整批刷新倒计时；尚有订单则不做补位。
   */
  _afterOrderRemoved() {
    // v0.69：Demo 鸡蛋订单交付前仍把 o0 放回板上；交付后走常规空池倒计时
    if (this.isDemoOrderLocked()) {
      const demoId = this._demoInitialOrderId();
      if (demoId && !this.player.activeOrders.includes(demoId)) {
        this.player.activeOrders = [demoId];
        this.orderRefreshAt = 0;
        this._notify();
        return;
      }
    }
    if (this.player.activeOrders.length === 0) {
      const delay = Math.max(1, getGameConfig().economy.orderRefreshSeconds || 30);
      this.orderRefreshAt = this.now() + delay;
    }
    this._notify();
  }

  /**
   * 放弃订单：不扣道具、不给奖励、不推进 Demo 步骤（v0.10）
   * @param {string} orderId 订单ID
   */
  abandonOrder(orderId) {
    if (this.isDemoOrderLocked()) return { ok: false, msg: 'Demo 鸡蛋订单交付前不能放弃订单' };
    if (!this.player.activeOrders.includes(orderId)) return { ok: false, msg: '订单未激活' };
    const order = getOrders().find(o => o.id === orderId);
    this.player.activeOrders = this.player.activeOrders.filter(id => id !== orderId);
    this._afterOrderRemoved();
    return { ok: true, msg: `已放弃「${order?.name || orderId}」${this.orderRefreshAt ? ' · 订单板正在备新单' : ''}` };
  }

  /** 空池刷新倒计时视图（供 UI 显示，无副作用） */
  getOrderRefreshView() {
    const total = Math.max(1, getGameConfig().economy.orderRefreshSeconds || 30);
    if (!this.orderRefreshAt) return { refreshing: false, remaining: 0, total };
    return { refreshing: true, remaining: Math.max(0, this.orderRefreshAt - this.now()), total };
  }

  /** 检查空池刷新是否到期；返回本次是否发生了刷新 */
  _checkOrderRefresh() {
    if (this.isDemoOrderLocked()) return false;
    if (!this.orderRefreshAt || this.now() < this.orderRefreshAt) return false;
    this._refreshOrders();
    return true;
  }

  /** 主循环驱动：秒级刷新生长/加工状态与订单，避免每帧重复通知 */
  tick() {
    const sec = this.now();
    if (sec === this._lastTickSec) return false;
    this._lastTickSec = sec;
    // v0.43：此前只有读档/离线才 refresh，运行中的作物进度条走满后 state 仍是 GROWING，
    // 金色菱形可收割标志永远不出现。现在随秒级 tick 刷新地块/工坊/动物舍；
    // _settle 幂等（now <= lastSettleAt 直接返回），不会重复累计生长量。
    this._refreshAll();
    // 返回值语义不变：只表示「订单是否刷新」，Game 据此弹送达提示
    if (!this._checkOrderRefresh()) return false;
    this._notify();
    return true;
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
    const prevLevel = this.player.level;
    if (!this.player.hasGoods(order.require)) return { ok: false, msg: '商品不足，无法交付' };
    for (const [good, need] of Object.entries(order.require)) {
      this.player.removeGood(good, need);
    }
    this.player.gold += order.rewardGold;
    this.player.addExp(order.rewardExp);
    this.bumpStat('orderCount', 1);
    this.bumpStat('goldEarned', order.rewardGold);
    trackEvent('order_complete', { order: orderId, gold: order.rewardGold, exp: order.rewardExp });
    // v0.78 P0-B：高级订单发放工具/材料奖励（v0.75 §4.3 工具经济的主要投放口）。
    // 工具/材料不可生产，这是它们进入经济系统的核心通道；满仓溢出按 addGood 返回值提示。
    const rewardGoods = order.reward?.goods || {};
    const overflow = [];
    for (const [good, qty] of Object.entries(rewardGoods)) {
      const stored = this.player.addGood(good, qty);
      this.discoverGood(good);
      if (stored < qty) overflow.push({ good, lost: qty - stored });
    }
    // 道具消耗与金币收益的唯一 Demo 出口：交付订单（任务/好友交易为长线途径）
    this._bumpDemo('orderDone');
    // v0.60：STEP11 指定初始鸡蛋订单；普通鸡蛋订单（如 o6）不计入
    // v0.69：这一步完成即解除订单锁定，后续社交三步不再锁订单板
    if (order.demoInitial || Object.keys(order.require).includes('egg')) this._bumpDemo('eggOrderDone');
    // STEP4 判定：交付的需求中包含加工品（配方产物）即视为完成加工物资订单
    const processedGoods = new Set([
      ...Object.values(getRecipes()).map(r => r.output),
      ...Object.values(getFeedRecipes()).map(r => r.output),
    ]);
    if (Object.keys(order.require).some(g => processedGoods.has(g))) this._bumpDemo('processedOrderDone');
    // v0.10：交付后不再立即补位。池空才启动倒计时整批刷新；v0.14 升级事件统一由 _notify 处理
    this.player.activeOrders = this.player.activeOrders.filter(id => id !== orderId);
    this._afterOrderRemoved();
    // 奖励文案：金币/经验 + 道具（溢出时明确提示，避免玩家以为没发）
    let msg = `完成订单！+${order.rewardGold}金币 +${order.rewardExp}经验`;
    const rewardNames = Object.entries(rewardGoods).map(([g, n]) => `${g}×${n}`);
    if (rewardNames.length) msg += ` +${rewardNames.join('、')}`;
    if (overflow.length) {
      const lost = overflow.map(o => `${o.good}×${o.lost}`).join('、');
      msg += `（仓库已满，${lost}未入库）`;
    }
    return {
      ok: true,
      msg,
      rewardGoods,
      overflow,
      levelUp: this.player.level > prevLevel,
    };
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

  /** 获取当前等级信息（等级来自角色属性，进度来自累计经验） */
  getLevelInfo() {
    return this.player.getLevelInfo();
  }

  /** 消费一次升级事件（UI 每帧调用；无事件返回 null） */
  consumeLevelUp() {
    const event = this.pendingLevelUp;
    this.pendingLevelUp = null;
    return event;
  }

  /** 系统功能是否开放（统一解锁表口径） */
  isSystemUnlocked(systemId) {
    return isUnlocked('system', systemId, this.player.level);
  }

  /** 升级提示文案：Lv.N 称号 · 解锁 A、B 等 */
  formatLevelUpText(event) {
    if (!event) return '';
    const names = (event.unlocks || []).map(u => u.name);
    const unlocked = names.length === 0
      ? '称号更新'
      : `解锁 ${names.slice(0, 2).join('、')}${names.length > 2 ? ' 等' : ''}`;
    return `升级！Lv.${event.level} ${event.title} · ${unlocked}`;
  }

  /**
   * 解锁总览（供 UI 与测试共用）：系统 / 功能建筑 / 购买道具 / 生产道具四类。
   * 每项带 unlocked 与 reason，灰显口径与玩法校验同源。
   */
  getUnlockOverview() {
    const lv = this.player.level;
    const decorate = (kind, item) => {
      const need = getUnlockLevel(kind, item.id);
      return { ...item, kind, need, unlocked: isUnlocked(kind, item.id, lv), reason: need > lv ? `需 ${need} 级` : '' };
    };
    const systems = Object.values(getUnlocks().systems).map(s => decorate('system', s));
    const shopItems = Object.values(getShopItems());
    return {
      level: lv,
      systems,
      buildings: shopItems.filter(i => i.category !== 'decoration').map(i => decorate('building', i)),
      purchaseItems: shopItems.map(i => decorate('shopItem', i)),
      production: [
        ...Object.values(getCrops()).map(i => decorate('crop', i)),
        ...Object.values(getRecipes()).map(i => decorate('recipe', i)),
        ...Object.values(getFeedRecipes()).map(i => decorate('feedRecipe', i)),
        ...Object.values(getAnimals()).map(i => decorate('animal', i)),
      ],
    };
  }

  /* ==================== v0.54 社交系统：好友访问 / 摊位交易 ==================== */

  /** 好友列表视图（同步读缓存；云端列表由 refreshFriends 异步补齐） */
  getFriendViews() {
    this._checkSocialDaily();
    return (this.social.friends || []).map(f => ({
      ...f,
      visits: Number(this.social.visits?.[f.id]) || 0,
    }));
  }

  /** 拉取云端好友；未配置或失败时只保留系统好友摩若，不影响本地演示 */
  async refreshFriends() {
    const cloud = await FriendService.listCloudFriends();
    const moruo = FriendService.getMoruoFriend();
    this.social.friends = [moruo, ...(cloud || [])];
    this.social.friendsSource = cloud ? 'cloud' : 'local';
    this._checkSocialDaily();
    this._notify();
    return this.getFriendViews();
  }

  /** 访问好友农场：摩若走本地快照，云端好友拉云数据库；记一次访问 */
  async visitFriend(friendId) {
    // v0.59：邮报玩家不在好友列表里也能参观（visitNewspaperOwner 会先补 friend）
    const postEntry = this.social.newspaper?.owners?.[friendId];
    const friend = (this.social.friends || []).find(f => f.id === friendId) || postEntry?.friend;
    if (!friend) return { ok: false, msg: '找不到这位好友' };
    this._checkSocialDaily();
    // 本地邮报自带农场快照；云端邮报仍走 visit 实时拉取
    const farm = friend.isSystem ? FriendService.getMoruoFarm()
      : (postEntry?.farm || await FriendService.fetchFarm(friendId));
    if (!farm) return { ok: false, msg: '好友农场暂时无法访问' };
    const stock = this._stallStock(friendId);
    for (const g of (farm.stall || [])) {
      if (stock[g.goodId] == null) stock[g.goodId] = Number(g.stock) || 0;
    }
    this.bumpStat('visitCount', 1);
    this.social.visiting = {
      friendId,
      name: friend.name, avatar: friend.avatar, level: friend.level, title: friend.title,
      isSystem: !!friend.isSystem,
      gold: Number(farm.gold) || 0,
      crops: Number(farm.crops) || 0,
      animals: Number(farm.animals) || 0,
      workshops: Number(farm.workshops) || 0,
      stall: (farm.stall || []).map(g => ({ ...g })),
    };
    this.social.visits[friendId] = (Number(this.social.visits[friendId]) || 0) + 1;
    trackEvent('friend_visit', { friend: friendId, system: !!friend.isSystem, source: friend.source || '' });
    // v0.64：Demo STEP13——进入摩若农场即达标（提前参观也记数，到步骤时直接结算）
    if (friendId === 'moruo') this._bumpDemo('visitedMoruo');
    FriendService.recordVisit(friendId); // 云日志异步写，不阻塞 UI
    this._notify();
    return { ok: true, msg: `正在参观${friend.name}的农场` };
  }

  /** 当前好友农场的展示视图：库存取实时表（买完立刻刷新） */
  getFriendFarmView() {
    const v = this.social.visiting;
    if (!v) return null;
    const stock = this._stallStock(v.friendId);
    return {
      ...v,
      stall: (v.stall || []).map(g => ({
        ...g,
        name: getGood(g.goodId)?.name || g.goodId,
        icon: getGood(g.goodId)?.icon || '📦',
        stock: Number(stock[g.goodId]) || 0,
      })),
      dailyBought: Number(this.social.dailyBuyCount) || 0,
      dailyLimit: Number(getSocialConfig().dailyBuyLimit) || 5,
    };
  }

  /** 离开好友农场（只清访问快照，好友列表与库存保留） */
  leaveFriendFarm() {
    this.social.visiting = null;
    return { ok: true, msg: '已回到自己的农场' };
  }

  /**
   * 从当前好友摊位购买：金币扣自己、商品入对应仓储，库存与每日限购同步扣减。
   * 云端返回 { ok:false } 时拒绝结算；返回 null（未配置/异常）时走本地自结算。
   */
  async buyFriendGood(goodId, qty = 1) {
    const v = this.social.visiting;
    if (!v) return { ok: false, msg: '请先访问好友农场' };
    const good = v.stall?.find(g => g.goodId === goodId);
    if (!good) return { ok: false, msg: '好友摊位没有这件商品' };
    const count = Math.max(1, Math.floor(Number(qty) || 1));
    this._checkSocialDaily();
    const stock = this._stallStock(v.friendId);
    if ((Number(stock[goodId]) || 0) < count) return { ok: false, msg: '好友摊位库存不足' };
    const limit = Number(getSocialConfig().dailyBuyLimit) || 5;
    if (this.social.dailyBuyCount + count > limit) return { ok: false, msg: `今日购买已达上限 ${limit} 次` };
    const price = Number(good.price) || 0;
    const cost = price * count;
    if (this.player.gold < cost) return { ok: false, msg: '金币不足' };
    if (this.player.getRoom(this.player.getStoreOf(goodId)) < count) return { ok: false, msg: '仓储空间不足' };
    const res = await FriendService.submitPurchase(v.friendId, goodId, count);
    if (res && res.ok === false) return { ok: false, msg: res.msg || '购买失败' };
    this.player.gold -= cost;
    const added = this.player.addGood(goodId, count);
    this.discoverGood(goodId);
    this.bumpStat('friendPurchase', 1);
    if (added < count) {
      this.player.gold += price * (count - added); // 兜底：按未入库部分退金币
      return { ok: false, msg: '仓储空间不足，购买已取消' };
    }
    stock[goodId] -= count;
    trackEvent('friend_purchase', { friend: v.friendId, good: goodId, qty: count });
    this.social.dailyBuyCount += count;
    const key = `${v.friendId}:${goodId}`;
    this.social.bought[key] = (Number(this.social.bought[key]) || 0) + count;
    // v0.67：Demo STEP14——在摩若摊位买到小麦和玉米这两种作物，别的地方买不算
    if (v.friendId === 'moruo' && goodId === 'wheat') this._bumpDemo('boughtWheat');
    if (v.friendId === 'moruo' && goodId === 'corn') this._bumpDemo('boughtCorn');
    this._notify();
    return {
      ok: true,
      msg: `从${v.name}的摊位买入${getGood(goodId)?.name || goodId}×${count} · -${cost}金币`,
      cost, count,
    };
  }

  /* ==================== v0.56 玩家摊位：8 槽上架 / 钻石解锁 / 定价 ==================== */

  /** 自己摊位视图：8 槽（锁定 / 空槽 / 在售），单价由总价÷数量派生 */
  getStallView() {
    this._checkSocialDaily();
    return (this.social.stallSlots || []).map(s => {
      const meta = s.goodId ? getGood(s.goodId) : null;
      const rule = s.goodId ? getStallItemConfig(s.goodId) : null;
      const qty = Number(s.qty) || 0;
      return {
        index: s.index,
        unlocked: !!s.unlocked,
        goodId: s.goodId || null,
        name: meta?.name || '',
        icon: meta?.icon || '📦',
        qty,
        price: Number(s.price) || 0,
        unitPrice: qty > 0 ? Math.round((Number(s.price) || 0) / qty) : 0,
        // v0.58：总价低至 1 金时整金折算可能是 0，面板展示保留两位小数更准确
        unitPriceText: qty > 0 && (Number(s.price) || 0) / qty < 1
          ? ((Number(s.price) || 0) / qty).toFixed(2)
          : String(qty > 0 ? Math.round((Number(s.price) || 0) / qty) : 0),
        maxPrice: rule ? rule.maxPrice * qty : 0,
        maxStack: rule?.maxStack || 0,
        sold: Number(s.sold) || 0,
      };
    });
  }

  /** 可用于上架的道具：粮仓 + 仓库中有存货的全部条目，附带各自的定价/堆叠规则 */
  listStallGoodsForSale() {
    const out = [];
    for (const store of ['granary', 'warehouse']) {
      for (const [goodId, count] of this.player.getItems(store)) {
        const meta = getGood(goodId);
        if (!meta || count < 1) continue;
        const rule = getStallItemConfig(goodId);
        out.push({
          goodId, name: meta.name, icon: meta.icon, color: meta.color,
          store, count,
          defaultPrice: rule.defaultPrice, maxPrice: rule.maxPrice, maxStack: rule.maxStack,
          // 实际可上架数量同时受持有量与堆叠上限约束
          available: Math.min(count, rule.maxStack),
        });
      }
    }
    return out;
  }

  /** 钻石解锁指定摊位槽（仅付费槽可解锁） */
  unlockStallSlot(index) {
    this._ensureStallSlots();
    const slot = this.social.stallSlots[index];
    if (!slot) return { ok: false, msg: '没有这个摊位槽' };
    if (slot.unlocked) return { ok: false, msg: '该摊位槽已解锁' };
    const cfg = getStallSlotConfig();
    const order = index - (Number(cfg.free) || 0);
    const cost = Number((cfg.unlockDiamonds || [])[order]);
    if (!Number.isFinite(cost) || cost <= 0) return { ok: false, msg: '该摊位槽暂不可解锁' };
    if (this.player.diamonds < cost) return { ok: false, msg: `钻石不足，需要 ${cost} 钻` };
    this.player.diamonds -= cost;
    slot.unlocked = true;
    this._notify();
    return { ok: true, msg: `花费 ${cost} 钻解锁第 ${index + 1} 个摊位槽`, cost };
  }

  /**
   * 上架：从粮仓/仓库扣货并锁定到槽位。
   * 校验顺序保证「上限」与「库存」先于任何状态变更，失败不扣货。
   * @param {number} index 槽位下标（0 起）
   * @param {string} goodId 道具 ID
   * @param {number} qty 数量（≤ 该道具堆叠上限且 ≤ 持有量）
   * @param {number} price 总价（所有道具统一最低 1 金币，≤ 单价上限 × 数量）
   */
  listStallGood(index, goodId, qty, price) {
    this._ensureStallSlots();
    const slot = this.social.stallSlots[index];
    if (!slot) return { ok: false, msg: '没有这个摊位槽' };
    if (!slot.unlocked) return { ok: false, msg: '该摊位槽尚未解锁' };
    if (slot.goodId) return { ok: false, msg: '该摊位槽已有商品，请先取下' };
    if (!goodId || !getGood(goodId)) return { ok: false, msg: '这件道具不能上架' };
    const rule = getStallItemConfig(goodId);
    const count = Math.floor(Number(qty));
    const totalPrice = Math.floor(Number(price));
    if (!Number.isFinite(count) || count < 1) return { ok: false, msg: '数量至少为 1' };
    if (count > rule.maxStack) return { ok: false, msg: `数量不得超过堆叠上限 ${rule.maxStack}` };
    if (this.player.getGood(goodId) < count) return { ok: false, msg: '粮仓/仓库中该道具数量不足' };
    const priceCap = rule.maxPrice * count;
    if (!Number.isFinite(totalPrice) || totalPrice < 1) return { ok: false, msg: '总价至少为 1 金币' };
    if (totalPrice > priceCap) {
      return { ok: false, msg: `总价不得超过 ${priceCap} 金币（单价上限 ${rule.maxPrice} × ${count}）` };
    }
    if (!this.player.removeGood(goodId, count)) return { ok: false, msg: '扣除库存失败' };
    slot.goodId = goodId;
    slot.qty = count;
    slot.price = totalPrice;
    this._notify();
    return { ok: true, msg: `上架 ${getGood(goodId).name}×${count} · 总价 ${totalPrice} 金币` };
  }

  /** 取下：整槽返还仓储；仓容不足时拒绝，避免道具凭空消失 */
  takeStallGood(index) {
    this._ensureStallSlots();
    const slot = this.social.stallSlots[index];
    if (!slot) return { ok: false, msg: '没有这个摊位槽' };
    if (!slot.goodId || slot.qty <= 0) return { ok: false, msg: '该摊位槽是空的' };
    const count = slot.qty;
    if (this.player.getRoom(this.player.getStoreOf(slot.goodId)) < count) {
      return { ok: false, msg: '仓储空间不足，无法取回' };
    }
    const added = this.player.addGood(slot.goodId, count);
    if (added < count) return { ok: false, msg: '仓储空间不足，取回已取消' };
    const name = getGood(slot.goodId)?.name || slot.goodId;
    slot.goodId = null;
    slot.qty = 0;
    slot.price = 0;
    this._notify();
    return { ok: true, msg: `取回了 ${name}×${count}` };
  }

  /**
   * 售出回执（云端回调入口）：好友买走自己上架的道具后由服务端结算金币给卖家。
   * 本地演示不会触发；保留方法使云函数接入时无需改玩法层。
   */
  recordStallSale(index, count) {
    this._ensureStallSlots();
    const slot = this.social.stallSlots[index];
    if (!slot?.goodId) return { ok: false, msg: '该摊位槽没有在售商品' };
    const soldCount = Math.min(Math.max(1, Math.floor(Number(count) || 1)), slot.qty);
    const unit = slot.qty > 0 ? slot.price / slot.qty : 0;
    const income = Math.round(unit * soldCount);
    slot.qty -= soldCount;
    slot.sold = (Number(slot.sold) || 0) + soldCount;
    this.bumpStat('stallSale', 1);
    if (slot.qty <= 0) { slot.goodId = null; slot.qty = 0; slot.price = 0; }
    this.player.gold += income;
    this._notify();
    return { ok: true, msg: `售出 ${soldCount} 件 · +${income} 金币`, income };
  }

  /** 邀请好友：云端生成邀请码，本地给演示码（不依赖后端也能提示玩家） */
  async inviteFriend() {
    this.bumpStat('inviteCount', 1);
    const res = await FriendService.sendInvite();
    return { ok: true, msg: res.inviteCode ? `邀请码 ${res.inviteCode} · 分享给好友` : '邀请已发送' };
  }

  /* ==================== v0.59 农场邮报 ==================== */

  /** 邮报视图：附道具展示信息与等级门槛；缓存为空时给出 loading 态供面板绘制 */
  getNewspaperView() {
    const cfg = getNewspaperConfig();
    const cache = this.social.newspaper;
    const listings = (cache?.listings || []).map(l => {
      const g = getGood(l.goodId);
      return {
        ...l,
        name: g?.name || l.goodId,
        icon: g?.icon || '📦',
        unlockLevel: getGoodUnlockLevel(l.goodId),
        unitPrice: Math.max(1, Math.round((Number(l.price) || 0) / Math.max(1, Number(l.qty) || 1))),
      };
    });
    return {
      listings,
      loading: !cache,
      source: cache?.source || 'local',
      fetchedAt: cache?.fetchedAt || 0,
      level: this.player.level,
      count: listings.length,
      target: cfg.count,
      pageSize: cfg.pageSize,
    };
  }

  /** 重新整理邮报：云端优先、本地兜底；只按玩家当前等级筛选道具 */
  async refreshNewspaper() {
    const cfg = getNewspaperConfig();
    const data = await FriendService.getNewspaper(this.player.level, cfg.count);
    this.bumpStat('newspaperCount', 1);
    trackEvent('newspaper_open', { source: data.source || 'local', count: (data.listings || []).length });
    this.social.newspaper = {
      listings: data.listings,
      owners: data.owners || {},
      source: data.source || 'local',
      fetchedAt: Date.now(),
      level: this.player.level,
    };
    this._notify();
    return this.getNewspaperView();
  }

  /**
   * v0.59：邮报里的玩家也纳入参观口径。
   * 本地邮报直接提供农场快照；云端邮报按 ownerId 走 visit 拉取，非好友也能参观。
   */
  async visitNewspaperOwner(ownerId) {
    const entry = this.social.newspaper?.owners?.[ownerId];
    if (!entry?.friend) return { ok: false, msg: '这条邮报信息已过期' };
    // 不写进 social.friends：邮报玩家只是临时参观对象，不污染好友列表存档
    return this.visitFriend(ownerId);
  }

  /** 供 SaveSystem 组装存档：社交状态不含 UI 引用，可直接序列化 */
  getSocialSaveData() {
    return {
      friends: (this.social.friends || []).map(f => ({ ...f })),
      friendsSource: this.social.friendsSource,
      visiting: this.social.visiting ? { ...this.social.visiting } : null,
      stalls: { ...(this.social.stalls || {}) },
      dailyBuyCount: this.social.dailyBuyCount,
      dailyDate: this.social.dailyDate,
      sold: { ...(this.social.sold || {}) },
      bought: { ...(this.social.bought || {}) },
      visits: { ...(this.social.visits || {}) },
      lastRestockAt: this.social.lastRestockAt,
      // v0.56：玩家上架的 8 槽数据（含解锁态、道具、数量、总价与售出计数）
      stallSlots: (this.social.stallSlots || []).map(s => ({ ...s })),
    };
  }

  /** 保存游戏 */
  save() {
    this.player.lastSaveAt = Math.floor(Date.now() / 1000);
    SaveSystem.save(this);
  }

  /**
   * v0.39：切换玩家设置并立即存档（住房 → 玩家信息面板）。
   * @returns {{ok:boolean,msg:string}}
   */
  setSetting(key, value) {
    if (!Object.prototype.hasOwnProperty.call(this.settings, key)) {
      return { ok: false, msg: '未知设置项' };
    }
    const next = !!value;
    if (this.settings[key] === next) return { ok: true, msg: '设置未变化' };
    this.settings[key] = next;
    this.save();
    const names = { panHint: '操作提示' };
    return { ok: true, msg: `${names[key] || key}已${next ? '开启' : '关闭'}` };
  }

  /** 获取需持久化的十一步 Demo 进度（供 SaveSystem 组装存档） */
  getDemoSaveData() {
    return {
      step: this.demo.step,
      completed: this.demo.completed,
      flags: { ...this.demo.flags },
      counters: { ...this.demo.counters }, // v0.52：累计次数随档保存，步骤目标可量化
      unlockedTiles: this.unlockedTiles,
      clearedObstacles: this.clearedObstacles, // v0.22：已清理障碍随存档持久化
      clearedLongTermObstacles: this.clearedLongTermObstacles, // v0.78 P0-B：长线清障进度
      storageLevels: { ...this.storageLevels }, // v0.78 P0-C：仓储升级等级
      placedBuildings: this.placedBuildings,
      propPositions: this.propPositions,   // v0.18：场景默认建筑的重摆位置
      orderRefreshAt: this.orderRefreshAt, // v0.10：空池刷新倒计时（离线继续走）
    };
  }

  /** v0.52：取出并清空最近一次步骤奖励（UI 每帧消费一次，不重复提示） */
  consumeDemoReward() {
    const reward = this.pendingDemoReward;
    this.pendingDemoReward = null;
    return reward;
  }

  /** v0.52：步骤奖励的 toast 文案 */
  formatDemoRewardText(reward) {
    const bits = [];
    if (reward.gold) bits.push(`${reward.gold}金币`);
    if (reward.exp) bits.push(`${reward.exp}经验`);
    if (reward.diamonds) bits.push(`${reward.diamonds}钻石`);
    for (const [goodId, qty] of Object.entries(reward.goods || {})) {
      bits.push(`${getGood(goodId)?.name || goodId}×${qty}`);
    }
    return `STEP ${reward.step}「${reward.title}」完成 · +${bits.join(' / ')}`;
  }

  /** 注册状态变更监听器 */
  onChange(fn) { this._listeners.push(fn); }

  /** 通知状态变更 */
  _notify() {
    this._refreshAll();
    // v0.52：先推进并发步骤奖励（奖励可能给经验），再做升级判定以刷新订单池
    this._advanceDemo();
    // 收获/加工/步骤奖励都会给经验；升级后必须刷新订单池，
    // 否则 STEP4 的加工品订单（2 级解锁）在五步 Demo 中永远看不到。
    const lv = this.player.level;
    if (lv > (this._lastLevel || 1)) {
      this._refreshOrders();
      this.pendingLevelUp = {
        level: lv,
        title: this.player.levelTitle,
        unlocks: getUnlocksAtLevel(lv),
      };
    }
    this._lastLevel = lv;
    this._listeners.forEach(fn => fn(this));
  }
}

export default GameState;
