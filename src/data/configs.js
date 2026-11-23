/**
 * 全局配置表（集中式）
 *
 * 所有数值配置在此维护，策划修改本文件的对象字面量即可生效，无需改动逻辑代码。
 * 采用 ES 模块导出，微信小游戏与浏览器预览环境均原生支持，无需 fetch/fs。
 *
 * 数值来源：《欢乐农场》GDD v0.2 第 5 章数值设计框架（Demo 基线，待调优）。
 */

/** 游戏全局配置（颜色、农场尺寸、经济初值、动画时长） */
export const GAME = {
  name: '欢乐农场',
  version: '0.1.0-demo',
  colors: {
    grass: '#8FD14F',
    grassDark: '#6BA838',
    soil: '#8B5A2B',
    soilWet: '#6E4420',
    sky: '#87CEEB',
    panel: '#FFF8E7',
    panelBorder: '#D9A441',
    gold: '#FFC93C',
    text: '#4A3B2A',
    textLight: '#6B5B49',     // 加深：原 #8C7A65 仅 3.90:1，现 6.16:1（WCAG AA 正文达标）
    ready: '#5BD06A',
    // 语义色 token（白字按钮底 / 状态文字，均已实测达 WCAG AA 4.5:1）
    rewardText: '#8A6408',    // 奖励金文字 5.08:1
    successText: '#276B35',   // 达标/满足状态文字 5.66:1
    btnSuccess: '#2E7A3B',    // 成功按钮（交付/继续）白字 5.30:1
    btnWarning: '#A85F00',    // 强调按钮（出售）白字 4.88:1
    btnInfo: '#2E6FA8',       // 信息按钮（制作/等级）白字 5.31:1
    btnDisabled: '#7A6A50',   // 禁用态按钮白字 5.24:1
  },
  farm: {
    cols: 3,
    rows: 3,
    tileSize: 88,   // 保留：面板/测试基准尺寸（2.5D 下由 iso 参数接管绘制）
    tileGap: 10,
  },
  /**
   * 2.5D 等距投影参数（GDD 9.1「45° 俯视斜角」）
   * 渲染与点击命中共用（utils/iso.js），修改此处即可整体缩放/平移场景。
   */
  iso: {
    originX: 200,
    originY: 172,
    halfW: 54,
    halfH: 28,
    depth: 13,
  },
  /**
   * 界面布局坐标（设计分辨率 400×720 基准）
   * 渲染系统（RenderSystem）与命中判定（InputSystem）共用此配置，
   * 避免两处硬编码坐标不同步导致的点击错位/区块重叠问题（D-01 根因）。
   * 垂直分配：顶部栏 10~62 / 农场 70~382 / 工坊 390~482 / 订单 490~642 / 底栏 650~710。
   */
  layout: {
    topBar: { y: 10, h: 52 },
    farm: { startY: 82, padTop: 12, padBottom: 16 },
    workshop: { y: 390, h: 92 },
    orderPreview: { y: 490, h: 152 },
    bottomBar: { y: 650, h: 60 },
    toast: { y: 570, w: 240, h: 44 },
  },
  economy: {
    initialGold: 50,
    initialDiamonds: 10,
    offlineCapHours: 8,
  },
  animalHabitatSlots: 3,   // 初始动物舍槽位数（阶段三养殖系统）
  animation: {
    harvestPopDuration: 350,
    growWobblePeriod: 1200,
  },
};

/**
 * 作物配置
 * growTime 单位：秒（Demo 为快速验证手感，远短于 GDD 正式数值）
 * stageColors: [幼苗, 成长, 成熟] 三阶段颜色
 */
export const CROPS = {
  wheat: {
    id: 'wheat', name: '小麦', unlockLevel: 1,
    seedCost: 0, growTime: 12, yield: 2, sellPrice: 3, exp: 1,
    stageColors: ['#A8D06A', '#C9D94F', '#F5C542'],
  },
  carrot: {
    id: 'carrot', name: '胡萝卜', unlockLevel: 1,
    seedCost: 5, growTime: 25, yield: 2, sellPrice: 8, exp: 2,
    stageColors: ['#A8D06A', '#8FC94A', '#F2862B'],
  },
  corn: {
    id: 'corn', name: '玉米', unlockLevel: 3,
    seedCost: 12, growTime: 50, yield: 2, sellPrice: 15, exp: 3,
    stageColors: ['#A8D06A', '#B7D43A', '#FFD84D'],
  },
};

/**
 * 工坊配方配置
 * inputs: 原料 { 商品ID: 数量 }；processTime 单位秒
 */
export const RECIPES = {
  bread: {
    id: 'bread', name: '面包', unlockLevel: 2,
    inputs: { wheat: 3 }, output: 'bread', outputAmount: 1,
    processTime: 15, sellPrice: 20, exp: 4, color: '#D9A05B',
  },
  carrotcake: {
    id: 'carrotcake', name: '胡萝卜蛋糕', unlockLevel: 4,
    inputs: { carrot: 2, wheat: 1 }, output: 'carrotcake', outputAmount: 1,
    processTime: 30, sellPrice: 45, exp: 7, color: '#E8923A',
  },
};

/**
 * 动物舍配置（阶段三养殖系统，GDD 4.3）
 * feedCost: 每次喂养消耗的金币；product: 产物商品ID；produceTime: 生产时长（秒）
 * 动物按 GDD 表缩放为 Demo 时长（便于快速验证闭环）。
 */
export const ANIMALS = {
  chicken: {
    id: 'chicken', name: '鸡舍', animal: '小鸡', unlockLevel: 2,
    buildCost: 60, feedCost: 2, product: 'egg', productName: '鸡蛋',
    produceTime: 18, yield: 2, sellPrice: 6, exp: 3,
    color: '#FFF3D6', accent: '#F4A93B',
  },
  cow: {
    id: 'cow', name: '牛棚', animal: '奶牛', unlockLevel: 4,
    buildCost: 140, feedCost: 5, product: 'milk', productName: '牛奶',
    produceTime: 35, yield: 2, sellPrice: 14, exp: 6,
    color: '#F5F5F0', accent: '#8C7A65',
  },
  sheep: {
    id: 'sheep', name: '羊圈', animal: '绵羊', unlockLevel: 5,
    buildCost: 220, feedCost: 8, product: 'wool', productName: '羊毛',
    produceTime: 50, yield: 2, sellPrice: 22, exp: 9,
    color: '#FFFDF5', accent: '#D9C9A8',
  },
};

/** 商品元信息（名称 + 颜色），用于仓库/订单显示 */
export const GOODS = {
  wheat: { name: '小麦', color: '#F5C542' },
  carrot: { name: '胡萝卜', color: '#F2862B' },
  corn: { name: '玉米', color: '#FFD84D' },
  bread: { name: '面包', color: '#D9A05B' },
  carrotcake: { name: '胡萝卜蛋糕', color: '#E8923A' },
  egg: { name: '鸡蛋', color: '#FFF3D6' },
  milk: { name: '牛奶', color: '#EAF2FA' },
  wool: { name: '羊毛', color: '#F5EFE2' },
};

/**
 * 订单配置
 * require: 需求商品 { 商品ID: 数量 }；奖励金币与经验
 */
export const ORDERS = [
  { id: 'o1', name: '早餐订单', require: { wheat: 4 }, rewardGold: 30, rewardExp: 8, unlockLevel: 1 },
  { id: 'o2', name: '蔬菜篮', require: { carrot: 4 }, rewardGold: 55, rewardExp: 12, unlockLevel: 1 },
  { id: 'o3', name: '面包房补货', require: { bread: 2 }, rewardGold: 70, rewardExp: 15, unlockLevel: 2 },
  { id: 'o4', name: '丰收拼盘', require: { wheat: 3, corn: 2 }, rewardGold: 90, rewardExp: 20, unlockLevel: 3 },
  { id: 'o5', name: '甜点订单', require: { carrotcake: 2 }, rewardGold: 150, rewardExp: 30, unlockLevel: 4 },
];

/** 等级配置（累计经验门槛） */
export const LEVELS = [
  { level: 1, expNeeded: 0, title: '新农夫' },
  { level: 2, expNeeded: 30, title: '见习农场主' },
  { level: 3, expNeeded: 90, title: '熟练农场主' },
  { level: 4, expNeeded: 200, title: '农场达人' },
  { level: 5, expNeeded: 400, title: '田园大师' },
];
