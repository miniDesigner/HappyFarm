/**
 * v0.80 长线内容配置表（v0.72 §5/§6/§9 落地）
 *
 * 与 configs.js / expansion.js 一样是纯数据模块：业务代码只读，不在此写逻辑判断。
 * 内容：8 出售渠道 / 繁华度公式与分级 / 120 成就 / 4 组图鉴 / 3 级自动化。
 */

import { CROPS, RECIPES, SHOP_ITEMS } from './configs.js';

/** v0.72 §5.1 八个出售渠道。limitPeriod: day=每日 / week=每周；mul=相对参考价的倍率。 */
export const SALE_CHANNELS = [
  { id: 'orders', name: '订单板', icon: '📋', unlockLevel: 1, limit: 10, limitPeriod: 'day', mul: 1.0,
    desc: '交付指定物资，即时结算' },
  { id: 'stall', name: '玩家摊位', icon: '🏪', unlockLevel: 1, limit: 5, limitPeriod: 'day', mul: 1.0,
    desc: '好友与访客购买上架商品' },
  { id: 'peddler', name: '商贩上门', icon: '🚚', unlockLevel: 6, limit: 3, limitPeriod: 'day', mul: 1.3,
    requiresBuilding: 'tradeStation', desc: '限时高价收购，过期下架' },
  { id: 'market', name: '集市日', icon: '🎪', unlockLevel: 12, limit: 1, limitPeriod: 'week', mul: 1.2,
    desc: '每周一次全场溢价展销' },
  { id: 'autoShelf', name: '自动货架', icon: '🛒', unlockLevel: 18, limit: 8, limitPeriod: 'day', mul: 1.0,
    requiresBuilding: 'autoShelf', desc: '游客自动购买，被动收入' },
  { id: 'contract', name: '供货合同', icon: '📄', unlockLevel: 26, limit: 1, limitPeriod: 'day', mul: 1.1,
    desc: '每日定量供货，稳定结算' },
  { id: 'auction', name: '拍卖行', icon: '🔨', unlockLevel: 35, limit: 1, limitPeriod: 'week', mul: 1.75,
    requiresBuilding: 'auctionHouse', minTier: 'top', desc: '顶级品竞价，价高者得' },
  { id: 'industrialPark', name: '产业园直通车', icon: '🏭', unlockLevel: 48, limit: 1, limitPeriod: 'day', mul: 1.15,
    minTier: 'top', desc: '顶级加工品大宗清仓' },
];

/** v0.72 §6.2 繁华度公式权重与分级称号 */
export const PROSPERITY_CONFIG = {
  weights: { building: 2, decoration: 1, facility: 3, automation: 5, channel: 4 },
  tiers: [
    { min: 0, title: '破败农场', color: '#9B8A72' },
    { min: 10, title: '整洁农庄', color: '#5BA838' },
    { min: 25, title: '兴旺牧场', color: '#2E7A3B' },
    { min: 45, title: '繁荣庄园', color: '#A85F00' },
    { min: 70, title: '传奇田园', color: '#8A6408' },
  ],
};

/** v0.72 §9.3 自动化等级（计入繁华度 ×5） */
export const AUTOMATION_LEVELS = [
  { id: 'autoWater', name: '自动浇灌', icon: '💧', unlockLevel: 15, gold: 1500, exp: 100,
    desc: '作物免照料，不再出现干旱/缺肥/虫害' },
  { id: 'autoCraft', name: '自动加工', icon: '⚙️', unlockLevel: 25, gold: 3000, exp: 200,
    desc: '加工坊队列完成后自动续产下一项' },
  { id: 'autoSell', name: '自动出售', icon: '🛒', unlockLevel: 40, gold: 6000, exp: 300,
    desc: '自动货架与供货合同每日自动结算' },
];

/** 加工链定义（图鉴按链组织；top 为该链顶级品） */
export const PROCESS_CHAINS = [
  { id: 'grain', name: '谷物链', outputs: ['flour', 'dough', 'bread', 'cake', 'weddingCake'], top: 'weddingCake' },
  { id: 'carrot', name: '胡萝卜链', outputs: ['carrotJuice', 'carrotcake', 'carrotPie'], top: 'carrotPie' },
  { id: 'corn', name: '玉米链', outputs: ['cornFlour', 'cornFlakes', 'mixedFeed'], top: 'mixedFeed' },
  { id: 'tomato', name: '番茄链', outputs: ['tomatoSauce', 'pastaSauce', 'pizza'], top: 'pizza' },
  { id: 'sugarcane', name: '甘蔗链', outputs: ['sugar', 'syrup', 'candy'], top: 'candy' },
  { id: 'cotton', name: '棉花链', outputs: ['cottonThread', 'fabric', 'clothing'], top: 'clothing' },
  { id: 'strawberry', name: '草莓链', outputs: ['strawberryJam', 'strawberryCake', 'strawberryGift'], top: 'strawberryGift' },
  { id: 'coffee', name: '咖啡链', outputs: ['coffeePowder', 'coffeeDrink', 'latte'], top: 'latte' },
  { id: 'grape', name: '葡萄链', outputs: ['grapeJuice', 'wine', 'agedWine'], top: 'agedWine' },
  { id: 'milk', name: '牛奶链', outputs: ['cream', 'cheese', 'butter'], top: 'butter' },
  { id: 'wool', name: '羊毛链', outputs: ['yarn', 'scarf', 'fineFabric'], top: 'fineFabric' },
];

/** v0.72 §9.2 图鉴：作物 10 / 加工品 35 / 顶级品 11 / 建筑 21 */
export const CODEX_GROUPS = [
  { id: 'crop', name: '作物图鉴', icon: '🌾', rewardGold: 1000, items: Object.keys(CROPS) },
  { id: 'product', name: '加工品图鉴', icon: '⚙️', rewardGold: 2000, items: Object.keys(RECIPES) },
  { id: 'top', name: '顶级品图鉴', icon: '🏆', rewardGold: 3000, items: PROCESS_CHAINS.map(c => c.top) },
  { id: 'building', name: '建筑图鉴', icon: '🏡', rewardGold: 1500,
    items: Object.values(SHOP_ITEMS).filter(i => i.effect !== 'animal').map(i => i.id) },
];

/**
 * v0.72 §9.1：120 个成就（加工 40 / 品级 25 / 出售 25 / 繁华 20 / 社交 10）。
 * stat 是 GameState.business.stats 的统计键；由业务节点 bumpStat 累加，达标后可领取。
 * 奖励公式在配置表内声明：金币 = 80 + 序号×20，经验 = 20 + 序号×2.5（取整带尾数），每 10 个给 1 钻石。
 */
const achievementPlans = [];
const add = (category, name, stat, target, desc) => achievementPlans.push({ category, name, stat, target, desc });

// 加工大师 40：35 配方首做 + 5 累计里程碑
for (const r of Object.values(RECIPES)) add('craft', `首做${r.name}`, `craft:${r.id}`, 1, `第一次加工出${r.name}`);
for (const [target, name] of [[10, '小试身手'], [50, '熟练工匠'], [100, '加工百次'], [500, '加工五百'], [1000, '千锤百炼']]) {
  add('craft', name, 'craftCount', target, `累计加工 ${target} 次`);
}
// 品级收集 25：11 条链集齐 + 11 顶级品发现 + 3 全图鉴里程碑
for (const c of PROCESS_CHAINS) add('collect', `集齐${c.name}`, `codexChain:${c.id}`, 1, `发现${c.name}全部加工品`);
for (const c of PROCESS_CHAINS) add('collect', `做出${c.top}`, `codex:${c.top}`, 1, '发现顶级品');
add('collect', '作物图鉴大成', 'codexGroup:crop', 1, '发现全部作物');
add('collect', '加工图鉴大成', 'codexGroup:product', 1, '发现全部加工品');
add('collect', '顶级图鉴大成', 'codexGroup:top', 1, '发现全部顶级品');
// 出售经营 25：8 渠道首用 + 8 渠道十次 + 9 经营里程碑
for (const c of SALE_CHANNELS) add('business', `开通${c.name}`, `channel:${c.id}`, 1, `首次通过${c.name}出售`);
for (const c of SALE_CHANNELS) add('business', `${c.name}熟客`, `channel:${c.id}`, 10, `通过${c.name}出售 10 次`);
for (const [stat, target, name] of [
  ['orderCount', 10, '十单达成'], ['orderCount', 100, '百单达成'], ['orderCount', 500, '五百单达成'],
  ['stallSale', 10, '摊位常客'], ['stallSale', 50, '摊位人气王'],
  ['channelCount', 20, '多渠道经营'], ['channelCount', 100, '出售百次'],
  ['goldEarned', 1000, '千金小成'], ['goldEarned', 20000, '富甲一方'],
]) add('business', name, stat, target, `经营目标：${stat} 达到 ${target}`);
// 繁华建设 20：繁华度/建筑/装饰/自动化/设施/仓储/耕地
for (const [target, name] of [[10, '初具规模'], [25, '兴旺农庄'], [45, '繁荣庄园'], [70, '传奇田园'], [100, '满城繁华']]) {
  add('prosperity', name, 'prosperity', target, `繁华度达到 ${target}`);
}
for (const target of [5, 10, 15, 20]) add('prosperity', `建筑${target}座`, 'buildingCount', target, `拥有 ${target} 座建筑`);
for (const target of [5, 20, 50]) add('prosperity', `装饰${target}件`, 'decorationCount', target, `摆放 ${target} 件装饰`);
for (const target of [1, 2, 3]) add('prosperity', `自动化${target}级`, 'automationTotal', target, `升级 ${target} 项自动化`);
for (const target of [3, 6]) add('prosperity', `设施${target}座`, 'facilityCount', target, `运转中设施 ${target} 座`);
for (const target of [3, 5]) add('prosperity', `仓储Lv${target}`, 'storageLevel', target, '粮仓或仓库升到指定等级');
add('prosperity', '十块耕地', 'tileCount', 10, '拥有 10 块耕地');
// 社交 10
for (const [stat, target, name] of [
  ['visitCount', 1, '初次串门'], ['visitCount', 10, '常来常往'], ['visitCount', 50, '社交达人'],
  ['friendPurchase', 1, '初次交易'], ['friendPurchase', 10, '交易熟手'],
  ['stallSale', 1, '首笔售出'], ['stallSale', 10, '人气摊位'],
  ['newspaperCount', 1, '翻阅邮报'], ['newspaperCount', 10, '情报通'], ['inviteCount', 1, '广邀好友'],
]) add('social', name, stat, target, `社交目标：${stat} 达到 ${target}`);

/** 120 个成就完整表（id=a1..a120） */
export const ACHIEVEMENTS = achievementPlans.map((a, i) => ({
  id: `a${i + 1}`,
  category: a.category,
  name: a.name,
  desc: a.desc,
  stat: a.stat,
  target: a.target,
  reward: { gold: 80 + i * 20, exp: 20 + Math.floor(i * 2.5) + (i % 5), diamonds: i % 10 === 9 ? 1 : 0 },
}));

/** 图鉴分类中文标签（UI 用） */
export const ACHIEVEMENT_CATEGORIES = {
  craft: { name: '加工大师', icon: '⚙️' },
  collect: { name: '品级收集', icon: '🏆' },
  business: { name: '出售经营', icon: '💰' },
  prosperity: { name: '繁华建设', icon: '🏡' },
  social: { name: '社交', icon: '👥' },
};
