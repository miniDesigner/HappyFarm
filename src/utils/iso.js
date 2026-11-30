/**
 * 2.5D 等距坐标工具（isometric-like，斜 45° 俯视）
 *
 * 对齐 GDD 9.1「45° 俯视斜角」美术方向。渲染（RenderSystem）与命中判定
 * （InputSystem）共用本模块的投影公式，杜绝两套坐标不同步的问题。
 *
 * 投影约定（菱形 2:1 等距）：
 *   逻辑网格 (col,row) → 屏幕中心：
 *     sx = originX + (col - row) * halfW
 *     sy = originY + (col + row) * halfH
 *   屏幕中心 → 逻辑网格（点是否落在菱形内）：
 *     |sx-cx|/halfW + |sy-cy|/halfH <= 1
 *
 * 绘制顺序必须按深度 row+col 从小到大（画家算法），保证前排遮挡后排。
 */

/** 默认等距参数（可被 GAME.iso 覆盖） */
export const ISO_DEFAULT = {
  originX: 200,   // 菱形阵列顶点的屏幕 X（col=row=0 的地块中心）
  originY: 168,   // 菱形阵列顶点的屏幕 Y
  halfW: 52,      // 菱形半宽
  halfH: 27,      // 菱形半高（2:1 略压扁）
  depth: 12,      // 土壤层厚度（2.5D 侧壁高度）
};

/**
 * 取等距参数（合并默认值与配置）
 * @param {Object} cfg GAME.iso 配置
 */
export function isoParams(cfg = {}) {
  return { ...ISO_DEFAULT, ...cfg };
}

/**
 * 逻辑网格坐标 → 菱形中心屏幕坐标
 * @param {number} col 列
 * @param {number} row 行
 * @param {Object} p 等距参数
 */
export function gridToScreen(col, row, p = ISO_DEFAULT) {
  return {
    x: p.originX + (col - row) * p.halfW,
    y: p.originY + (col + row) * p.halfH,
  };
}

/**
 * 屏幕坐标 → 最近的网格坐标（逆向投影，四舍五入）
 * 用于命中判定的粗筛；精确判定用 pointInDiamond。
 * @param {number} sx 屏幕X
 * @param {number} sy 屏幕Y
 * @param {Object} p 等距参数
 */
export function screenToGrid(sx, sy, p = ISO_DEFAULT) {
  const dx = (sx - p.originX) / p.halfW;
  const dy = (sy - p.originY) / p.halfH;
  return {
    col: Math.round((dx + dy) / 2),
    row: Math.round((dy - dx) / 2),
  };
}

/**
 * 点是否落在菱形（地块顶面）内
 * @param {number} sx 屏幕X
 * @param {number} sy 屏幕Y
 * @param {number} cx 菱形中心X
 * @param {number} cy 菱形中心Y
 * @param {Object} p 等距参数
 */
export function pointInDiamond(sx, sy, cx, cy, p = ISO_DEFAULT) {
  const nx = Math.abs(sx - cx) / p.halfW;
  const ny = Math.abs(sy - cy) / p.halfH;
  return nx + ny <= 1;
}

/**
 * 命中地块：屏幕坐标 → 地块索引（含菱形精确判定 + 2.5D 侧壁容差）
 * @param {number} sx 屏幕X
 * @param {number} sy 屏幕Y
 * @param {number} cols 列数
 * @param {number} rows 行数
 * @param {Object} p 等距参数
 * @returns {number|null} 地块索引 idx=row*cols+col，未命中返回 null
 */
export function hitTile(sx, sy, cols, rows, p = ISO_DEFAULT) {
  const g = screenToGrid(sx, sy, p);
  if (g.col < 0 || g.col >= cols || g.row < 0 || g.row >= rows) return null;
  const c = gridToScreen(g.col, g.row, p);
  if (pointInDiamond(sx, sy, c.x, c.y, p)) return g.row * cols + g.col;
  // 2.5D 侧壁容差：点击菱形下方 depth 范围内的土壤侧面也算命中该地块
  if (sy > c.y && sy <= c.y + p.halfH + p.depth &&
      Math.abs(sx - c.x) <= p.halfW * (1 - Math.abs(sy - c.y - p.halfH) / (p.halfH + p.depth))) {
    return g.row * cols + g.col;
  }
  return null;
}

/**
 * v0.18：命中「可独立移动的地块」。
 * 地块位置不再是网格公式推导，而是每块自己的世界坐标，因此按实体遍历判定。
 * 从前往后（cy 大的先判定）保证视觉上盖在上面的一块优先命中。
 * @param {number} sx 世界X
 * @param {number} sy 世界Y
 * @param {Array<{index:number,cx:number,cy:number}>} tiles 地块实体
 * @param {Object} p 等距参数
 * @returns {number|null} 命中的地块索引
 */
export function hitTileAt(sx, sy, tiles, p = ISO_DEFAULT) {
  if (!Array.isArray(tiles)) return null;
  const list = [...tiles].sort((a, b) => b.cy - a.cy);
  for (const t of list) {
    if (!Number.isFinite(t.cx) || !Number.isFinite(t.cy)) continue;
    if (pointInDiamond(sx, sy, t.cx, t.cy, p)) return t.index;
    // 2.5D 侧壁容差（与 hitTile 同口径）
    if (sy > t.cy && sy <= t.cy + p.halfH + p.depth &&
        Math.abs(sx - t.cx) <= p.halfW * (1 - Math.abs(sy - t.cy - p.halfH) / (p.halfH + p.depth))) {
      return t.index;
    }
  }
  return null;
}

/**
 * 生成画家算法绘制顺序（深度 row+col 升序，越靠前越后画）
 * @param {number} cols 列数
 * @param {number} rows 行数
 * @returns {Array<{col:number,row:number,idx:number}>}
 */
export function drawOrder(cols, rows) {
  const list = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      list.push({ col, row, idx: row * cols + col });
    }
  }
  list.sort((a, b) => (a.row + a.col) - (b.row + b.col) || a.row - b.row);
  return list;
}
