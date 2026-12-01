/**
 * 配置访问层
 *
 * 职责：集中暴露各配置表的读取接口，业务逻辑通过本模块访问配置，
 * 避免直接依赖配置对象，便于未来切换到远程热更新配置。
 * 当前配置源为 configs.js（ES 模块，微信与浏览器均原生支持）。
 */

import {
  GAME, CROPS, RECIPES, FEED_RECIPES, GOODS, STALL_ITEMS, ITEM_TYPES, ORDERS, LEVELS, ANIMALS,
  BUILDING_CATEGORIES, SHOP_ITEMS, UNLOCKS,
} from './configs.js';
import {
  OBSTACLE_KINDS, CLEAR_TOOLS, LONG_TERM_OBSTACLES, getObstacleStats, getStorageUpgrades,
} from './expansion.js';
import {
  SALE_CHANNELS, PROSPERITY_CONFIG, ACHIEVEMENTS, ACHIEVEMENT_CATEGORIES,
  CODEX_GROUPS, PROCESS_CHAINS,
} from './longterm.js';
import {
  FEATURE_BUILDINGS, getFeatureBuilding, getChannelBuilding,
} from './featureBuildings.js';

/** v0.82：长线经营内容访问器（渠道/繁华/成就/图鉴/功能建筑） */
export function getFeatureBuildings() { return FEATURE_BUILDINGS; }
export { getFeatureBuilding, getChannelBuilding };
export function getSaleChannels() { return SALE_CHANNELS; }
export function getSaleChannel(id) { return SALE_CHANNELS.find(c => c.id === id) || null; }
export function getProsperityConfig() { return PROSPERITY_CONFIG; }
export function getAchievements() { return ACHIEVEMENTS; }
export function getAchievement(id) { return ACHIEVEMENTS.find(a => a.id === id) || null; }
export function getAchievementCategories() { return ACHIEVEMENT_CATEGORIES; }
export function getCodexGroups() { return CODEX_GROUPS; }
export function getProcessChains() { return PROCESS_CHAINS; }

/** v0.78 P0-B：长线清障配置（110 障碍 / 5 工具） */
export function getExpansionConfig() {
  return { obstacleKinds: OBSTACLE_KINDS, clearTools: CLEAR_TOOLS, obstacles: LONG_TERM_OBSTACLES };
}
export function getObstacleKind(kind) { return OBSTACLE_KINDS[kind] || null; }
export function getLongTermObstacles() { return LONG_TERM_OBSTACLES; }
export function getObstacleKindStats() { return getObstacleStats(); }
// v0.78 P0-C：getStorageUpgrades 直接从 expansion.js 重导出，供 ConfigLoader 消费者统一访问
export { getStorageUpgrades };

/** 全局游戏配置 */
export function getGameConfig() { return GAME; }

/** 五步 Demo 流程配置（步骤目标/奖励、建筑造价、扩建费用；初始地块数在 GAME.farm） */
export function getDemoConfig() { return GAME.demo; }

/** v0.52 / v0.53：全部 Demo 步骤配置（目标计数 + 一次性奖励，数值唯一来源） */
export function getDemoSteps() { return GAME.demo.steps || []; }

/** v0.52 / v0.53：指定 Demo 步骤配置（step 从 1 起） */
export function getDemoStep(step) { return (GAME.demo.steps || []).find(s => s.id === step) || null; }

/** v0.48：生产建筑队列配置（初始 3 / 最多 5 / 钻石解锁价） */
export function getProductionConfig() { return GAME.production; }

/** v0.78 P1：后台统计配置（开关 / 批次 / 云函数名） */
export function getAnalyticsConfig() {
  return { enabled: true, useCloud: true, functionName: 'hfAnalytics', batchSize: 20,
    flushIntervalMs: 15000, maxQueue: 200, ...(GAME.analytics || {}) };
}

/** v0.54：社交系统配置（云端接入 / 每日限购 / 摊位商品 / 系统好友摩若） */
export function getSocialConfig() { return GAME.social || {}; }

/** v0.54：固定系统好友摩若的配置副本（避免外部改动污染配置源） */
export function getMoruoConfig() { return { ...(GAME.social?.moruo || {}) }; }

/** v0.54：摩若农场摊位默认商品配置 */
export function getStallGoods() { return (GAME.social?.stall?.goods || []).map(g => ({ ...g })); }

/** v0.56：玩家摊位槽位配置（总数 / 默认解锁数 / 付费槽钻石价） */
export function getStallSlotConfig() {
  const c = GAME.social?.stall?.slots || {};
  return { total: 8, free: 6, unlockDiamonds: [], ...c };
}

/** v0.59：农场邮报配置（整理条数 / 每页条数） */
export function getNewspaperConfig() {
  const c = GAME.social?.newspaper || {};
  return { count: 40, pageSize: 8, action: 'newspaper', ...c };
}

/**
 * v0.59：道具在玩家当前等级是否「可以拥有」的统一判定。
 * 沿用源配置的 unlockLevel，不新增第二套数值：
 * 作物 → CROPS，加工品 → RECIPES，动物专属饲料 → FEED_RECIPES，动物产物 → ANIMALS；
 * 木板/地契等无生产链道具按 1 级开放。
 */
export function getGoodUnlockLevel(goodId) {
  if (CROPS[goodId]) return Number(CROPS[goodId].unlockLevel) || 1;
  if (RECIPES[goodId]) return Number(RECIPES[goodId].unlockLevel) || 1;
  const feedRecipe = Object.values(FEED_RECIPES).find(r => r.output === goodId);
  if (feedRecipe) return Number(feedRecipe.unlockLevel) || 1;
  const animal = Object.values(ANIMALS).find(a => a.product === goodId);
  if (animal) return Number(animal.unlockLevel) || 1;
  return Number(GOODS[goodId]?.unlockLevel) || 1;
}

/** v0.64：摩若私信弹窗文案（v0.67 文案改为买小麦/玉米） */
export function getMoruoMessageConfig() { return getSocialConfig().moruo?.message || {}; }

/** v0.56：道具在摊位上的定价与堆叠规则；未登记道具按 sellPrice 推导 */
export function getStallItemConfig(goodId) {
  const rule = STALL_ITEMS[goodId];
  if (rule) return { ...rule };
  const sell = Number(GOODS[goodId]?.sellPrice) || 1;
  return { defaultPrice: sell, maxPrice: sell * 2, maxStack: 10 };
}

/** 指定 Demo 建筑配置 */
export function getBuildConfig(buildId) { return GAME.demo.buildings[buildId] || null; }

/** 全部作物配置 */
export function getCrops() { return CROPS; }

/** 指定作物配置 */
export function getCrop(cropId) { return CROPS[cropId] || null; }

/** 全部工坊配方 */
export function getRecipes() { return RECIPES; }

/** 指定配方 */
export function getRecipe(recipeId) { return RECIPES[recipeId] || null; }

/** v0.44：全部饲料厂配方（独立于工坊，避免抢同一个生产槽） */
export function getFeedRecipes() { return FEED_RECIPES; }

/** v0.44：指定饲料配方 */
export function getFeedRecipe(recipeId) { return FEED_RECIPES[recipeId] || null; }

/**
 * v0.61：动物对应的专属饲料道具ID（鸡/牛/羊各吃各的）。
 * 未登记 feedGood 的旧配置回退到鸡饲料，避免老存档喂养彻底失效。
 */
export function getAnimalFeedGood(animalId) {
  return getAnimal(animalId)?.feedGood || 'chickenFeed';
}

/** v0.61：专属饲料的展示名 */
export function getFeedGoodName(goodId) {
  return GOODS[goodId]?.name || '饲料';
}

/** 商品元信息 */
export function getGoods() { return GOODS; }

/** 指定商品 */
export function getGood(goodId) { return GOODS[goodId] || null; }

/** 全部道具类型定义（农作物/副产品/工具/饲料/材料/加工品） */
export function getItemTypes() { return ITEM_TYPES; }

/** 指定商品的类型定义 */
export function getItemType(goodId) {
  const meta = GOODS[goodId];
  return meta ? (ITEM_TYPES[meta.type] || null) : null;
}

/** 指定商品应存入 'granary' 还是 'warehouse' */
export function getStoreOf(goodId) { return getItemType(goodId)?.store || 'warehouse'; }

/** 全部建筑分类（养殖建筑 / 生产设施 / 装饰建筑） */
export function getBuildingCategories() { return BUILDING_CATEGORIES; }

/** 指定建筑分类 */
export function getBuildingCategory(categoryId) { return BUILDING_CATEGORIES[categoryId] || null; }

/** 全部商店条目（建筑 + 动物） */
export function getShopItems() { return SHOP_ITEMS; }

/** 指定商店条目 */
export function getShopItem(shopId) { return SHOP_ITEMS[shopId] || null; }

/** 放置规则（长按判定、禁放区等） */
export function getPlacementConfig() { return GAME.placement || {}; }

/** 全部动物舍配置 */
export function getAnimals() { return ANIMALS; }

/** 指定动物舍配置 */
export function getAnimal(animalId) { return ANIMALS[animalId] || null; }

/** 全部订单 */
export function getOrders() { return ORDERS; }

/** 等级配置表 */
export function getLevels() { return LEVELS; }

/**
 * 根据累计经验计算当前等级
 * @param {number} totalExp 累计经验
 * @returns {{level:number, title:string, current:number, next:number|null, progress:number}}
 */
export function calcLevel(totalExp) {
  let result = { level: 1, title: LEVELS[0].title, current: LEVELS[0].expNeeded, next: null, progress: 1 };
  for (let i = 0; i < LEVELS.length; i++) {
    const cur = LEVELS[i];
    if (totalExp >= cur.expNeeded) {
      const nextLv = LEVELS[i + 1];
      result = {
        level: cur.level,
        title: cur.title,
        current: cur.expNeeded,
        next: nextLv ? nextLv.expNeeded : null,
        progress: nextLv ? (totalExp - cur.expNeeded) / (nextLv.expNeeded - cur.expNeeded) : 1,
      };
    } else {
      break;
    }
  }
  return result;
}

/** 统一解锁配置表（系统功能 + 分类标签） */
export function getUnlocks() { return UNLOCKS; }

/**
 * 统一取任意解锁对象的所需等级（唯一口径）。
 * kind: system | shopItem | building | crop | recipe | animal | order
 */
export function getUnlockLevel(kind, id) {
  switch (kind) {
    case 'system': return UNLOCKS.systems[id]?.level ?? 1;
    case 'shopItem':
    case 'building': return SHOP_ITEMS[id]?.unlockLevel ?? 1;
    case 'crop': return CROPS[id]?.unlockLevel ?? 1;
    case 'recipe': return RECIPES[id]?.unlockLevel ?? 1;
    case 'feedRecipe': return FEED_RECIPES[id]?.unlockLevel ?? 1;
    case 'animal': return ANIMALS[id]?.unlockLevel ?? 1;
    case 'order': return ORDERS.find(o => o.id === id)?.unlockLevel ?? 1;
    default: return 1;
  }
}

/** 统一解锁判定：等级达标即开放；未知对象按 1 级开放，避免误锁玩法 */
export function isUnlocked(kind, id, level) {
  return Number(level) >= getUnlockLevel(kind, id);
}

/** 统一取解锁对象名称（升级提示用） */
export function getUnlockName(kind, id) {
  switch (kind) {
    case 'system': return UNLOCKS.systems[id]?.name || id;
    case 'shopItem':
    case 'building': return SHOP_ITEMS[id]?.name || id;
    case 'crop': return CROPS[id]?.name || id;
    case 'recipe': return RECIPES[id]?.name || id;
    case 'feedRecipe': return FEED_RECIPES[id]?.name || id;
    case 'animal': return ANIMALS[id]?.name || id;
    case 'order': return ORDERS.find(o => o.id === id)?.name || id;
    default: return id;
  }
}

/** 某等级恰好解锁的全部内容（升级反馈用，同名条目去重） */
export function getUnlocksAtLevel(level) {
  const groups = [
    ['system', Object.values(UNLOCKS.systems), 'level'],
    ['shopItem', Object.values(SHOP_ITEMS), 'unlockLevel'],
    ['crop', Object.values(CROPS), 'unlockLevel'],
    ['recipe', Object.values(RECIPES), 'unlockLevel'],
    ['feedRecipe', Object.values(FEED_RECIPES), 'unlockLevel'],
    ['animal', Object.values(ANIMALS), 'unlockLevel'],
    ['order', ORDERS, 'unlockLevel'],
  ];
  const seen = new Set();
  const result = [];
  for (const [kind, items, key] of groups) {
    for (const item of items) {
      if (item?.[key] !== level || !item?.id) continue;
      const name = item.name || item.id;
      if (seen.has(name)) continue;
      seen.add(name);
      result.push({ kind, id: item.id, name, label: UNLOCKS.labels[kind] || kind });
    }
  }
  return result;
}

export default {
  getGameConfig, getDemoConfig, getDemoSteps, getDemoStep, getBuildConfig, getCrops, getCrop, getRecipes, getRecipe,
  getFeedRecipes, getFeedRecipe, getAnimalFeedGood, getFeedGoodName,
  getAnalyticsConfig, getSocialConfig, getMoruoConfig, getStallGoods,
  getStallSlotConfig, getStallItemConfig, getNewspaperConfig, getGoodUnlockLevel,
  getMoruoMessageConfig,
  getGoods, getGood, getItemTypes, getItemType, getStoreOf,
  getBuildingCategories, getBuildingCategory, getShopItems, getShopItem, getPlacementConfig,
  getOrders, getLevels, calcLevel, getUnlocks, getUnlockLevel, isUnlocked, getUnlockName, getUnlocksAtLevel,
  getAnimals, getAnimal,
  getSaleChannels, getSaleChannel, getProsperityConfig,
  getAchievements, getAchievement, getAchievementCategories, getCodexGroups, getProcessChains,
  getFeatureBuildings, getFeatureBuilding, getChannelBuilding,
};
