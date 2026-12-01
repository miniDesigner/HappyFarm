/**
 * 全场景美术表现绘制模块（定稿移植）
 *
 * 来源：docs/art/scene/欢乐农场-全场景美术表现图.html（已定稿）
 * 职责：把定稿美术表现图的 45° 等距场景完整移植到游戏渲染代码。
 *
 * 坐标约定：
 *   - 本模块内部一律使用「定稿美术图坐标」（世界 2000×1200，主屋 1000,600）。
 *   - 绘制时统一平移 -world.viewOriginX/-world.viewOriginY（默认 667/384），
 *     转换为游戏世界坐标，使初始相机 (0,0) 正好框住美术稿标注的初始视口。
 *   - 玩法地块（3×3 可交互）由 RenderSystem 单独绘制，覆盖美术稿的「核心农田」位置，
 *     因此本模块不再绘制该处装饰农田。
 *
 * 注意：SC=0.5 是定稿图的统一元素尺寸系数，改动会破坏与定稿图的一致性。
 */

import { getGameConfig } from '../data/ConfigLoader.js';

/** 场景元素统一尺寸系数（与定稿 HTML 保持一致） */
export const SC = 0.5;

/**
 * v0.85：颜色明暗微调——把 #RRGGBB 按 delta 提亮/压暗，用于等距 2.5D 的左右面/屋顶明暗分层。
 * 只接受 hex 颜色；非法输入原样返回，避免美术数值表误写时抛错。
 */
function shade(hex, delta) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map(v => Math.max(0, Math.min(255, v + delta)));
  return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}

/* ============ v0.29 场景精简开关（可恢复） ============
 * 现阶段场景只保留：玩家住房、粮仓、仓库、订单板、种植地块。
 * 其余定稿装饰（树/围栏/动物/湖泊/障碍/加工坊入口等）先隐藏，
 * 绘制代码与数据结构全部保留；后续重新布置时把对应开关改回 true 即可。
 * v0.30：按反馈已把 T 形土路与主屋门口石径（SCENE_SHOW.road）还原为显示。
 * 注意：玩家从商店购买并放置的建筑属于玩法产物，不属于预设装饰，继续显示。
 */
const DEFAULT_SCENE_SHOW = Object.freeze({
  ground: true,       // 地面基底（必须保留，否则没有场景）
  groundPatches: false, // 地面明暗色块斑块（v0.42 清理：等距投影后呈斜边色块，默认关闭）
  groundDecor: false, // 地面散草、小花纹理
  road: true,         // T 形土路、石径（v0.30 按反馈还原；原 v0.29 精简阶段隐藏）
  water: false,       // 湖泊、溪流
  artHouse: true,     // 玩家住房（定稿美术物件白名单）
  artOther: false,    // 其余定稿美术物件
  obstacles: false,   // 未清理的树/石障碍（禁放逻辑仍在）
  granary: true,      // 粮仓
  warehouse: true,    // 仓库
  orderBoard: true,   // 订单板
  // v0.77：加工坊固定入口已移除，只保留商店购买落地的建筑
  placedBuildings: true, // 商店购买落地的建筑
});
export const SCENE_SHOW = { ...DEFAULT_SCENE_SHOW };

/** 临时覆盖场景可见项（测试 / 后续逐项恢复布置时使用） */
export function setSceneShow(patch = {}) {
  Object.assign(SCENE_SHOW, patch);
  return SCENE_SHOW;
}

/** 恢复 v0.29 默认精简口径 */
export function resetSceneShow() {
  Object.assign(SCENE_SHOW, DEFAULT_SCENE_SHOW);
  return SCENE_SHOW;
}

/** 模块内绘图上下文（单画布游戏 + 串行渲染；每次 draw 调用都会重设） */
let ctx = null;

/* ============ 基础 helper（与定稿 HTML 一一对应） ============ */
function rr(x, y, w, h, r, fill, stroke, lw = 1) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function circle(x, y, r, fill, stroke, lw = 1) {
  if (!(r > 0)) return; // 防御：半径为负/NaN 时 Canvas 会抛异常
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function ellipse(x, y, rx, ry, fill, stroke, lw = 1, rot = 0) {
  if (!(rx > 0) || !(ry > 0)) return;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function poly(pts, fill, stroke, lw = 1) {
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function diamond(cx, cy, hw, hh, fill, stroke, lw = 1) {
  poly([[cx, cy - hh], [cx + hw, cy], [cx, cy + hh], [cx - hw, cy]], fill, stroke, lw);
}
function line(x1, y1, x2, y2, color, lw = 1) {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke();
}

/* ============ 环境元素 ============ */
function grassTuft(x, y, c = 'rgba(90,150,50,0.5)', s = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s * SC, s * SC);
  ctx.strokeStyle = c; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-3, -5); ctx.moveTo(0, 0); ctx.lineTo(0, -6); ctx.moveTo(0, 0); ctx.lineTo(3, -5); ctx.stroke();
  ctx.restore();
}
function flower(x, y, color = '#FFE066') {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    circle(x + Math.cos(a) * 3.4 * SC, y + Math.sin(a) * 3.4 * SC, 2.6 * SC, color);
  }
  circle(x, y, 2.2 * SC, '#FFF8E7');
}
function bush(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(0, 2, 16, 5, 'rgba(32,51,15,0.16)');
  circle(-8, -4, 10, '#4E8C2A'); circle(8, -4, 10, '#57A038'); circle(0, -10, 12, '#6DBE42');
  circle(-3, -14, 4, 'rgba(190,240,140,0.5)'); ctx.restore();
}
function tree(x, gy, s = 1, fruit = null) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 26, 9, 'rgba(32,51,15,0.18)');
  poly([[-7, 0], [7, 0], [5, -34], [-5, -34]], '#8B5A2B');
  poly([[2, 0], [7, 0], [5, -34], [2, -34]], 'rgba(90,60,30,0.18)');
  circle(-14, -44, 17, '#3F7A24'); circle(14, -44, 17, '#3F7A24'); circle(0, -56, 21, '#3F7A24');
  circle(-14, -47, 15, '#6DBE42'); circle(14, -47, 15, '#6DBE42'); circle(0, -59, 19, '#6DBE42');
  circle(-7, -66, 8, 'rgba(190,240,140,0.45)');
  if (fruit) {
    for (const [fx, fy] of [[-16, -46], [10, -52], [18, -40], [-4, -64], [4, -44]]) {
      circle(fx, fy, 3.6, fruit); circle(fx - 1, fy - 1, 1.1, 'rgba(255,255,255,0.7)');
    }
  }
  ctx.restore();
}
function fence(x, gy, segs = 4, gap = 26, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  for (let i = 0; i <= segs; i++) {
    const px = i * gap;
    poly([[px - 3, 0], [px + 3, 0], [px + 3, -22], [px, -27], [px - 3, -22]], '#C99A60', '#8B5A2B', 1);
    circle(px - 1, -18, 1, 'rgba(255,240,200,0.6)');
  }
  rr(-2, -18, segs * gap + 4, 4, 2, '#A87842'); rr(-2, -9, segs * gap + 4, 4, 2, '#A87842');
  ctx.restore();
}
function hayBale(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 22, 7, 'rgba(32,51,15,0.18)');
  rr(-18, -18, 36, 18, 4, '#D9AC4E'); ellipse(0, -18, 18, 7, '#F2D88A');
  ctx.strokeStyle = 'rgba(150,105,40,0.5)'; ctx.lineWidth = 1.2;
  for (const dx of [-10, -2, 7]) { ctx.beginPath(); ctx.moveTo(dx, -13); ctx.lineTo(dx + 2, -2); ctx.stroke(); }
  ctx.restore();
}
function rock(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 14, 5, 'rgba(32,51,15,0.16)');
  poly([[-12, 0], [-7, -11], [3, -13], [11, -6], [12, 0]], '#9AA3A0', '#6E7774', 1.5);
  poly([[-7, -11], [3, -13], [0, -4], [-12, 0]], '#B7BFBC');
  ctx.restore();
}
// v0.78 P0-B：长线障碍美术（泥潭/大树/大石块）
function swamp(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(0, 0, 30, 11, '#5B4A32');
  ellipse(0, -2, 26, 9, '#3E5A4A');
  ellipse(-6, -3, 12, 4, 'rgba(120,160,130,0.35)');
  circle(16, -8, 3, '#6B8F5A'); circle(20, -12, 2, '#7FA068');
  ctx.restore();
}
function bigTree(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(4, 2, 36, 12, 'rgba(32,51,15,0.20)');
  poly([[-10, 0], [10, 0], [7, -46], [-7, -46]], '#7A4A24');
  poly([[3, 0], [10, 0], [7, -46], [3, -46]], 'rgba(80,50,20,0.20)');
  circle(-20, -58, 24, '#2E6A1E'); circle(20, -58, 24, '#2E6A1E'); circle(0, -76, 28, '#2E6A1E');
  circle(-20, -62, 21, '#57A038'); circle(20, -62, 21, '#57A038'); circle(0, -80, 25, '#6DBE42');
  circle(-10, -90, 10, 'rgba(190,240,140,0.4)');
  ctx.restore();
}
function bigRock(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(3, 2, 30, 10, 'rgba(32,51,15,0.20)');
  poly([[-22, 0], [-14, -22], [4, -28], [20, -14], [24, 0]], '#838A88', '#5F6866', 2);
  poly([[-14, -22], [4, -28], [0, -8], [-22, 0]], '#A9B0AE');
  poly([[4, -28], [20, -14], [24, 0], [0, -8]], '#6E7774');
  ctx.restore();
}
function well(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 30, 10, 'rgba(32,51,15,0.18)');
  ellipse(0, -6, 24, 10, '#8B5A2B'); ellipse(0, -6, 18, 7, '#2E6D86');
  rr(-24, -30, 8, 26, 2, '#A87842'); rr(16, -30, 8, 26, 2, '#A87842');
  poly([[-30, -30], [0, -46], [30, -30], [24, -28], [0, -41], [-24, -28]], '#C0563F', '#5B3E22', 1.5);
  ctx.restore();
}
function beehive(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 14, 5, 'rgba(32,51,15,0.16)');
  for (let i = 0; i < 3; i++) rr(-10 + i, -8 - i * 8, 20 - i * 2, 9, 3, i % 2 ? '#E0A94E' : '#F0C86A');
  circle(0, -3, 2.5, '#5B3E22'); ctx.restore();
}

/* ============ 水体 ============ */
function pond(x, y, rx, ry) {
  rx *= SC; ry *= SC;
  ellipse(x, y + 4 * SC, rx + 8 * SC, ry + 6 * SC, 'rgba(95,150,55,0.45)');
  ellipse(x, y + 2 * SC, rx + 3 * SC, ry + 2 * SC, '#A8D06A');
  const g = ctx.createLinearGradient(x, y - ry, x, y + ry);
  g.addColorStop(0, '#8FE0F0'); g.addColorStop(1, '#3FA8C9');
  ellipse(x, y, rx, ry, g, 'rgba(255,255,255,0.75)', 2.5 * SC);
  ellipse(x - rx * 0.25, y - ry * 0.1, rx * 0.4, ry * 0.42, null, 'rgba(234,251,255,0.7)', 1.6 * SC);
  ellipse(x + rx * 0.3, y + ry * 0.15, rx * 0.25, ry * 0.3, null, 'rgba(234,251,255,0.5)', 1.4 * SC);
  circle(x + rx * 0.5, y - 2 * SC, 7 * SC, '#5FAA45');
  circle(x + rx * 0.5 + 2 * SC, y - 3 * SC, 2 * SC, 'rgba(255,255,255,0.5)');
  circle(x - rx * 0.55, y + 3 * SC, 5 * SC, '#5FAA45');
}
function stream(x1, y1, x2, y2, hw) {
  hw *= SC;
  const wave = (u) => Math.sin(u * 7) * 6 * SC;
  ctx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const u = i / 16, x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u + wave(u);
    i === 0 ? ctx.moveTo(x, y - hw) : ctx.lineTo(x, y - hw);
  }
  for (let i = 16; i >= 0; i--) {
    const u = i / 16, x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u + wave(u);
    ctx.lineTo(x, y + hw);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(x1, y1, x2, y2);
  g.addColorStop(0, '#AFE6F2'); g.addColorStop(1, '#4FA9CC');
  ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2 * SC; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.6 * SC;
  for (let i = 1; i <= 8; i++) {
    const u = i / 9, x = x1 + (x2 - x1) * u, y = y1 + (y2 - y1) * u + wave(u) + Math.sin(u * 12) * hw * 0.4;
    ctx.beginPath(); ctx.moveTo(x - 8 * SC, y); ctx.lineTo(x + 8 * SC, y); ctx.stroke();
  }
}
function bridge(x, y, s = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s * SC, s * SC);
  rr(-58, -14, 116, 22, 5, '#B9884F', '#7A5230', 2);
  for (let i = -52; i < 52; i += 13) line(i, -14, i, -14 + 22, 'rgba(122,82,48,0.55)', 1.5);
  rr(-60, -20, 10, 30, 3, '#8B5A2B'); rr(50, -20, 10, 30, 3, '#8B5A2B');
  ctx.beginPath(); ctx.moveTo(-60, -20); ctx.quadraticCurveTo(0, -42, 60, -20);
  ctx.lineTo(60, -14); ctx.quadraticCurveTo(0, -34, -60, -14); ctx.closePath();
  ctx.fillStyle = '#A87842'; ctx.fill(); ctx.strokeStyle = '#7A5230'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

/* ============ 道路 ============ */
function dirtRoad(points, w) {
  w *= SC;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1], p1 = points[i];
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
  }
  ctx.lineTo(points[points.length - 1][0], points[points.length - 1][1]);
  ctx.strokeStyle = 'rgba(120,90,55,0.25)'; ctx.lineWidth = w + 8; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.strokeStyle = '#D9C08A'; ctx.lineWidth = w; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,240,200,0.35)'; ctx.lineWidth = w * 0.35; ctx.stroke();
  ctx.restore();
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    for (let k = 0; k < 4; k++) {
      const u = (k + 0.5) / 4;
      const x = a[0] + (b[0] - a[0]) * u + Math.sin(i * 9 + k * 5) * 10;
      const y = a[1] + (b[1] - a[1]) * u + Math.cos(i * 7 + k * 3) * 6;
      ellipse(x, y, 3, 1.8, 'rgba(140,110,70,0.35)');
    }
  }
}

/* ============ 等距田地（装饰田 / 二号田 / 菜畦基座） ============ */
function field(cx, cy, cols, rows, crops) {
  const hw = 40 * SC, hh = 20 * SC, d = 11 * SC;
  const ox = cx - (((cols - 1) / 2) - ((rows - 1) / 2)) * hw;
  const oy = cy - (((cols - 1) / 2) + ((rows - 1) / 2)) * hh;
  const bw = (cols + rows) / 2 * hw + 10, bh = (cols + rows) / 2 * hh + 6;
  diamond(cx, cy + 2, bw, bh, 'rgba(32,51,15,0.15)');
  poly([[cx - bw, cy], [cx, cy + bh], [cx, cy + bh + d], [cx - bw, cy + d]], '#5A3818', '#4A2F14', 1);
  poly([[cx, cy + bh], [cx + bw, cy], [cx + bw, cy + d], [cx, cy + bh + d]], '#6A4320', '#4A2F14', 1);
  diamond(cx, cy, bw, bh, '#8B6238', '#5B3E22', 2);
  const order = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) order.push({ c, r });
  order.sort((a, b) => (a.c + a.r) - (b.c + b.r));
  for (const { c, r } of order) {
    const sx = ox + (c - r) * hw, sy = oy + (c + r) * hh;
    poly([[sx - hw, sy], [sx, sy + hh], [sx, sy + hh + d], [sx - hw, sy + d]], '#5A3818', '#4A2F14', 1);
    poly([[sx, sy + hh], [sx + hw, sy], [sx + hw, sy + d], [sx, sy + hh + d]], '#6A4320', '#4A2F14', 1);
    diamond(sx, sy, hw - 2, hh - 1, '#7A5230', '#4A2F14', 1);
    const st = (crops && crops[r * cols + c]) || 0;
    if (st === 1) {
      for (const dx of [-16, 0, 16]) {
        ctx.strokeStyle = '#6DBE42'; ctx.lineWidth = 3 * SC;
        ctx.beginPath(); ctx.moveTo(sx + dx * SC, sy + 3 * SC); ctx.lineTo(sx + dx * SC - 3 * SC, sy - 8 * SC); ctx.stroke();
        circle(sx + dx * SC - 3 * SC, sy - 9 * SC, 3 * SC, '#8FD34F');
      }
    } else if (st === 2) {
      for (const dx of [-16, 0, 16]) {
        ctx.strokeStyle = '#C9A83C'; ctx.lineWidth = 3 * SC;
        ctx.beginPath(); ctx.moveTo(sx + dx * SC, sy + 3 * SC); ctx.lineTo(sx + dx * SC - 2 * SC, sy - 12 * SC); ctx.stroke();
        circle(sx + dx * SC - 2 * SC, sy - 14 * SC, 4.2 * SC, '#F5C542', '#C9A83C', 1);
      }
    }
  }
}

/* ============ 等距建筑（定稿风格，供场景与入口共用） ============ */
function isoBuilding(cx, baseY, cfg) {
  const { wall, wallDark, roof, roofDark, hw, hh, h, rh, feature } = cfg;
  ctx.save(); ctx.translate(cx, baseY);
  ellipse(3, 3, hw * 1.2, hh * 0.9, 'rgba(32,51,15,0.22)');
  poly([[-hw, 0], [0, hh], [0, hh - h], [-hw, -h]], wall, '#5B3E22', 1.6);
  poly([[0, hh], [hw, 0], [hw, -h], [0, hh - h]], wallDark, '#5B3E22', 1.6);
  const A = [0, -hh - h], B = [hw, -h], C = [0, hh - h], D = [-hw, -h];
  poly([A, B, C, D], roofDark, '#5B3E22', 1.6);
  const A2 = [0, -hh - h - rh], C2 = [0, hh - h - rh];
  poly([A2, B, C, C2], roof, '#5B3E22', 1.6);
  poly([A2, D, C, C2], roofDark, '#5B3E22', 1.6);
  line(A2[0], A2[1], C2[0], C2[1], '#5B3E22', 2.2);
  if (feature) feature(ctx, { hw, hh, h, rh });
  ctx.restore();
}
function barn(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#D8634F', wallDark: '#9E3829', roof: '#8E3529', roofDark: '#6E281F', hw: 36, hh: 18, h: 44, rh: 22,
    feature(c, p) {
      poly([[-p.hw * 0.72, -2], [-p.hw * 0.2, 7], [-p.hw * 0.2, -p.h * 0.78], [-p.hw * 0.72, -p.h * 0.9]], '#F2E2C4', '#5B3E22', 1.5);
      line(-p.hw * 0.72, -p.h * 0.9, -p.hw * 0.2, -p.h * 0.78, '#5B3E22', 1.5);
      line(-p.hw * 0.68, -p.h * 0.86, -p.hw * 0.24, -p.h * 0.12, '#B98A55', 2.2);
      line(-p.hw * 0.24, -p.h * 0.86, -p.hw * 0.68, -p.h * 0.12, '#B98A55', 2.2);
      circle(0, -p.hh - p.h - p.rh * 0.45, 6, '#F2E2C4', '#8E3529', 1.5);
    },
  });
}
/** 粮仓：金色筒仓 + 双道箍 + 麦穗徽记，与红色谷仓（仓库）明显区分 */
function granary(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#E6C063', wallDark: '#AC8434', roof: '#A8762E', roofDark: '#76511F', hw: 34, hh: 17, h: 46, rh: 22,
    feature(c, p) {
      line(-p.hw * 0.92, -p.h * 0.32, p.hw * 0.92, -p.h * 0.32, '#AC8434', 2.4);
      line(-p.hw * 0.92, -p.h * 0.66, p.hw * 0.92, -p.h * 0.66, '#AC8434', 2.4);
      rr(-11, -p.h * 0.74, 22, 27, 3, '#8B5A2B', '#5B3E22', 1.5);
      line(0, -p.hh - p.h - p.rh - 20, 0, -p.hh - p.h - p.rh - 3, '#A8762E', 2);
      circle(0, -p.hh - p.h - p.rh - 24, 5.5, '#F5C542', '#8B5A2B', 1);
    },
  });
}
function workshop(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#F2E2C4', wallDark: '#AEA38D', roof: '#C0563F', roofDark: '#8E3529', hw: 32, hh: 16, h: 40, rh: 20,
    feature(c, p) {
      rr(14, -p.hh - p.h - p.rh - 28, 12, 28, 2, '#A05038', '#5B3E22', 1.5);
      rr(14, -p.hh - p.h - p.rh - 28, 12, 4, 1, '#7A3A28');
      c.save(); c.globalAlpha = 0.42;
      circle(20, -p.hh - p.h - p.rh - 34, 5, '#FFF');
      circle(25, -p.hh - p.h - p.rh - 45, 6.5, '#FFF');
      circle(19, -p.hh - p.h - p.rh - 58, 8, '#FFF'); c.restore();
      rr(-p.hw * 0.5, -p.h * 0.7, 16, 18, 2, '#A87842');
    },
  });
}

/** v0.44：饲料厂——金色粮仓体 + 草绿屋顶 + 麦穗筒仓 + 饲料袋，和红色加工坊明显区分 */
function feedMill(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#E8C46A', wallDark: '#AE8C3E', roof: '#6BA838', roofDark: '#427A26', hw: 34, hh: 17, h: 42, rh: 21,
    feature(c, p) {
      // 左侧筒仓（进料）
      rr(-p.hw * 0.86, -p.h - p.rh - 6, 13, p.h + p.rh * 0.5, 3, '#D9A441', '#7A5230', 1.4);
      circle(-p.hw * 0.86 + 6.5, -p.h - p.rh - 12, 7, '#F5C542', '#A87842', 1.4);
      // 麦穗徽记
      line(-2, -p.h - p.rh - 30, -2, -p.h - p.rh - 12, '#A87842', 2);
      for (let i = 0; i < 3; i++) {
        const y = -p.h - p.rh - 27 + i * 5;
        ellipse(-5, y, 2.6, 4.2, '#F5C542', '#A87842', 0.8, -0.5);
        ellipse(1, y, 2.6, 4.2, '#F5C542', '#A87842', 0.8, 0.5);
      }
      // 门口两袋饲料
      rr(-p.hw * 0.34, -p.h * 0.62, 11, 14, 3, '#C9975A', '#7A5230', 1.2);
      rr(-p.hw * 0.34 + 13, -p.h * 0.62 + 3, 11, 14, 3, '#B8894B', '#7A5230', 1.2);
      line(-p.hw * 0.34 + 3, -p.h * 0.62 + 4, -p.hw * 0.34 + 8, -p.h * 0.62 + 4, '#8B5A2B', 1);
    },
  });
}
function orderBoard(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#C9975A', wallDark: '#97703F', roof: '#8B5A2B', roofDark: '#5B3E22', hw: 28, hh: 14, h: 30, rh: 12,
    feature(c, p) {
      line(0, -p.hh - p.h - p.rh - 4, 0, -p.hh - p.h - p.rh - 40, '#8B5A2B', 3);
      poly([[2, -p.hh - p.h - p.rh - 40], [26, -p.hh - p.h - p.rh - 33], [2, -p.hh - p.h - p.rh - 26]], '#E8604C', '#5B3E22', 1.5);
      rr(-p.hw * 0.55, -p.h * 0.82, p.hw * 1.1, 22, 2, '#FFF3DC', '#8B5A2B', 1.5);
    },
  });
}
function livestock(cx, gy) {
  isoBuilding(cx, gy, {
    wall: '#F0C86A', wallDark: '#B8933F', roof: '#C0563F', roofDark: '#8E3529', hw: 40, hh: 16, h: 32, rh: 16,
    feature(c, p) {
      rr(-p.hw * 0.35, -p.h * 0.72, p.hw * 0.7, 20, 3, '#8B5A2B');
      for (let i = -1; i <= 1; i++) line(i * 8, -p.h * 0.55, i * 8 + 3, -p.h * 0.2, '#E8C46A', 2);
    },
  });
}
function windmill(cx, gy, t = 0) {
  ctx.save(); ctx.translate(cx, gy); ctx.scale(SC, SC);
  ellipse(2, 2, 24, 8, 'rgba(32,51,15,0.2)');
  poly([[-17, 0], [17, 0], [11, -60], [-11, -60]], '#F0E2C4');
  poly([[5, 0], [17, 0], [11, -60], [4, -60]], 'rgba(90,60,30,0.16)');
  poly([[-14, -60], [0, -76], [14, -60]], '#A05038');
  ctx.save(); ctx.translate(0, -58); ctx.rotate(t);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2); rr(3, -3, 30, 6, 2, '#F7F2E4'); rr(26, -6, 12, 12, 2, '#D9C9A8');
  }
  circle(0, 0, 5, '#8B5A2B'); ctx.restore(); ctx.restore();
}

/* ============ 动物 ============ */
function cow(x, gy) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(SC, SC);
  ellipse(1, 1, 17, 5, 'rgba(32,51,15,0.18)');
  rr(-15, -16, 7, 15, 2, '#5B3E22'); rr(8, -16, 7, 15, 2, '#5B3E22');
  ellipse(0, -20, 16, 10, '#F5F1E6');
  ellipse(-7, -24, 5, 4, '#3A3330'); ellipse(6, -18, 4, 3, '#3A3330');
  ellipse(15, -26, 8, 7, '#F5F1E6');
  ellipse(18, -29, 2.4, 1.8, '#E8A9A0');
  poly([[12, -32], [14, -38], [17, -32]], '#E8C46A'); poly([[18, -32], [21, -37], [21, -31]], '#E8C46A');
  circle(17, -27, 1.3, '#3A3330'); ctx.restore();
}
function sheep(x, gy) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(SC, SC);
  ellipse(1, 1, 15, 5, 'rgba(32,51,15,0.18)');
  rr(-10, -12, 5, 12, 2, '#3A3330'); rr(6, -12, 5, 12, 2, '#3A3330');
  circle(-6, -18, 8, '#F5F1E6'); circle(6, -18, 8, '#F5F1E6'); circle(0, -22, 9, '#FBF9F2');
  ellipse(13, -19, 6, 6, '#3A3330'); circle(14, -20, 1.2, '#FFF'); ctx.restore();
}
function chicken(x, gy) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(SC, SC);
  ellipse(1, 1, 11, 4, 'rgba(32,51,15,0.18)');
  line(-3, -4, -3, 0, '#E89A3C', 2); line(3, -4, 3, 0, '#E89A3C', 2);
  ellipse(0, -10, 10, 8, '#F5D24A'); circle(7, -16, 5.5, '#F5D24A');
  poly([[6, -21], [8, -25], [10, -21]], '#E8604C'); poly([[10, -21], [12, -24], [13, -20]], '#E8604C');
  poly([[11, -16], [17, -14], [11, -12]], '#E89A3C'); circle(9, -17, 1.2, '#3A3330');
  ellipse(-6, -10, 4, 5, '#EBC23E'); ctx.restore();
}

/* ============ 主屋 / 牧场 / 步道 / 花坛 ============ */
function redTree(x, gy, s = 1) {
  ctx.save(); ctx.translate(x, gy); ctx.scale(s * SC, s * SC);
  ellipse(2, 2, 26, 9, 'rgba(32,51,15,0.18)');
  poly([[-7, 0], [7, 0], [5, -34], [-5, -34]], '#8B5A2B');
  poly([[2, 0], [7, 0], [5, -34], [2, -34]], 'rgba(70,35,20,0.2)');
  circle(-14, -44, 17, '#8E2F2A'); circle(14, -44, 17, '#8E2F2A'); circle(0, -56, 21, '#8E2F2A');
  circle(-14, -47, 15, '#C7433A'); circle(14, -47, 15, '#C7433A'); circle(0, -59, 19, '#C7433A');
  circle(-7, -66, 8, '#E8674E'); circle(11, -62, 6, '#E8674E'); circle(0, -71, 5, 'rgba(255,180,150,0.5)');
  ctx.restore();
}
function silo(cx, gy, s = 1) {
  ctx.save(); ctx.translate(cx, gy); ctx.scale(s * SC, s * SC);
  ellipse(3, 3, 34, 11, 'rgba(32,51,15,0.22)');
  const w = 46, h = 80;
  const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
  g.addColorStop(0, '#B8C0BE'); g.addColorStop(0.35, '#EEF2EE'); g.addColorStop(0.75, '#D8DFDA'); g.addColorStop(1, '#A8B2AF');
  ctx.fillStyle = g; ctx.fillRect(-w / 2, -h, w, h);
  ellipse(0, -h, w / 2, 9, '#F2F5F1', '#9AA4A1', 1.5);
  for (const ry of [-14, -42, -68]) rr(-w / 2, ry, w, 8, 0, '#C8402F', '#8E2A20', 1);
  ctx.beginPath(); ctx.moveTo(-w / 2 - 4, -h); ctx.lineTo(0, -h - 30); ctx.lineTo(w / 2 + 4, -h); ctx.closePath();
  ctx.fillStyle = '#9BA5A2'; ctx.fill(); ctx.strokeStyle = '#6E7774'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-w / 2 - 4, -h); ctx.lineTo(0, -h - 30); ctx.lineTo(0, -h); ctx.closePath();
  ctx.fillStyle = '#C3CBC7'; ctx.fill();
  circle(0, -h - 32, 3, '#6E7774');
  ctx.restore();
}
function houseWindow(cx, cy, w, h) {
  rr(cx - w / 2 - 2, cy - h / 2 - 2, w + 4, h + 4, 2, '#F6EBD2', '#A89068', 1.2);
  rr(cx - w / 2, cy - h / 2, w, h, 1.5, '#8FC4D8', '#6E95A5', 1);
  line(cx, cy - h / 2 + 1, cx, cy + h / 2 - 1, 'rgba(255,255,255,0.85)', 1.4);
  line(cx - w / 2 + 1, cy, cx + w / 2 - 1, cy, 'rgba(255,255,255,0.85)', 1.4);
  rr(cx - w / 2 - 3, cy + h / 2 + 1, w + 6, 4, 1, '#D9CBA8');
}
function playerHouse(cx, gy, s = 1) {
  ctx.save(); ctx.translate(cx, gy); ctx.scale(s * SC, s * SC);
  const hw = 84, hh = 38, h = 82, rh = 46;
  ellipse(6, 12, 146, 52, 'rgba(32,51,15,0.26)');
  diamond(0, 16, 132, 56, '#C8B48C', '#9E8A62', 2);
  diamond(0, 10, 124, 52, '#EDE0BC', '#A89068', 1.5);
  poly([[-hw, 0], [0, hh], [0, hh - h], [-hw, -h]], '#F6EBD2', '#B7A582', 2);
  poly([[0, hh], [hw, 0], [hw, -h], [0, hh - h]], '#DFD1B0', '#B7A582', 2);
  poly([[-hw, 0], [0, hh], [0, hh - 10], [-hw, -10]], '#C8B48C');
  poly([[0, hh], [hw, 0], [hw, -10], [0, hh - 10]], '#B09A72');
  const A = [0, -hh - h], B = [hw, -h], C = [0, hh - h], D = [-hw, -h];
  const A2 = [0, -hh - h - rh], C2 = [0, hh - h - rh];
  poly([A2, B, C, C2], '#5B6E7A', '#3A4A54', 2);
  poly([A2, D, C, C2], '#465865', '#2E3D46', 2);
  line(A2[0], A2[1], C2[0], C2[1], '#2E3D46', 3);
  const dw = -hh - h - rh * 0.5;
  poly([[-17, dw + 16], [17, dw + 16], [12, dw - 6], [-12, dw - 6]], '#F6EBD2', '#3A4A54', 1.5);
  poly([[-19, dw - 6], [0, dw - 20], [19, dw - 6]], '#5B6E7A', '#3A4A54', 1.5);
  houseWindow(0, dw + 5, 13, 12);
  const chim = (x, y) => {
    poly([[x - 9, y + 14], [x + 9, y + 14], [x + 8, y - 26], [x - 8, y - 26]], '#D97B5A', '#8E4A32', 1.5);
    rr(x - 11, y - 30, 22, 7, 2, '#E8CFC0', '#8E4A32', 1.5);
  };
  chim(-36, -hh - h - rh * 0.72); chim(36, -hh - h - rh * 0.6);
  ctx.save(); ctx.globalAlpha = 0.38;
  circle(-36, -hh - h - rh * 0.72 - 44, 8, '#FFF');
  circle(-30, -hh - h - rh * 0.72 - 60, 11, '#FFF');
  circle(-38, -hh - h - rh * 0.72 - 78, 13, '#FFF');
  ctx.restore();
  houseWindow(-hw * 0.66, hh * 0.34 - h * 0.62, 17, 18);
  houseWindow(-hw * 0.24, hh * 0.76 - h * 0.62, 17, 18);
  houseWindow(hw * 0.30, hh * 0.70 - h * 0.6, 16, 17);
  houseWindow(hw * 0.70, hh * 0.30 - h * 0.6, 16, 17);
  const dx = -hw * 0.46, dy = hh * 0.46;
  poly([[dx - 13, dy + 5], [dx + 13, dy + 5], [dx + 13, dy - 32], [dx - 13, dy - 32]], '#B5563C', '#7A3A28', 2);
  circle(dx + 8, dy - 14, 2.2, '#F2D27E');
  poly([[dx - 22, dy - 34], [dx + 22, dy - 34], [dx + 30, dy - 46], [dx - 14, dy - 46]], '#8E5A38', '#5B3E22', 2);
  line(dx - 20, dy - 34, dx - 20, dy + 4, '#A87842', 4);
  line(dx + 20, dy - 34, dx + 20, dy + 4, '#A87842', 4);
  rr(dx - 20, dy + 2, 40, 6, 2, '#C8B48C', '#9E8A62', 1);
  for (let i = 0; i < 4; i++) ellipse(dx + 8 + i * 15, dy + 16 + i * 11, 11 - i, 5, '#E6DCC0', '#BCAE8E', 1);
  ctx.restore();
}
function fencedPen(cx, cy, w, d, animals = []) {
  w *= SC; d *= SC;
  diamond(cx, cy + 3 * SC, w, d, 'rgba(32,51,15,0.16)');
  diamond(cx, cy, w, d, '#93CE5B', '#6FAE3F', 2 * SC);
  const corners = [[cx, cy - d], [cx + w, cy], [cx, cy + d], [cx - w, cy]];
  for (let e = 0; e < 4; e++) {
    const a = corners[e], b = corners[(e + 1) % 4];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6, px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
      poly([[px - 2.5 * SC, py + 2 * SC], [px + 2.5 * SC, py + 2 * SC], [px + 2.5 * SC, py - 13 * SC], [px, py - 17 * SC], [px - 2.5 * SC, py - 13 * SC]], '#C99A60', '#8B5A2B', 1);
      if (i < 6) {
        const nx = a[0] + (b[0] - a[0]) * (i + 1) / 6, ny = a[1] + (b[1] - a[1]) * (i + 1) / 6;
        line(px, py - 8 * SC, nx, ny - 8 * SC, '#A87842', 2.5 * SC);
        line(px, py - 14 * SC, nx, ny - 14 * SC, '#A87842', 2.5 * SC);
      }
    }
  }
  for (const a of animals) a.fn(cx + (a.x - cx) * SC, cy + (a.y - cy) * SC);
}
function woodFenceArc(cx, cy, rx) {
  rx *= SC;
  const a0 = Math.PI * 0.12, a1 = Math.PI * 0.88, n = 13;
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n, x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * rx * 0.32;
    poly([[x - 2.5 * SC, y + 1 * SC], [x + 2.5 * SC, y + 1 * SC], [x + 2.5 * SC, y - 13 * SC], [x, y - 17 * SC], [x - 2.5 * SC, y - 13 * SC]], '#C99A60', '#8B5A2B', 1);
    if (i < n) {
      const a2 = a0 + (a1 - a0) * (i + 1) / n, nx = cx + Math.cos(a2) * rx, ny = cy + Math.sin(a2) * rx * 0.32;
      line(x, y - 8 * SC, nx, ny - 8 * SC, '#A87842', 2.5 * SC);
      line(x, y - 13 * SC, nx, ny - 13 * SC, '#A87842', 2.5 * SC);
    }
  }
}
function stonePath(points) {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 22));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const x = a[0] + (b[0] - a[0]) * t + Math.sin(i * 7 + k * 3) * 3 * SC;
      const y = a[1] + (b[1] - a[1]) * t + Math.cos(i * 5 + k * 4) * 2 * SC;
      ellipse(x, y, 9 * SC, 4.5 * SC, '#E4DAC0', '#BCAC8A', 1);
    }
  }
}
function flowerBed(x, y, w, h) {
  w *= SC; h *= SC;
  rr(x - w / 2, y - h / 2, w, h, 4 * SC, '#A87842', '#7A5230', 2 * SC);
  rr(x - w / 2 + 3 * SC, y - h / 2 + 3 * SC, w - 6 * SC, h - 6 * SC, 3 * SC, '#6E9E3E');
  for (let i = 0; i < Math.floor(w * h / 90 / SC); i++) {
    const fx = x - w / 2 + 8 * SC + (i * 13 * SC) % (w - 16 * SC);
    const fy = y - h / 2 + 8 * SC + (Math.floor(i / (w - 16 * SC)) * 13 * SC) % (h - 14 * SC);
    flower(fx, fy, ['#FFE066', '#FF9EB5', '#FFFFFF', '#FF7A5C'][i % 4]);
  }
}

/* ============ 地面 ============ */
const WW = 2000, WH = 1200;
function drawGround({ showDecor = true, showPatches = false } = {}) {
  rr(0, 0, WW, WH, 40, '#6FAE3F');
  // v0.42：地面明暗色块斑块在等距投影后呈现为斜边色块（截图中红框标注处），
  // 默认清理；保留绘制代码与开关，后续若要恢复草地层次把 SCENE_SHOW.groundPatches 置 true。
  if (showPatches) {
    const patches = [
      [180, 180, 220, 120, '#79BB48'], [900, 140, 260, 150, '#66A638'], [1500, 200, 300, 160, '#79BB48'],
      [120, 720, 260, 180, '#66A638'], [760, 760, 300, 180, '#79BB48'], [1420, 780, 320, 190, '#66A638'],
      [520, 430, 200, 140, '#74B844'], [1180, 470, 240, 150, '#6AA83A'],
    ];
    for (const [x, y, w, h, c] of patches) { ctx.save(); ctx.globalAlpha = 0.55; rr(x, y, w, h, 40, c); ctx.restore(); }
  }
  ctx.globalAlpha = 0.35; rr(0, 0, WW, WH, 40, null, '#4E8C2A', 10); ctx.globalAlpha = 1;
  // 草点/花：伪随机固定种子；数量 320（定稿出图为 520，游戏每帧渲染故适度降低）
  // v0.29：场景精简阶段默认关闭，后续需要恢复地面纹理时把 SCENE_SHOW.groundDecor 置 true。
  if (!showDecor) return;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 320; i++) {
    const x = rnd() * WW, y = rnd() * WH;
    if (x > 1380 && x < 1900 && y > 150 && y < 480) continue;
    if (x > 1350 && x < 1880 && y > 560 && y < 780) continue;
    if (rnd() > 0.86) flower(x, y, ['#FFE066', '#FF9EB5', '#FFFFFF', '#FFD15C'][Math.floor(rnd() * 4)]);
    else grassTuft(x, y, 'rgba(80,145,45,0.45)', 0.8 + rnd() * 0.5);
  }
}

/** 定稿图坐标 → 世界坐标的统一平移量（初始视口左上角映射为世界原点） */
function artOrigin() {
  const world = getGameConfig().world;
  return { ox: world.viewOriginX ?? 667, oy: world.viewOriginY ?? 384 };
}

/* ============ v0.25 图层拆分 ============
 * 背景图层：大平地 + T 形道路 + 石径 + 贴地水体 + 地面草花纹理。
 *           永远最先绘制，不参与深度排序。
 * 场景物件：树 / 主屋 / 围栏 / 动物 / 田地 / 仓储建筑等有体积的物件。
 *           每件以「地面锚点的世界 y」为深度，由 RenderSystem 统一按坐标排序绘制，
 *           保证 y 小的在远处先画、y 大的在近处后画（画家算法）。
 */

/** 绘制背景图层（世界坐标层，由调用方负责相机变换） */
export function drawSceneBackground(c) {
  ctx = c;
  const { ox, oy } = artOrigin();
  ctx.save();
  ctx.translate(-ox, -oy);

  drawGround({ showDecor: SCENE_SHOW.groundDecor, showPatches: SCENE_SHOW.groundPatches });

  // ---- 斜 45° T 形道路（全图仅此一条）----
  // v0.34：道路是固定背景，以玩家截图里的道路为唯一参照重新标定。
  // 定稿图坐标整体平移 (-114,-133)：世界主路 y=0.5x+433.5，支路 y=-0.5x+233.5。
  // 建筑/田格世界坐标与开局相机保持不变，因此屏幕上的建筑位置不动，只有道路归位。
  // v0.30：道路/石径已还原显示（v0.29 精简阶段曾隐藏）。
  if (SCENE_SHOW.road) {
    dirtRoad([[-134, 417], [286, 627], [686, 827], [1086, 1027], [1166, 1067]], 40);
    dirtRoad([[406, 748], [646, 628], [847, 527]], 42);
    stonePath([[831, 539], [847, 527]]);
  }

  // 贴地水面（湖 + 溪流）：本身没有体积，作为地面的一部分先画；
  // 木桥 / 码头是场景物件，排序后会正确盖在水面之上。
  if (SCENE_SHOW.water) {
    pond(1620, 330, 190, 86);
    stream(1620, 416, 1540, 650, 16);
    stream(1540, 650, 1600, 860, 14);
  }

  // 地面散草与小花属于地面纹理，不遮挡任何物件
  if (SCENE_SHOW.groundDecor) {
    for (const [gx, gy] of [[900, 620], [1080, 620], [940, 700], [1060, 700]]) grassTuft(gx, gy, 'rgba(90,150,50,0.6)', 1.2);
    flower(1080, 1080, '#FFE066'); flower(1110, 1090, '#FF9EB5');
  }

  ctx.restore();
}

/**
 * 收集全部定稿美术场景物件，按世界坐标深度升序返回。
 * @param {number} t 动画时钟（秒），驱动风车叶片
 * @returns {Array<{depth:number, draw:(c:CanvasRenderingContext2D)=>void}>}
 */
export function getSceneArtObjects(t = 0) {
  const { ox, oy } = artOrigin();
  const list = [];
  // 定稿图 y → 世界 y；draw 时自行平移，调用方只需在相机变换下直接执行
  // v0.32：可带 key，RenderSystem 据此把住房让位给可重摆版本；v0.35 起不再让位。
  const push = (anchorY, fn, key = null) => {
    list.push({
      depth: anchorY - oy,
      key,
      draw: (c) => {
        ctx = c;
        c.save();
        c.translate(-ox, -oy);
        fn();
        c.restore();
      },
    });
  };
  // v0.29：除玩家住房外的定稿装饰先隐藏（代码保留，开关恢复即可再布置）
  const add = (anchorY, fn) => { if (SCENE_SHOW.artOther) push(anchorY, fn); };
  const addHouse = (anchorY, fn) => { if (SCENE_SHOW.artHouse) push(anchorY, fn, 'house'); };

  // ================= 核心农场（初始视口 · 玩家第一屏）=================
  // 主屋静态锚点跟随 layout.sceneProps.house（v0.33 起为玩家当前布局的默认值），
  // 与可重摆版本共用同一份配置；玩法地块由 RenderSystem 单独绘制，不在此处画装饰农田。
  const houseProp = getGameConfig().layout.sceneProps?.house || { cx: 333, cy: 216 };
  const houseAx = houseProp.cx + ox, houseAy = houseProp.cy + oy;
  add(470, () => redTree(880, 470, 1.0));
  add(480, () => redTree(1090, 480, 0.95));
  add(420, () => tree(800, 420, 0.8, '#F5A623'));
  add(450, () => tree(1170, 450, 0.8));
  addHouse(houseAy, () => playerHouse(houseAx, houseAy, 1.12)); // v0.29 白名单：玩家住房
  add(790, () => flowerBed(920, 790, 64, 30));
  add(790, () => flowerBed(1040, 790, 60, 28));
  add(730, () => woodFenceArc(1000, 730, 190));
  add(660, () => hayBale(880, 660, 0.85));
  add(660, () => hayBale(1100, 660, 0.85));
  add(840, () => well(1010, 840, 0.9));
  add(800, () => bush(940, 800, 0.8));
  add(800, () => bush(1075, 800, 0.8));

  // ---- 核心农田周边（田块本体由玩法地块接管）----
  add(540, () => silo(620, 540, 0.85));
  add(560, () => redTree(590, 560, 0.85));
  add(640, () => tree(610, 640, 0.75));
  add(610, () => flowerBed(880, 610, 56, 26));
  add(640, () => hayBale(650, 640, 0.75));
  add(760, () => well(620, 760, 0.85));
  add(840, () => bush(640, 840, 0.8));

  // ---- 左上外围：果园蜂场 ----
  add(290, () => redTree(560, 290, 0.95));
  add(270, () => redTree(680, 270, 1));
  add(300, () => tree(780, 300, 0.95, '#F5A623'));
  add(390, () => tree(700, 390, 0.85, '#E8604C'));
  add(360, () => redTree(820, 360, 0.9));
  add(450, () => beehive(600, 450, 0.9));
  add(458, () => beehive(640, 458, 0.8));
  add(250, () => windmill(830, 250, t * 0.4));
  add(420, () => bush(580, 420, 0.9));
  add(430, () => bush(760, 430, 0.85));

  // ---- 右上：湖区 + 木桥 + 码头（水面已在背景层）----
  add(350, () => bridge(1620, 350, 1));
  add(250, () => redTree(1460, 250, 0.9));
  add(260, () => tree(1840, 260, 0.95));
  add(340, () => redTree(1900, 340, 0.85));
  add(420, () => bush(1480, 420, 0.9));
  add(430, () => bush(1800, 430, 0.85));
  add(360, () => {
    rr(1740, 350, 90 * SC, 16 * SC, 3 * SC, '#B9884F', '#7A5230', 1.5 * SC);
    for (const px of [1750, 1780, 1810]) line(px, 366, px, 366 + 16 * SC, '#8B5A2B', 3 * SC);
  });

  // ---- 左下：围栏畜牧区（牲畜棚入口由 RenderSystem 绘制，此处只画围栏与动物）----
  add(880, () => fencedPen(400, 880, 190, 74, [
    { fn: cow, x: 340, y: 880 }, { fn: cow, x: 450, y: 900 },
    { fn: sheep, x: 390, y: 930 }, { fn: sheep, x: 480, y: 940 },
    { fn: chicken, x: 320, y: 930 }, { fn: chicken, x: 420, y: 960 },
  ]));
  add(940, () => hayBale(110, 940, 1));
  add(955, () => hayBale(150, 955, 0.8));
  add(760, () => redTree(70, 760, 0.85));
  add(880, () => bush(600, 880, 0.9));
  add(1040, () => fencedPen(200, 1040, 110, 44, [
    { fn: chicken, x: 170, y: 1045 }, { fn: chicken, x: 220, y: 1052 }, { fn: chicken, x: 250, y: 1038 },
  ]));

  // ---- 视口下部：二号田 + 菜畦（横路之下）----
  add(1050, () => field(800, 1050, 4, 3, [1, 2, 1, 2, 0, 2, 1, 2, 1, 2, 1, 0]));
  add(1010, () => {
    for (let col = 0; col < 3; col++) {
      const dx = 680 + col * 54 * SC;
      diamond(dx, 1010, 26 * SC, 13 * SC, '#8B6238', '#5B3E22', 1.5 * SC);
      for (const sx of [-12, 0, 12]) {
        ctx.strokeStyle = '#C9D94F'; ctx.lineWidth = 2.5 * SC;
        ctx.beginPath(); ctx.moveTo(dx + sx * SC, 1010 + 2 * SC); ctx.lineTo(dx + sx * SC - 2 * SC, 1010 - 10 * SC); ctx.stroke();
        circle(dx + sx * SC - 2 * SC, 1010 - 12 * SC, 3 * SC, '#D9E85F');
      }
    }
  });
  add(1080, () => tree(560, 1080, 0.9));

  // ---- 中下：灌溉水井 ----
  add(980, () => well(1220, 980, 1));
  add(760, () => redTree(1300, 760, 0.9));

  // ---- 右下：仓储加工聚落 + 花圃 ----
  add(900, () => silo(1400, 900, 0.85));
  add(900, () => barn(1540, 900));
  add(920, () => workshop(1700, 920));
  add(900, () => orderBoard(1840, 900));
  add(1080, () => livestock(1780, 1080));
  add(1100, () => flowerBed(1560, 1100, 120, 50));
  add(1100, () => fence(1450, 1100, 4, 24, 0.7));
  add(900, () => rock(1920, 900, 0.9));
  add(1020, () => rock(1380, 1020, 0.8));
  add(700, () => redTree(1940, 700, 0.9));
  add(740, () => bush(1420, 740, 0.9));

  // ---- 溪流两岸（水面已在背景层）----
  add(700, () => bush(1520, 700, 0.8));
  add(800, () => bush(1640, 800, 0.75));
  add(760, () => rock(1560, 760, 0.8));

  // 稳定排序：同深度保持添加顺序（即定稿美术稿的原有叠放次序）
  return list.sort((a, b) => a.depth - b.depth);
}

/**
 * 兼容旧调用：背景 + 排序后的场景物件一次画完。
 * RenderSystem 使用拆开的 drawSceneBackground + getSceneArtObjects，
 * 以便把玩法地块 / 商店建筑 / 入口建筑一起纳入同一个深度队列。
 */
export function drawSceneArt(c, t = 0) {
  drawSceneBackground(c);
  for (const obj of getSceneArtObjects(t)) obj.draw(c);
}

/**
 * v0.22：绘制尚未清理的树/石障碍（世界坐标层，由 RenderSystem 在相机变换后调用）。
 * tree/rock 本就按传入锚点绘制，这里直接复用，保证与场景背景画风一致。
 */
export function drawClearableObstacles(c, obstacles) {
  ctx = c;
  for (const o of obstacles) {
    const s = o.scale || 1;
    if (o.kind === 'tree') tree(o.cx, o.cy, s, null);
    else if (o.kind === 'rock') rock(o.cx, o.cy, s);
    else if (o.kind === 'swamp') swamp(o.cx, o.cy, s);
    else if (o.kind === 'bigTree') bigTree(o.cx, o.cy, s);
    else if (o.kind === 'bigRock') bigRock(o.cx, o.cy, s);
  }
}

/* ============ 供 RenderSystem 绘制功能入口的等距建筑（美术图坐标） ============ */
/** 与 drawSceneArt 共用同一原点平移，保证入口建筑与场景其余部分对齐 */
function withArtOrigin(c, fn) {
  ctx = c;
  const world = getGameConfig().world;
  ctx.save();
  ctx.translate(-(world.viewOriginX ?? 667), -(world.viewOriginY ?? 384));
  fn();
  ctx.restore();
}
/** v0.32：可重摆住房入口，锚点与静态美术完全一致（定稿 1000,600） */
export function drawArtHouse(c, cx, baseY) { withArtOrigin(c, () => playerHouse(cx, baseY, 1.12)); }
export function drawArtBarn(c, cx, baseY) { withArtOrigin(c, () => barn(cx, baseY)); }
export function drawArtGranary(c, cx, baseY) { withArtOrigin(c, () => granary(cx, baseY)); }
export function drawArtWorkshop(c, cx, baseY) { withArtOrigin(c, () => workshop(cx, baseY)); }
export function drawArtFeedMill(c, cx, baseY) { withArtOrigin(c, () => feedMill(cx, baseY)); }
export function drawArtOrderBoard(c, cx, baseY) { withArtOrigin(c, () => orderBoard(cx, baseY)); }
export function drawArtLiveStock(c, cx, baseY) { withArtOrigin(c, () => livestock(cx, baseY)); }

/* ============ v0.46：玩家养殖围栏（多动物实例 + 阶段动画） ============ */

/** 个体在围栏内的当前偏移（定稿美术坐标，未乘 SC）；渲染与命中热区共用，避免缩放错位 */
export function penAnimalOffset(a, t = 0) {
  const dx = (a.homeU + 0.16 * Math.sin(t * (a.speed || 1) + (a.phase || 0))) * 58;
  const dy = (a.homeV + 0.12 * Math.cos(t * (a.speed || 1) * 0.7 + (a.phase || 0))) * 24;
  return { dx, dy };
}

/** 拖拽动作能否作用在该阶段的动物上（与 GameState.canActOn 口径一致） */
function penTargetable(action, stage) {
  if (action === 'feed') return stage === 'move' || stage === 'resting';
  if (action === 'collect') return stage === 'nesting';
  return false;
}

/**
 * 玩家从商店买下的围栏：等距草地 + 木栅 + 多只动物。
 * move/producing 走动，nesting 蹲下并带蛋，resting 压扁身体趴窝；
 * dragAction 存在时给「可执行该操作」的个体加高亮圈。
 */
/** 只画围栏的一条边（木桩 + 两道横杆），用于把前后栅栏拆开做遮挡 */
function penFenceEdge(a, b) {
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
    poly([[px - 2.5 * SC, py + 2 * SC], [px + 2.5 * SC, py + 2 * SC],
      [px + 2.5 * SC, py - 13 * SC], [px, py - 17 * SC], [px - 2.5 * SC, py - 13 * SC]],
    '#C99A60', '#8B5A2B', 1);
    if (i < 6) {
      const nx = a[0] + (b[0] - a[0]) * (i + 1) / 6, ny = a[1] + (b[1] - a[1]) * (i + 1) / 6;
      line(px, py - 8 * SC, nx, ny - 8 * SC, '#A87842', 2.5 * SC);
      line(px, py - 14 * SC, nx, ny - 14 * SC, '#A87842', 2.5 * SC);
    }
  }
}

function playerPen(cx, gy, shopId, animals, t, dragAction) {
  const w = 66, d = 29;
  diamond(cx, gy + 3 * SC, w, d, 'rgba(32,51,15,0.16)');
  diamond(cx, gy, w, d, '#93CE5B', '#6FAE3F', 2 * SC);
  const corners = [[cx, gy - d], [cx + w, gy], [cx, gy + d], [cx - w, gy]];
  // 后侧两条边先画，动物夹在前后栅栏之间（旧版整圈栅栏会盖住个体）
  penFenceEdge(corners[3], corners[0]);
  penFenceEdge(corners[0], corners[1]);

  const drawAnimal = shopId === 'cow' ? cow : shopId === 'sheep' ? sheep : chicken;
  const list = [...animals].sort((a, b) => a.homeV - b.homeV);
  for (const a of list) {
    const { dx, dy } = penAnimalOffset(a, t);
    const x = cx + dx, y = gy + dy;
    ctx.save();
    // 围栏内个体放大一点，缩放到手机屏也能一眼分辨
    ctx.translate(x, y); ctx.scale(1.28, 1.28); ctx.translate(-x, -y);
    if (a.stage === 'resting') {
      // 趴窝：整体压扁（含影子），与站立的鸡一眼可分
      ctx.translate(x, y); ctx.scale(1, 0.66); ctx.translate(-x, -y);
    }
    drawAnimal(x, y + (a.stage === 'nesting' ? 2 : 0));
    ctx.restore();
    if (a.stage === 'nesting') {
      // 蹲下身旁的鸡蛋
      ellipse(x + 9, y - 6, 3.6, 4.8, '#FFFDF2', '#C9A24A', 1);
    } else if (a.stage === 'resting') {
      circle(x + 9, y - 13, 2.4, '#F5C542');
    }
    if (dragAction && penTargetable(dragAction, a.stage)) {
      ellipse(x, y + 1, 14, 8, null, dragAction === 'feed' ? '#3D9BE0' : '#4FA83C', 2);
    }
  }
  // 前侧两条边盖住动物下半身，形成围栏遮挡关系
  penFenceEdge(corners[1], corners[2]);
  penFenceEdge(corners[2], corners[3]);
}

/** RenderSystem 绘制围栏入口（art 坐标 → 世界坐标由 withArtOrigin 完成） */
export function drawArtPen(c, cx, baseY, shopId, animals, t, dragAction) {
  withArtOrigin(c, () => playerPen(cx, baseY, shopId, animals || [], t || 0, dragAction || null));
}

/* ============ v0.7 新增：商店推车 / 种植块 / 装饰建筑 ============ */

/** v0.85：商店推车——改为以住房为基准的斜45°等距柜台（菱形台面 + 双侧面 + 双坡条纹篷） */
function shopCart(cx, gy) {
  ctx.save(); ctx.translate(cx, gy);
  const hw = 34, hh = 15, h = 26;
  ellipse(3, 4, hw * 1.15, hh * 1.1, 'rgba(32,51,15,0.22)');
  // 车轮（挂在下沿两侧）
  for (const wx of [-hw * 0.55, hw * 0.55]) {
    circle(wx, 6, 7, '#6E4420', '#4A2F14', 1.6);
    circle(wx, 6, 2.6, '#C99A60');
  }
  // 柜台：等距菱形台面 + 左右厚度侧面
  poly([[-hw, 0], [0, hh], [0, hh + h], [-hw, h]], '#A8743C', '#7A5230', 1.6);
  poly([[0, hh], [hw, 0], [hw, h], [0, hh + h]], '#8E5F30', '#7A5230', 1.6);
  diamond(0, 0, hw, hh, '#C9975A', '#7A5230', 2);
  // 支撑柱（等距落点）
  line(-hw * 0.62, -2, -hw * 0.62, -42, '#8B5A2B', 4);
  line(hw * 0.62, -2, hw * 0.62, -42, '#8B5A2B', 4);
  // 双坡条纹篷：左坡 + 右坡，沿等距两面上色
  const rh = 22;
  const A = [0, -hh - 42], B = [hw + 4, -42], C = [0, hh - 42], D = [-hw - 4, -42];
  const seg = 4;
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, t1 = (i + 1) / seg;
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    // 左坡 A-D-C：等距分条
    const la0 = lerp(A, D, t0), la1 = lerp(A, D, t1);
    const lc0 = lerp([0, A[1] - rh], C, t0), lc1 = lerp([0, A[1] - rh], C, t1);
    poly([la0, la1, lc1, lc0], i % 2 ? '#FFF3DC' : '#E8604C', '#A85038', 1);
    // 右坡 A-B-C
    const rb0 = lerp(A, B, t1), rb1 = lerp(A, B, t0);
    const rc0 = lerp([0, A[1] - rh], C, t1), rc1 = lerp([0, A[1] - rh], C, t0);
    poly([rb0, rb1, rc1, rc0], i % 2 ? '#F3E4C8' : '#C94E3E', '#A85038', 1);
  }
  line(0, A[1] - rh, C[0], C[1], '#7A3A28', 2);
  // 台面商品：金币 / 麦穗 / 花（落在菱形台面上）
  circle(-14, 2, 5, '#F5C542', '#B88A28', 1);
  circle(0, 6, 5, '#A8D06A', '#6BA838', 1);
  circle(14, 2, 5, '#FF9EB5', '#C0503A', 1);
  ctx.restore();
}

/** 种植块：小型等距田块 + 三排幼苗，作为「养殖建筑」的场景形态 */
function plotPatch(cx, gy) {
  ctx.save(); ctx.translate(cx, gy);
  ellipse(2, 3, 42, 14, 'rgba(32,51,15,0.18)');
  // 土块侧壁
  poly([[-40, 0], [0, 20], [0, 29], [-40, 9]], '#5A3818', '#4A2F14', 1);
  poly([[0, 20], [40, 0], [40, 9], [0, 29]], '#6A4320', '#4A2F14', 1);
  diamond(0, 0, 40, 20, '#8B6238', '#5B3E22', 2);
  // 三排幼苗
  for (const row of [-1, 0, 1]) {
    for (const col of [-1, 0, 1]) {
      const x = col * 17 - row * 6, y = row * 9;
      ctx.strokeStyle = '#6DBE42'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(x, y + 2); ctx.lineTo(x - 2, y - 8); ctx.stroke();
      circle(x - 2, y - 9, 3, col === 0 ? '#8FD34F' : '#A8D06A');
    }
  }
  ctx.restore();
}

/** 装饰建筑：复用定稿花坛/灌木/树木画法，按商店 art 变体分发 */
function decoration(cx, gy, variant) {
  if (variant === 'tree') { tree(cx, gy, 0.9, null); return; }
  if (variant === 'bush') { bush(cx, gy, 1.1); return; }
  if (variant === 'fountain') {
    ellipse(cx, gy + 2, 34, 10, 'rgba(32,51,15,0.20)');
    circle(cx, gy - 8, 24, '#B8D8E8', '#6E9CB4', 2);
    circle(cx, gy - 10, 17, '#8FD3F0', '#5A9FC0', 1.5);
    circle(cx, gy - 24, 7, '#CDEBF7', '#6E9CB4', 1.5);
    ctx.fillStyle = '#EAF7FF';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('💧', cx, gy - 26);
    return;
  }
  if (variant === 'statue') {
    ellipse(cx, gy + 2, 26, 8, 'rgba(32,51,15,0.20)');
    rr(cx - 16, gy - 12, 32, 12, 3, '#D8D2C4', '#9C8E78', 2);
    rr(cx - 6, gy - 48, 12, 36, 4, '#E8E2D4', '#9C8E78', 2);
    circle(cx, gy - 54, 11, '#F0EAD8', '#9C8E78', 2);
    ctx.fillStyle = '#8B5A2B';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🏅', cx, gy - 54);
    return;
  }
  if (variant === 'landmark') {
    ellipse(cx, gy + 3, 42, 12, 'rgba(32,51,15,0.22)');
    rr(cx - 30, gy - 70, 60, 70, 4, '#E8D6A8', '#A88A52', 2.5);
    poly([[cx - 38, gy - 70], [cx, gy - 104], [cx + 38, gy - 70]], '#B85C48', '#7C3C30', 2);
    rr(cx - 8, gy - 48, 16, 48, 2, '#8B5A2B', '#5E3C1E', 2);
    circle(cx, gy - 82, 9, '#FFD86A', '#B88A28', 2);
    ctx.fillStyle = '#8B5A2B';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('★', cx, gy - 82);
    return;
  }
  flowerBed(cx, gy - 4, 62, 28);
}

/** v0.85 玩家默认摊位：以住房为基准的斜45°等距柜台（绿白篷 + 菱形台面 + 商品筐 + 「摊」字招牌） */
function stall(cx, gy) {
  ctx.save(); ctx.translate(cx, gy);
  const hw = 36, hh = 16, h = 28;
  ellipse(3, 4, hw * 1.15, hh * 1.1, 'rgba(32,51,15,0.22)');
  // 柜台：等距菱形台面 + 左右厚度侧面
  poly([[-hw, 0], [0, hh], [0, hh + h], [-hw, h]], '#A8743C', '#7A5230', 1.6);
  poly([[0, hh], [hw, 0], [hw, h], [0, hh + h]], '#8E5F30', '#7A5230', 1.6);
  diamond(0, 0, hw, hh, '#C9975A', '#7A5230', 2);
  // 支撑柱（等距落点）
  line(-hw * 0.62, -2, -hw * 0.62, -44, '#8B5A2B', 4);
  line(hw * 0.62, -2, hw * 0.62, -44, '#8B5A2B', 4);
  // 双坡条纹篷：绿白，与商店推车同一等距口径
  const rh = 22;
  const A = [0, -hh - 44], B = [hw + 4, -44], C = [0, hh - 44], D = [-hw - 4, -44];
  const seg = 4;
  for (let i = 0; i < seg; i++) {
    const t0 = i / seg, t1 = (i + 1) / seg;
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const la0 = lerp(A, D, t0), la1 = lerp(A, D, t1);
    const lc0 = lerp([0, A[1] - rh], C, t0), lc1 = lerp([0, A[1] - rh], C, t1);
    poly([la0, la1, lc1, lc0], i % 2 ? '#FFF3DC' : '#4E9E68', '#356B48', 1);
    const rb0 = lerp(A, B, t1), rb1 = lerp(A, B, t0);
    const rc0 = lerp([0, A[1] - rh], C, t1), rc1 = lerp([0, A[1] - rh], C, t0);
    poly([rb0, rb1, rc1, rc0], i % 2 ? '#F3E4C8' : '#3E8E5B', '#356B48', 1);
  }
  line(0, A[1] - rh, C[0], C[1], '#2A6240', 2);
  // 商品筐：麦穗 / 鸡蛋 / 面包（落在菱形台面上）
  circle(-16, 2, 6, '#F5C542', '#B88A28', 1.5);
  circle(0, 6, 6, '#FFF3D6', '#C99A60', 1.5);
  circle(16, 2, 6, '#D9A05B', '#8B5A2B', 1.5);
  // 小招牌（等距顶棚上方）
  rr(-15, A[1] - rh - 20, 30, 16, 4, '#FFF4DC', '#8B5A2B', 1.5);
  ctx.fillStyle = '#8B5A2B';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('摊', 0, A[1] - rh - 12);
  ctx.restore();
}
export function drawArtStall(c, cx, baseY) { withArtOrigin(c, () => stall(cx, baseY)); }

export function drawArtShop(c, cx, baseY) { withArtOrigin(c, () => shopCart(cx, baseY)); }
export function drawArtPlot(c, cx, baseY) { withArtOrigin(c, () => plotPatch(cx, baseY)); }
export function drawArtDecoration(c, cx, baseY, variant = 'flowerbed') {
  withArtOrigin(c, () => decoration(cx, baseY, variant));
}

/** 按商店条目的 art 字段绘制对应场景形态（预览与落成共用同一入口） */
export function drawArtShopItem(c, shopId, cx, baseY) {
  const item = shopId === 'plot' ? { art: 'plot' }
    : shopId === 'workshop' ? { art: 'workshop' }
      : shopId === 'feedmill' ? { art: 'feedmill' }
        : shopId === 'chicken' || shopId === 'cow' || shopId === 'sheep' ? { art: 'livestock' }
          : { art: shopId };
  if (item.art === 'plot') drawArtPlot(c, cx, baseY);
  else if (item.art === 'workshop') drawArtWorkshop(c, cx, baseY);
  else if (item.art === 'feedmill') drawArtFeedMill(c, cx, baseY);
  else if (item.art === 'livestock') drawArtLiveStock(c, cx, baseY);
  else if (['flowerbed', 'tree', 'bush', 'fountain', 'statue', 'landmark'].includes(item.art)) {
    drawArtDecoration(c, cx, baseY, item.art);
  }
}

/**
 * v0.82：功能建筑美术（邮报亭 / 6 渠道建筑 / 繁华钟楼 / 成就馆 / 图鉴馆）。
 * 统一 2.5D 小屋骨架 + 按 art 区分的特征件；未解锁态灰暗 + 锁标，解锁态彩色 + 运转光点。
 * @param {CanvasRenderingContext2D} c 画布上下文
 * @param {number} cx 定稿图坐标 X（调用方传 ax(b.cx)）
 * @param {number} baseY 底边锚点（调用方传 ay(b.cy + 16)）
 * @param {object} def FEATURE_BUILDINGS 单项
 * @param {boolean} unlocked 是否解锁
 * @param {number} t 动画时间（秒）
 */
export function drawArtFeatureBuilding(c, cx, baseY, def, unlocked, t = 0) {
  withArtOrigin(c, () => {
    ctx.save();
    ctx.translate(cx, baseY);
    ctx.scale(0.5, 0.5);
    const body = unlocked ? def.color : '#A8A197';
    const roof = unlocked ? def.roof : '#8C867B';
    const edge = unlocked ? '#6E4E28' : '#777066';

    // v0.85：以住房为基准的斜45°等距骨架——菱形地台 + 左右明暗两面 + 双坡屋顶。
    // 与 playerHouse / isoBuilding 完全同一套投影语言，消除功能建筑的正面平视违和。
    const hw = 38, hh = 16, h = 46, rh = 20;
    ellipse(4, 6, hw * 1.25, hh * 1.05, 'rgba(32,51,15,0.22)');
    // 地台（等距菱形 + 厚度侧面）
    poly([[-hw, 0], [0, hh], [0, hh + 7], [-hw, 7]], '#B49A6C', '#8A7048', 1.5);
    poly([[0, hh], [hw, 0], [hw, 7], [0, hh + 7]], '#9C8258', '#8A7048', 1.5);
    diamond(0, 0, hw, hh, '#E8D8B0', edge, 1.5);
    // 两面墙：左亮右暗（住房同款）
    poly([[-hw, 0], [0, hh], [0, hh - h], [-hw, -h]], body, edge, 1.8);
    poly([[0, hh], [hw, 0], [hw, -h], [0, hh - h]], unlocked ? shade(body, -22) : '#9C968C', edge, 1.8);
    // 双坡屋顶（住房同款四面坡）
    const A = [0, -hh - h], B = [hw, -h], C = [0, hh - h], D = [-hw, -h];
    const A2 = [0, -hh - h - rh], C2 = [0, hh - h - rh];
    poly([A2, D, C, C2], roof, edge, 1.8);
    poly([A2, B, C, C2], unlocked ? shade(roof, -20) : '#7E7970', edge, 1.8);
    line(A2[0], A2[1], C2[0], C2[1], edge, 2);

    // 门与窗（贴合左墙等距面）
    poly([[-hw * 0.62, -h * 0.06], [-hw * 0.16, hh * 0.22], [-hw * 0.16, hh * 0.22 - 26], [-hw * 0.62, -h * 0.06 - 26]],
      unlocked ? '#F6E7C8' : '#CEC8BD', edge, 1.5);
    circle(-hw * 0.34, hh * 0.08 - 14, 5, '#BFE6F2', edge, 1.2);
    circle(hw * 0.42, -h * 0.34, 5, '#BFE6F2', edge, 1.2);

    // 招牌：统一图标，玩家一眼识别功能
    rr(-19, -76, 38, 20, 6, unlocked ? '#FFF8E6' : '#DED8CD', edge, 1.5);
    ctx.font = 'bold 17px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = unlocked ? '#5C4322' : '#8A8378';
    ctx.fillText(def.icon, 0, -66);

    // 特征件：不同渠道/建筑有不同轮廓
    if (def.art === 'cart') {
      circle(-24, -3, 9, '#5B4632', '#2F2519', 2);
      circle(24, -3, 9, '#5B4632', '#2F2519', 2);
      rr(-30, -50, 60, 9, 3, '#EAD3A8', edge, 1.5);
    } else if (def.art === 'tent') {
      rr(-34, -50, 68, 8, 3, '#F3D9B4', edge, 1.5);
      poly([[-30, -50], [-15, -70], [0, -50]], '#E8655B', edge, 1);
      poly([[0, -50], [15, -70], [30, -50]], '#F3D9B4', edge, 1);
    } else if (def.art === 'shelf') {
      for (const sy of [-38, -22, -8]) {
        rr(-26, sy, 52, 5, 2, '#7C5A38', edge, 1);
        for (const sx of [-18, 0, 18]) circle(sx, sy - 5, 4, unlocked ? '#F0C46A' : '#BCB5A8', edge, 1);
      }
    } else if (def.art === 'desk') {
      rr(-30, -26, 60, 7, 2, '#8B5A2B', edge, 1.5);
      rr(-8, -40, 17, 13, 2, '#FFFDF4', edge, 1);
      ctx.font = 'bold 10px sans-serif';
      ctx.fillStyle = '#C0503A';
      ctx.fillText('✓', 0, -33);
    } else if (def.art === 'auction') {
      rr(-32, -44, 7, 44, 2, '#E8D6A8', edge, 1.5);
      rr(25, -44, 7, 44, 2, '#E8D6A8', edge, 1.5);
      rr(-32, -50, 64, 7, 2, '#B9905C', edge, 1.5);
      ctx.font = 'bold 18px sans-serif';
      ctx.fillStyle = '#8B5A2B';
      ctx.fillText('🔨', 0, -20);
    } else if (def.art === 'factory') {
      rr(12, -86, 14, 34, 2, '#8C8377', edge, 1.5);
      for (let i = 0; i < 3; i++) {
        const oy = -90 - i * 10 - Math.sin(t * 1.6 + i) * 3;
        circle(19 + Math.sin(t + i) * 3, oy, 5 + i, 'rgba(220,220,214,0.55)');
      }
    } else if (def.art === 'tower') {
      rr(-16, -104, 32, 52, 4, body, edge, 2);
      poly([[-22, -104], [0, -126], [22, -104]], roof, edge, 2);
      circle(0, -82, 11, '#FFF6DE', edge, 1.5);
      ctx.strokeStyle = '#8B5A2B';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -82); ctx.lineTo(0, -89);
      ctx.moveTo(0, -82); ctx.lineTo(5, -79);
      ctx.stroke();
    } else if (def.art === 'hall') {
      poly([[-36, -84], [0, -104], [36, -84]], '#E8D6A8', edge, 2);
      rr(-30, -84, 60, 6, 2, '#C9A86A', edge, 1.5);
      ctx.font = 'bold 20px sans-serif';
      ctx.fillStyle = '#C98A28';
      ctx.fillText('🏅', 0, -18);
    } else if (def.art === 'library') {
      for (let i = 0; i < 5; i++) {
        rr(-26 + i * 11, -34 - (i % 2) * 5, 9, 22 + (i % 2) * 5, 2,
          ['#C0503A', '#E0B96A', '#5BA838', '#3E8ECC', '#8B5A2B'][i], edge, 1);
      }
    } else if (def.art === 'kiosk') {
      rr(-30, -50, 60, 8, 2, '#8A5223', edge, 1.5);
      rr(-20, -42, 40, 26, 2, '#FFFDF4', edge, 1);
      for (let i = 0; i < 3; i++) rr(-16 + i * 12, -38, 9, 18, 1, '#D9D2C4', edge, 1);
    }

    // 解锁态：屋顶运转光点；未解锁态：灰罩 + 锁
    if (unlocked) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + cx * 0.05);
      circle(0, -90, 4 + pulse * 2, `rgba(255,230,130,${0.45 + pulse * 0.35})`);
      circle(0, -90, 2, '#FFF8E6');
    } else {
      ctx.globalAlpha = 0.42;
      rr(-34, -84, 68, 84, 6, '#6E6A62');
      ctx.globalAlpha = 1;
      ctx.font = 'bold 22px sans-serif';
      ctx.fillStyle = '#FFF6DE';
      ctx.fillText('🔒', 0, -16);
    }
    ctx.restore();
  });
}
