/**
 * v0.78 P0-B：长线清障系统配置（v0.75 设计落地）
 *
 * 与 Demo 的 clearableObstacles（3 个，走 expandLand 一次性付费清理）完全隔离：
 * - Demo 3 障碍保持不变，STEP3 通路不动；
 * - 本表 110 个障碍走「点击 → 底部面板 → 滑动清理 → 扣对应工具」的新交互。
 *
 * 5 种障碍 × 5 种工具（专一匹配，工具不可生产，仅高级订单/成就/交易获得）：
 *   小树32-斧头 / 石块28-镐子 / 泥潭22-铲子 / 大树17-锯子 / 大石块11-炸药
 * 坐标由 docs/calc_obstacles_v75.mjs 同口径的确定性算法生成，避开初始视口核心玩法区与湖区。
 */

/** 障碍类型 → 展示信息（名称/图标/所需工具/滑动阈值px） */
export const OBSTACLE_KINDS = {
  tree: { id: 'tree', name: '小树', icon: '🌱', tool: 'axe', toolName: '斧头', swipes: 2, color: '#6FA83A' },
  rock: { id: 'rock', name: '石块', icon: '🪨', tool: 'pickaxe', toolName: '镐子', swipes: 2, color: '#888780' },
  swamp: { id: 'swamp', name: '泥潭', icon: '🕳️', tool: 'shovel', toolName: '铲子', swipes: 3, color: '#6B5B3A' },
  bigTree: { id: 'bigTree', name: '大树', icon: '🌳', tool: 'saw', toolName: '锯子', swipes: 4, color: '#3F7C32' },
  bigRock: { id: 'bigRock', name: '大石块', icon: '🗿', tool: 'dynamite', toolName: '炸药', swipes: 4, color: '#5F5E5A' },
};

/** 5 种清障工具（GOODS 中 type=tool，不可生产） */
export const CLEAR_TOOLS = ['axe', 'pickaxe', 'shovel', 'saw', 'dynamite'];

/** 110 个长线障碍 */
export const LONG_TERM_OBSTACLES = [
  { id: 'lo-tree-1', kind: 'tree', tool: 'axe', cx: 976, cy: 138, r: 36, scale: 1.04 },
  { id: 'lo-tree-2', kind: 'tree', tool: 'axe', cx: 1657, cy: 810, r: 36, scale: 1.05 },
  { id: 'lo-tree-3', kind: 'tree', tool: 'axe', cx: 1334, cy: 1015, r: 36, scale: 0.88 },
  { id: 'lo-tree-4', kind: 'tree', tool: 'axe', cx: 1808, cy: 1097, r: 36, scale: 0.89 },
  { id: 'lo-tree-5', kind: 'tree', tool: 'axe', cx: 1073, cy: 544, r: 36, scale: 0.85 },
  { id: 'lo-tree-6', kind: 'tree', tool: 'axe', cx: 319, cy: 912, r: 36, scale: 0.97 },
  { id: 'lo-tree-7', kind: 'tree', tool: 'axe', cx: 1766, cy: 344, r: 36, scale: 1.07 },
  { id: 'lo-tree-8', kind: 'tree', tool: 'axe', cx: 1455, cy: 891, r: 36, scale: 0.97 },
  { id: 'lo-tree-9', kind: 'tree', tool: 'axe', cx: 1004, cy: 217, r: 36, scale: 0.98 },
  { id: 'lo-tree-10', kind: 'tree', tool: 'axe', cx: 130, cy: 957, r: 36, scale: 1.12 },
  { id: 'lo-tree-11', kind: 'tree', tool: 'axe', cx: 1162, cy: 407, r: 36, scale: 1.02 },
  { id: 'lo-tree-12', kind: 'tree', tool: 'axe', cx: 1086, cy: 800, r: 36, scale: 0.94 },
  { id: 'lo-tree-13', kind: 'tree', tool: 'axe', cx: 1603, cy: 94, r: 36, scale: 1.04 },
  { id: 'lo-tree-14', kind: 'tree', tool: 'axe', cx: 1161, cy: 723, r: 36, scale: 0.97 },
  { id: 'lo-tree-15', kind: 'tree', tool: 'axe', cx: 522, cy: 1033, r: 36, scale: 0.90 },
  { id: 'lo-tree-16', kind: 'tree', tool: 'axe', cx: 607, cy: 1004, r: 36, scale: 1.09 },
  { id: 'lo-tree-17', kind: 'tree', tool: 'axe', cx: 1748, cy: 786, r: 36, scale: 0.95 },
  { id: 'lo-tree-18', kind: 'tree', tool: 'axe', cx: 932, cy: 765, r: 36, scale: 1.10 },
  { id: 'lo-tree-19', kind: 'tree', tool: 'axe', cx: 1197, cy: 799, r: 36, scale: 0.89 },
  { id: 'lo-tree-20', kind: 'tree', tool: 'axe', cx: 1304, cy: 794, r: 36, scale: 1.04 },
  { id: 'lo-tree-21', kind: 'tree', tool: 'axe', cx: 1594, cy: 1102, r: 36, scale: 0.97 },
  { id: 'lo-tree-22', kind: 'tree', tool: 'axe', cx: 564, cy: 143, r: 36, scale: 1.02 },
  { id: 'lo-tree-23', kind: 'tree', tool: 'axe', cx: 475, cy: 102, r: 36, scale: 0.92 },
  { id: 'lo-tree-24', kind: 'tree', tool: 'axe', cx: 855, cy: 984, r: 36, scale: 0.95 },
  { id: 'lo-tree-25', kind: 'tree', tool: 'axe', cx: 1036, cy: 894, r: 36, scale: 1.15 },
  { id: 'lo-tree-26', kind: 'tree', tool: 'axe', cx: 1279, cy: 278, r: 36, scale: 0.98 },
  { id: 'lo-tree-27', kind: 'tree', tool: 'axe', cx: 771, cy: 921, r: 36, scale: 0.91 },
  { id: 'lo-tree-28', kind: 'tree', tool: 'axe', cx: 561, cy: 645, r: 36, scale: 0.90 },
  { id: 'lo-tree-29', kind: 'tree', tool: 'axe', cx: 1763, cy: 589, r: 36, scale: 0.95 },
  { id: 'lo-tree-30', kind: 'tree', tool: 'axe', cx: 1573, cy: 903, r: 36, scale: 0.88 },
  { id: 'lo-tree-31', kind: 'tree', tool: 'axe', cx: 958, cy: 520, r: 36, scale: 1.02 },
  { id: 'lo-tree-32', kind: 'tree', tool: 'axe', cx: 449, cy: 870, r: 36, scale: 1.00 },
  { id: 'lo-rock-1', kind: 'rock', tool: 'pickaxe', cx: 1765, cy: 933, r: 36, scale: 1.16 },
  { id: 'lo-rock-2', kind: 'rock', tool: 'pickaxe', cx: 1438, cy: 109, r: 36, scale: 1.19 },
  { id: 'lo-rock-3', kind: 'rock', tool: 'pickaxe', cx: 234, cy: 859, r: 36, scale: 1.02 },
  { id: 'lo-rock-4', kind: 'rock', tool: 'pickaxe', cx: 886, cy: 1116, r: 36, scale: 0.96 },
  { id: 'lo-rock-5', kind: 'rock', tool: 'pickaxe', cx: 1056, cy: 119, r: 36, scale: 1.00 },
  { id: 'lo-rock-6', kind: 'rock', tool: 'pickaxe', cx: 441, cy: 996, r: 36, scale: 0.92 },
  { id: 'lo-rock-7', kind: 'rock', tool: 'pickaxe', cx: 549, cy: 773, r: 36, scale: 1.18 },
  { id: 'lo-rock-8', kind: 'rock', tool: 'pickaxe', cx: 1625, cy: 500, r: 36, scale: 1.07 },
  { id: 'lo-rock-9', kind: 'rock', tool: 'pickaxe', cx: 1291, cy: 379, r: 36, scale: 0.89 },
  { id: 'lo-rock-10', kind: 'rock', tool: 'pickaxe', cx: 137, cy: 780, r: 36, scale: 1.08 },
  { id: 'lo-rock-11', kind: 'rock', tool: 'pickaxe', cx: 667, cy: 843, r: 36, scale: 0.96 },
  { id: 'lo-rock-12', kind: 'rock', tool: 'pickaxe', cx: 1776, cy: 704, r: 36, scale: 1.01 },
  { id: 'lo-rock-13', kind: 'rock', tool: 'pickaxe', cx: 1118, cy: 269, r: 36, scale: 1.13 },
  { id: 'lo-rock-14', kind: 'rock', tool: 'pickaxe', cx: 763, cy: 1092, r: 36, scale: 0.88 },
  { id: 'lo-rock-15', kind: 'rock', tool: 'pickaxe', cx: 1540, cy: 707, r: 36, scale: 1.13 },
  { id: 'lo-rock-16', kind: 'rock', tool: 'pickaxe', cx: 331, cy: 760, r: 36, scale: 1.08 },
  { id: 'lo-rock-17', kind: 'rock', tool: 'pickaxe', cx: 1338, cy: 905, r: 36, scale: 1.06 },
  { id: 'lo-rock-18', kind: 'rock', tool: 'pickaxe', cx: 1076, cy: 434, r: 36, scale: 0.86 },
  { id: 'lo-rock-19', kind: 'rock', tool: 'pickaxe', cx: 1202, cy: 963, r: 36, scale: 0.89 },
  { id: 'lo-rock-20', kind: 'rock', tool: 'pickaxe', cx: 852, cy: 624, r: 36, scale: 1.04 },
  { id: 'lo-rock-21', kind: 'rock', tool: 'pickaxe', cx: 510, cy: 250, r: 36, scale: 1.10 },
  { id: 'lo-rock-22', kind: 'rock', tool: 'pickaxe', cx: 1543, cy: 378, r: 36, scale: 1.15 },
  { id: 'lo-rock-23', kind: 'rock', tool: 'pickaxe', cx: 1387, cy: 384, r: 36, scale: 1.07 },
  { id: 'lo-rock-24', kind: 'rock', tool: 'pickaxe', cx: 242, cy: 952, r: 36, scale: 1.01 },
  { id: 'lo-rock-25', kind: 'rock', tool: 'pickaxe', cx: 1093, cy: 1068, r: 36, scale: 1.07 },
  { id: 'lo-rock-26', kind: 'rock', tool: 'pickaxe', cx: 1279, cy: 590, r: 36, scale: 1.07 },
  { id: 'lo-rock-27', kind: 'rock', tool: 'pickaxe', cx: 757, cy: 314, r: 36, scale: 0.96 },
  { id: 'lo-rock-28', kind: 'rock', tool: 'pickaxe', cx: 1826, cy: 92, r: 36, scale: 1.18 },
  { id: 'lo-swamp-1', kind: 'swamp', tool: 'shovel', cx: 1502, cy: 561, r: 36, scale: 1.11 },
  { id: 'lo-swamp-2', kind: 'swamp', tool: 'shovel', cx: 657, cy: 181, r: 36, scale: 1.06 },
  { id: 'lo-swamp-3', kind: 'swamp', tool: 'shovel', cx: 833, cy: 215, r: 36, scale: 1.02 },
  { id: 'lo-swamp-4', kind: 'swamp', tool: 'shovel', cx: 1683, cy: 999, r: 36, scale: 1.09 },
  { id: 'lo-swamp-5', kind: 'swamp', tool: 'shovel', cx: 992, cy: 1100, r: 36, scale: 0.89 },
  { id: 'lo-swamp-6', kind: 'swamp', tool: 'shovel', cx: 440, cy: 1092, r: 36, scale: 1.16 },
  { id: 'lo-swamp-7', kind: 'swamp', tool: 'shovel', cx: 1662, cy: 161, r: 36, scale: 0.97 },
  { id: 'lo-swamp-8', kind: 'swamp', tool: 'shovel', cx: 1671, cy: 621, r: 36, scale: 0.97 },
  { id: 'lo-swamp-9', kind: 'swamp', tool: 'shovel', cx: 1508, cy: 1089, r: 36, scale: 0.88 },
  { id: 'lo-swamp-10', kind: 'swamp', tool: 'shovel', cx: 959, cy: 844, r: 36, scale: 1.01 },
  { id: 'lo-swamp-11', kind: 'swamp', tool: 'shovel', cx: 1467, cy: 655, r: 36, scale: 0.87 },
  { id: 'lo-swamp-12', kind: 'swamp', tool: 'shovel', cx: 1162, cy: 98, r: 36, scale: 0.93 },
  { id: 'lo-swamp-13', kind: 'swamp', tool: 'shovel', cx: 469, cy: 615, r: 36, scale: 1.07 },
  { id: 'lo-swamp-14', kind: 'swamp', tool: 'shovel', cx: 654, cy: 372, r: 36, scale: 0.96 },
  { id: 'lo-swamp-15', kind: 'swamp', tool: 'shovel', cx: 266, cy: 1054, r: 36, scale: 1.02 },
  { id: 'lo-swamp-16', kind: 'swamp', tool: 'shovel', cx: 595, cy: 530, r: 36, scale: 0.94 },
  { id: 'lo-swamp-17', kind: 'swamp', tool: 'shovel', cx: 1701, cy: 466, r: 36, scale: 1.14 },
  { id: 'lo-swamp-18', kind: 'swamp', tool: 'shovel', cx: 790, cy: 785, r: 36, scale: 1.04 },
  { id: 'lo-swamp-19', kind: 'swamp', tool: 'shovel', cx: 309, cy: 678, r: 36, scale: 1.20 },
  { id: 'lo-swamp-20', kind: 'swamp', tool: 'shovel', cx: 1247, cy: 101, r: 36, scale: 1.04 },
  { id: 'lo-swamp-21', kind: 'swamp', tool: 'shovel', cx: 912, cy: 275, r: 36, scale: 0.87 },
  { id: 'lo-swamp-22', kind: 'swamp', tool: 'shovel', cx: 454, cy: 517, r: 36, scale: 0.88 },
  { id: 'lo-bigTree-1', kind: 'bigTree', tool: 'saw', cx: 1283, cy: 173, r: 48, scale: 1.19 },
  { id: 'lo-bigTree-2', kind: 'bigTree', tool: 'saw', cx: 1333, cy: 86, r: 48, scale: 1.07 },
  { id: 'lo-bigTree-3', kind: 'bigTree', tool: 'saw', cx: 841, cy: 485, r: 48, scale: 0.99 },
  { id: 'lo-bigTree-4', kind: 'bigTree', tool: 'saw', cx: 1521, cy: 220, r: 48, scale: 1.10 },
  { id: 'lo-bigTree-5', kind: 'bigTree', tool: 'saw', cx: 929, cy: 408, r: 48, scale: 0.90 },
  { id: 'lo-bigTree-6', kind: 'bigTree', tool: 'saw', cx: 1629, cy: 286, r: 48, scale: 1.05 },
  { id: 'lo-bigTree-7', kind: 'bigTree', tool: 'saw', cx: 660, cy: 604, r: 48, scale: 1.08 },
  { id: 'lo-bigTree-8', kind: 'bigTree', tool: 'saw', cx: 149, cy: 654, r: 48, scale: 1.18 },
  { id: 'lo-bigTree-9', kind: 'bigTree', tool: 'saw', cx: 1847, cy: 448, r: 48, scale: 0.90 },
  { id: 'lo-bigTree-10', kind: 'bigTree', tool: 'saw', cx: 345, cy: 1044, r: 48, scale: 1.14 },
  { id: 'lo-bigTree-11', kind: 'bigTree', tool: 'saw', cx: 1361, cy: 520, r: 48, scale: 1.12 },
  { id: 'lo-bigTree-12', kind: 'bigTree', tool: 'saw', cx: 458, cy: 736, r: 48, scale: 1.16 },
  { id: 'lo-bigTree-13', kind: 'bigTree', tool: 'saw', cx: 122, cy: 1057, r: 48, scale: 1.19 },
  { id: 'lo-bigTree-14', kind: 'bigTree', tool: 'saw', cx: 1847, cy: 918, r: 48, scale: 1.14 },
  { id: 'lo-bigTree-15', kind: 'bigTree', tool: 'saw', cx: 528, cy: 926, r: 48, scale: 1.11 },
  { id: 'lo-bigTree-16', kind: 'bigTree', tool: 'saw', cx: 1394, cy: 626, r: 48, scale: 0.91 },
  { id: 'lo-bigTree-17', kind: 'bigTree', tool: 'saw', cx: 1834, cy: 548, r: 48, scale: 1.00 },
  { id: 'lo-bigRock-1', kind: 'bigRock', tool: 'dynamite', cx: 961, cy: 663, r: 48, scale: 1.18 },
  { id: 'lo-bigRock-2', kind: 'bigRock', tool: 'dynamite', cx: 1299, cy: 1096, r: 48, scale: 0.91 },
  { id: 'lo-bigRock-3', kind: 'bigRock', tool: 'dynamite', cx: 741, cy: 232, r: 48, scale: 1.04 },
  { id: 'lo-bigRock-4', kind: 'bigRock', tool: 'dynamite', cx: 959, cy: 1012, r: 48, scale: 1.20 },
  { id: 'lo-bigRock-5', kind: 'bigRock', tool: 'dynamite', cx: 1463, cy: 803, r: 48, scale: 1.20 },
  { id: 'lo-bigRock-6', kind: 'bigRock', tool: 'dynamite', cx: 1043, cy: 730, r: 48, scale: 0.87 },
  { id: 'lo-bigRock-7', kind: 'bigRock', tool: 'dynamite', cx: 1868, cy: 838, r: 48, scale: 0.97 },
  { id: 'lo-bigRock-8', kind: 'bigRock', tool: 'dynamite', cx: 1506, cy: 951, r: 48, scale: 1.12 },
  { id: 'lo-bigRock-9', kind: 'bigRock', tool: 'dynamite', cx: 531, cy: 477, r: 48, scale: 1.03 },
  { id: 'lo-bigRock-10', kind: 'bigRock', tool: 'dynamite', cx: 1417, cy: 1045, r: 48, scale: 1.03 },
  { id: 'lo-bigRock-11', kind: 'bigRock', tool: 'dynamite', cx: 804, cy: 90, r: 48, scale: 1.12 },
];

/** 校验：5 种障碍数量分布（防止配置漂移） */
export function getObstacleStats() {
  const stats = {};
  for (const o of LONG_TERM_OBSTACLES) stats[o.kind] = (stats[o.kind] || 0) + 1;
  return stats;
}

/**
 * v0.78 P0-C：仓储双材料升级表（v0.75 §6 落地）
 * 粮仓木质农用系 / 仓库金属织物系，材料种类 1→2→3→4 递增形成卡点。
 * capacity = 该级容量；cost.gold + cost.goods 全部满足才升级。
 */
export const STORAGE_UPGRADES = {
  granary: {
    label: '粮仓', baseCapacity: 60,
    levels: [
      null, // Lv1 初始，无升级成本
      { capacity: 90, gold: 200, goods: { wood: 8 } },
      { capacity: 120, gold: 350, goods: { wood: 6, sack: 10 } },
      { capacity: 150, gold: 550, goods: { wood: 8, sack: 8, barrel: 6 } },
      { capacity: 180, gold: 800, goods: { wood: 10, sack: 10, barrel: 8, hoop: 5 } },
    ],
  },
  warehouse: {
    label: '仓库', baseCapacity: 40,
    levels: [
      null,
      { capacity: 60, gold: 220, goods: { nail: 10 } },
      { capacity: 80, gold: 380, goods: { nail: 8, sheet: 6 } },
      { capacity: 100, gold: 600, goods: { nail: 10, sheet: 8, canvas: 7 } },
      { capacity: 120, gold: 880, goods: { nail: 12, sheet: 10, canvas: 9, leather: 6 } },
    ],
  },
};

/** 取某存储完整升级配置（供容量派生与面板展示） */
export function getStorageUpgrades() { return STORAGE_UPGRADES; }

/** 取某存储某目标等级的升级成本（null=无需升级/已满级） */
export function getUpgradeCost(store, targetLevel) {
  const cfg = STORAGE_UPGRADES[store];
  if (!cfg) return null;
  return cfg.levels[targetLevel] || null;
}
