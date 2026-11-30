/**
 * 农场场景绘制工具（Hay Day 风格场景部件）
 *
 * 职责：把主界面呈现为完整的 2.5D 农场关卡环境——所有界面入口以场景中的
 * 实体部件呈现（谷仓=仓库、工坊=加工、订单板=订单、牲畜棚=牧场），
 * 四周分布果园、风车、溪流、菜畦、干草垛等环境内容。玩家角色已移除。
 *
 * 本模块只负责「画」，所有坐标均为「世界坐标」（设计像素，世界尺寸见
 * GAME.world），渲染层通过相机平移把世界映射到 400×720 视口；
 * 可点击部件的命中区与绘制位置由 GAME.layout.sceneProps 统一定义（见 configs.js），
 * 渲染与输入共用，避免两处硬编码不同步。
 */

import { fillRoundRect, strokeRoundRect, fillCircle, drawText, drawTextOutlined, fillDiamond } from './draw.js';

/** 绘制一棵卡通树（ Hay Day 圆润树冠 + 立体阴影 + 微摇曳） */
export function drawTree(ctx, x, groundY, scale = 1, t = 0) {
  ctx.save();
  ctx.translate(x, groundY);
  ctx.scale(scale, scale);
  const sway = Math.sin(t * 1.2 + x * 0.05) * 0.02;

  // 地面投影
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.beginPath();
  ctx.ellipse(2, 2, 26, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F';
  ctx.fill();
  ctx.restore();

  // 树干（梯形 + 高光）
  ctx.beginPath();
  ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.lineTo(4, -30); ctx.lineTo(-4, -30);
  ctx.closePath();
  ctx.fillStyle = '#8B5A2B'; ctx.fill();
  ctx.fillStyle = 'rgba(255,220,160,0.25)';
  ctx.fillRect(-3, -28, 3, 26);

  // 树冠：三簇圆润叶团（暗底 + 主色 + 高光）
  ctx.save();
  ctx.translate(0, -40);
  ctx.rotate(sway);
  const blobs = [[-12, 2, 17], [12, 2, 16], [0, -10, 20]];
  for (const [bx, by, r] of blobs) {
    fillCircle(ctx, bx, by + 3, r, '#4E8C2A');       // 暗面
    fillCircle(ctx, bx, by, r, '#6DBE42');            // 主色
    fillCircle(ctx, bx - r * 0.3, by - r * 0.35, r * 0.4, 'rgba(180,235,130,0.55)'); // 高光
  }
  ctx.restore();
  ctx.restore();
}

/** 绘制木栅栏段（沿水平线排列的立柱 + 横梁） */
export function drawFence(ctx, x, y, segments = 4, gap = 28, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  for (let i = 0; i <= segments; i++) {
    const px = i * gap;
    // 立柱（带尖顶）
    fillRoundRect(ctx, px - 3, -22, 6, 22, 2, '#B9884F');
    ctx.beginPath();
    ctx.moveTo(px - 3, -22); ctx.lineTo(px, -28); ctx.lineTo(px + 3, -22);
    ctx.closePath(); ctx.fillStyle = '#C99A60'; ctx.fill();
    fillCircle(ctx, px - 1, -18, 1, 'rgba(255,240,200,0.6)');
  }
  // 两根横梁
  fillRoundRect(ctx, -2, -18, segments * gap + 4, 4, 2, '#A87842');
  fillRoundRect(ctx, -2, -9, segments * gap + 4, 4, 2, '#A87842');
  ctx.restore();
}

/** 绘制池塘（椭圆水面 + 涟漪 + 岸边草） */
export function drawPond(ctx, x, y, rx = 46, ry = 20, t = 0) {
  // 岸边
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.beginPath(); ctx.ellipse(x, y + 3, rx + 6, ry + 5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#A8D06A'; ctx.fill();
  ctx.restore();
  // 水面渐变
  const g = ctx.createLinearGradient(x, y - ry, x, y + ry);
  g.addColorStop(0, '#7FD4E8'); g.addColorStop(1, '#3FA8C9');
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2; ctx.stroke();
  // 动态涟漪（半径须为正，Math.abs 防浮点误差导致负数触发 canvas 异常）
  const ripple = Math.abs((t * 8) % 18) + 1;
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.beginPath(); ctx.ellipse(x - rx * 0.2, y, ripple, Math.max(0.5, ripple * 0.4), 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#EAFBFF'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
  // 荷叶
  fillCircle(ctx, x + rx * 0.45, y - 2, 7, '#5FAA45');
  fillCircle(ctx, x + rx * 0.45 + 2, y - 3, 1.5, 'rgba(255,255,255,0.5)');
}

/** 绘制谷仓（仓库入口）：红顶木仓 + 白色 X 门 */
export function drawBarn(ctx, cx, baseY, scale = 1) {
  ctx.save();
  ctx.translate(cx, baseY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(2, 2, 40, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  // 仓体
  fillRoundRect(ctx, -36, -52, 72, 52, 4, '#C9503F');
  ctx.fillStyle = 'rgba(0,0,0,0.10)'; ctx.fillRect(14, -52, 22, 52);
  // 白色木纹竖条
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2;
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath(); ctx.moveTo(i * 14, -50); ctx.lineTo(i * 14, -2); ctx.stroke();
  }
  // 双开 X 门
  fillRoundRect(ctx, -16, -32, 32, 32, 2, '#F2E2C4');
  ctx.strokeStyle = '#B98A55'; ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-16, -32); ctx.lineTo(16, 0); ctx.moveTo(16, -32); ctx.lineTo(-16, 0);
  ctx.moveTo(0, -32); ctx.lineTo(0, 0);
  ctx.stroke();
  // 人字屋顶
  ctx.beginPath();
  ctx.moveTo(-42, -52); ctx.lineTo(0, -82); ctx.lineTo(42, -52);
  ctx.lineTo(34, -52); ctx.lineTo(0, -74); ctx.lineTo(-34, -52);
  ctx.closePath(); ctx.fillStyle = '#8E3529'; ctx.fill();
  // 阁楼小窗
  fillCircle(ctx, 0, -62, 6, '#F2E2C4');
  ctx.strokeStyle = '#8E3529'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

/** 绘制工坊（加工入口）：石砌小屋 + 烟囱炊烟 */
export function drawWorkshop(ctx, cx, baseY, t = 0, scale = 1) {
  ctx.save();
  ctx.translate(cx, baseY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(2, 2, 38, 12, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  // 屋体（奶白砖墙）
  fillRoundRect(ctx, -34, -46, 68, 46, 5, '#F0E2C4');
  ctx.strokeStyle = '#D9C9A8'; ctx.lineWidth = 1.5;
  for (let row = 0; row < 3; row++) {
    ctx.beginPath(); ctx.moveTo(-34, -34 + row * 12); ctx.lineTo(34, -34 + row * 12); ctx.stroke();
  }
  // 门 + 窗
  fillRoundRect(ctx, -10, -26, 20, 26, 3, '#A87842');
  fillRoundRect(ctx, -8, -24, 16, 24, 2, '#7A5230');
  fillCircle(ctx, 0, -8, 1.6, '#F0D27E');
  fillRoundRect(ctx, -30, -40, 12, 12, 2, '#9AD5E8');
  fillRoundRect(ctx, 18, -40, 12, 12, 2, '#9AD5E8');
  // 斜屋顶
  ctx.beginPath();
  ctx.moveTo(-40, -46); ctx.lineTo(0, -72); ctx.lineTo(40, -46);
  ctx.lineTo(32, -46); ctx.lineTo(0, -65); ctx.lineTo(-32, -46);
  ctx.closePath(); ctx.fillStyle = '#C0563F'; ctx.fill();
  // 烟囱 + 动态炊烟
  fillRoundRect(ctx, 18, -84, 12, 20, 2, '#A05038');
  ctx.fillStyle = '#7A3A28'; ctx.fillRect(18, -84, 12, 4);
  for (let i = 0; i < 3; i++) {
    const ph = ((t * 12 + i * 14) % 42);
    ctx.save(); ctx.globalAlpha = 0.4 * (1 - ph / 42);
    fillCircle(ctx, 24 + Math.sin(t + i) * 5, -86 - ph, 5 + ph * 0.12, '#FFF');
    ctx.restore();
  }
  ctx.restore();
}

/** 绘制订单公告板（订单入口）：木架 + 布告 + 图钉 */
export function drawOrderBoard(ctx, cx, baseY, scale = 1) {
  ctx.save();
  ctx.translate(cx, baseY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(2, 2, 32, 10, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  // 两根立柱
  fillRoundRect(ctx, -26, -40, 6, 40, 2, '#8B5A2B');
  fillRoundRect(ctx, 20, -40, 6, 40, 2, '#8B5A2B');
  // 板面
  fillRoundRect(ctx, -34, -72, 68, 44, 4, '#C9975A');
  strokeRoundRect(ctx, -34, -72, 68, 44, 4, '#8B5A2B', 2.5);
  // 布告纸
  fillRoundRect(ctx, -24, -66, 48, 32, 2, '#FFF8E7');
  ctx.strokeStyle = '#D9C9A8'; ctx.lineWidth = 1;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath(); ctx.moveTo(-18, -59 + i * 8); ctx.lineTo(18, -59 + i * 8); ctx.stroke();
  }
  // 图钉
  fillCircle(ctx, 0, -69, 2.5, '#E8604C');
  ctx.restore();
}

/** 绘制牲畜棚（牧场入口）：黄墙红顶 + 门口干草 */
export function drawLiveStock(ctx, cx, baseY, scale = 1) {
  ctx.save();
  ctx.translate(cx, baseY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(2, 2, 36, 11, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  fillRoundRect(ctx, -32, -44, 64, 44, 4, '#F0C86A');
  ctx.fillStyle = 'rgba(0,0,0,0.08)'; ctx.fillRect(12, -44, 20, 44);
  // 门洞 + 干草
  fillRoundRect(ctx, -12, -28, 24, 28, 4, '#8B5A2B');
  fillRoundRect(ctx, -10, -16, 20, 16, 3, '#5B3E22');
  ctx.strokeStyle = '#E8C46A'; ctx.lineWidth = 2;
  for (let i = -1; i <= 1; i++) {
    ctx.beginPath(); ctx.moveTo(i * 6, -12); ctx.lineTo(i * 6 + 2, -2); ctx.stroke();
  }
  // 屋顶
  ctx.beginPath();
  ctx.moveTo(-38, -44); ctx.lineTo(0, -70); ctx.lineTo(38, -44);
  ctx.lineTo(30, -44); ctx.lineTo(0, -63); ctx.lineTo(-30, -44);
  ctx.closePath(); ctx.fillStyle = '#C0563F'; ctx.fill();
  ctx.restore();
}

/** 绘制小草丛（点缀） */
export function drawBush(ctx, x, groundY, scale = 1) {
  ctx.save(); ctx.translate(x, groundY); ctx.scale(scale, scale);
  fillCircle(ctx, -6, -4, 8, '#5FAA45');
  fillCircle(ctx, 6, -4, 8, '#57A038');
  fillCircle(ctx, 0, -10, 9, '#6DBE42');
  fillCircle(ctx, -2, -12, 2.5, 'rgba(200,240,160,0.6)');
  ctx.restore();
}

/** 绘制小花（随机分布的彩色点） */
export function drawFlower(ctx, x, y, color = '#FFE066') {
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    fillCircle(ctx, x + Math.cos(a) * 4, y + Math.sin(a) * 4, 3, color);
  }
  fillCircle(ctx, x, y, 2.5, '#FFF8E7');
}

/** 绘制果树（果园扩展区）：圆润树冠 + 果实 + 2.5D 投影 */
export function drawOrchardTree(ctx, x, groundY, scale = 1, t = 0, fruitColor = '#E8604C') {
  ctx.save();
  ctx.translate(x, groundY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.18;
  ctx.beginPath(); ctx.ellipse(2, 2, 25, 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  fillRoundRect(ctx, -5, -34, 10, 34, 3, '#8B5A2B');
  fillRoundRect(ctx, -3, -32, 3, 30, 1, 'rgba(255,220,160,0.25)');

  ctx.save();
  ctx.translate(0, -46);
  ctx.rotate(Math.sin(t * 1.1 + x * 0.03) * 0.018);
  fillCircle(ctx, -10, 3, 16, '#3F7A24');
  fillCircle(ctx, 10, 3, 16, '#3F7A24');
  fillCircle(ctx, 0, -10, 19, '#4F9430');
  fillCircle(ctx, -5, -15, 11, 'rgba(150,220,100,0.35)');
  for (const [fx, fy] of [[-12, -2], [6, -14], [14, 2], [-2, 9], [9, 7]]) {
    fillCircle(ctx, fx, fy, 3.2, fruitColor);
    fillCircle(ctx, fx - 1, fy - 1, 1, 'rgba(255,255,255,0.65)');
  }
  ctx.restore();
  ctx.restore();
}

/** 绘制风车（扩展区地标）：梯形石塔 + 转动叶片，明确 2.5D 体积感 */
export function drawWindmill(ctx, x, groundY, t = 0, scale = 1) {
  ctx.save();
  ctx.translate(x, groundY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.2;
  ctx.beginPath(); ctx.ellipse(3, 2, 26, 9, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();

  ctx.beginPath();
  ctx.moveTo(-19, 0); ctx.lineTo(19, 0); ctx.lineTo(12, -58); ctx.lineTo(-12, -58);
  ctx.closePath(); ctx.fillStyle = '#F0E2C4'; ctx.fill();
  // 右侧暗面：给塔身一个立体转折
  ctx.beginPath();
  ctx.moveTo(6, 0); ctx.lineTo(19, 0); ctx.lineTo(12, -58); ctx.lineTo(5, -58);
  ctx.closePath(); ctx.fillStyle = 'rgba(90,60,30,0.16)'; ctx.fill();
  // 砖缝
  ctx.strokeStyle = 'rgba(150,120,80,0.28)'; ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath(); ctx.moveTo(-19 + i * 2, -i * 14); ctx.lineTo(19 - i * 2, -i * 14); ctx.stroke();
  }
  fillRoundRect(ctx, -5, -20, 10, 20, 3, '#8B5A2B');
  ctx.beginPath(); ctx.moveTo(-15, -58); ctx.lineTo(0, -74); ctx.lineTo(15, -58);
  ctx.closePath(); ctx.fillStyle = '#A05038'; ctx.fill();

  ctx.save();
  ctx.translate(0, -56); ctx.rotate(t * 0.55);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    fillRoundRect(ctx, 3, -3, 30, 6, 2, '#F7F2E4');
    fillRoundRect(ctx, 24, -6, 12, 12, 2, '#D9C9A8');
  }
  fillCircle(ctx, 0, 0, 5, '#8B5A2B');
  ctx.restore();
  ctx.restore();
}

/** 绘制干草垛（圆柱形 + 顶面高光） */
export function drawHayBale(ctx, x, groundY, scale = 1) {
  ctx.save(); ctx.translate(x, groundY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.18;
  ctx.beginPath(); ctx.ellipse(2, 2, 22, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();
  ctx.beginPath(); ctx.ellipse(0, -18, 18, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#E8C46A'; ctx.fill();
  fillRoundRect(ctx, -18, -18, 36, 18, 4, '#D9AC4E');
  ctx.beginPath(); ctx.ellipse(0, -18, 18, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#F2D88A'; ctx.fill();
  ctx.strokeStyle = 'rgba(150,105,40,0.5)'; ctx.lineWidth = 1.2;
  for (const dx of [-10, -2, 7]) {
    ctx.beginPath(); ctx.moveTo(dx, -13); ctx.lineTo(dx + 2, -2); ctx.stroke();
  }
  ctx.restore();
}

/** 绘制装饰菜畦（迷你等距地块，非玩法地块，仅用于扩展区环境） */
export function drawCropRow(ctx, x, groundY, cols = 3, color = '#C9D94F', scale = 1) {
  ctx.save(); ctx.translate(x, groundY); ctx.scale(scale, scale);
  for (let i = 0; i < cols; i++) {
    const px = (i - (cols - 1) / 2) * 24;
    fillDiamond(ctx, px, 0, 13, 6, '#8B5A2B');
    fillDiamond(ctx, px, -3, 13, 6, '#A9743E');
    for (const sx of [-5, 0, 5]) {
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px + sx, -4); ctx.lineTo(px + sx - 1, -11); ctx.stroke();
      fillCircle(ctx, px + sx - 1, -12, 2, color);
    }
  }
  ctx.restore();
}

/** 绘制蜂箱（果园扩展区点缀） */
export function drawBeehive(ctx, x, groundY, scale = 1) {
  ctx.save(); ctx.translate(x, groundY); ctx.scale(scale, scale);
  ctx.save(); ctx.globalAlpha = 0.18;
  ctx.beginPath(); ctx.ellipse(2, 2, 14, 5, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#20330F'; ctx.fill(); ctx.restore();
  for (let i = 0; i < 3; i++) {
    fillRoundRect(ctx, -10 + i, -8 - i * 8, 20 - i * 2, 9, 3, i % 2 ? '#E0A94E' : '#F0C86A');
  }
  fillCircle(ctx, 0, -3, 2.5, '#5B3E22');
  ctx.restore();
}

/**
 * 绘制蜿蜒溪流（扩展区水景）：带波光的半透明水带
 * @param {number} x1 起点X（世界坐标）
 * @param {number} y1 起点Y
 * @param {number} x2 终点X
 * @param {number} y2 终点Y
 * @param {number} halfW 水带半宽
 */
export function drawStream(ctx, x1, y1, x2, y2, halfW, t = 0) {
  const wave = (u) => Math.sin(u * 6 + t * 0.8) * 5;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= 12; i++) {
    const u = i / 12;
    const x = x1 + (x2 - x1) * u;
    const y = y1 + (y2 - y1) * u + wave(u);
    if (i === 0) ctx.moveTo(x, y - halfW); else ctx.lineTo(x, y - halfW);
  }
  for (let i = 12; i >= 0; i--) {
    const u = i / 12;
    const x = x1 + (x2 - x1) * u;
    const y = y1 + (y2 - y1) * u + wave(u);
    ctx.lineTo(x, y + halfW);
  }
  ctx.closePath();
  const g = ctx.createLinearGradient(x1, y1, x2, y2);
  g.addColorStop(0, '#AFE6F2'); g.addColorStop(1, '#4FA9CC');
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
  // 波光短划
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.5;
  for (let i = 1; i <= 6; i++) {
    const u = i / 7;
    const x = x1 + (x2 - x1) * u;
    const y = y1 + (y2 - y1) * u + wave(u) + Math.sin(u * 10 + t) * halfW * 0.4;
    ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y); ctx.stroke();
  }
  ctx.restore();
}

/**
 * 绘制场景部件通用标签（建筑下方的木牌名 + 徽标）
 * @param {string} label 名称
 * @param {string|null} badge 右上角状态角标（数字/感叹号）
 * @param {string} badgeColor 角标底色
 * @param {boolean} pressed 是否按下（缩放反馈）
 */
export function drawPropLabel(ctx, cx, y, label, opts = {}) {
  const { badge = null, badgeColor = '#E8604C', pressed = false } = opts;
  ctx.save();
  if (pressed) { ctx.translate(cx, y); ctx.scale(0.92, 0.92); ctx.translate(-cx, -y); }
  fillRoundRect(ctx, cx - 34, y - 10, 68, 20, 10, 'rgba(60,40,20,0.82)');
  strokeRoundRect(ctx, cx - 34, y - 10, 68, 20, 10, 'rgba(255,235,190,0.55)', 1.5);
  drawText(ctx, label, cx, y, { size: 12, color: '#FFF6E0', weight: 'bold' });
  if (badge !== null) {
    fillCircle(ctx, cx + 30, y - 8, 10, badgeColor);
    ctx.strokeStyle = '#FFF'; ctx.lineWidth = 2; ctx.stroke();
    drawTextOutlined(ctx, String(badge), cx + 30, y - 8, { size: 12, color: '#FFF', outline: 'transparent', outlineWidth: 0 });
  }
  ctx.restore();
}
