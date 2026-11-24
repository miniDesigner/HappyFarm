/**
 * Canvas 绘图工具函数
 *
 * 职责：封装常用的绘图原语（圆角矩形、圆形、文字、进度条），
 * 供 RenderSystem 复用，保持渲染代码整洁。
 */

/**
 * 绘制圆角矩形路径
 * @param {CanvasRenderingContext2D} ctx 画布上下文
 * @param {number} x 左上角X
 * @param {number} y 左上角Y
 * @param {number} w 宽
 * @param {number} h 高
 * @param {number} r 圆角半径
 */
export function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * 填充圆角矩形
 */
export function fillRoundRect(ctx, x, y, w, h, r, color) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * 描边圆角矩形
 */
export function strokeRoundRect(ctx, x, y, w, h, r, color, lineWidth = 2) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/**
 * 绘制圆形
 */
export function fillCircle(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * 绘制文字（带对齐与字体）
 */
export function drawText(ctx, text, x, y, options = {}) {
  const {
    size = 14,
    color = '#4A3B2A',
    align = 'center',
    baseline = 'middle',
    weight = 'normal',
    family = 'sans-serif',
  } = options;
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
}

/**
 * 绘制木牌质感面板（Hay Day 风格的厚实弹窗底）
 * 组成：外阴影 + 渐变木色主体 + 外深棕描边 + 内浅色高光边 + 四角铆钉
 * @param {Object} opts { fill1, fill2, border, rivet }
 */
export function fillWoodPanel(ctx, x, y, w, h, r, opts = {}) {
  const {
    fill1 = '#FFF6DE', fill2 = '#F0DCAA', border = '#9A6428',
    rivet = 'rgba(120,78,32,0.55)', shadow = 'rgba(40,26,12,0.30)',
  } = opts;

  ctx.save();
  // 外投影（下偏移）
  roundRectPath(ctx, x + 2, y + 5, w, h, r);
  ctx.fillStyle = shadow;
  ctx.fill();
  // 主体渐变
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, fill1);
  grad.addColorStop(1, fill2);
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = grad;
  ctx.fill();
  // 外描边（深棕粗边）
  ctx.strokeStyle = border;
  ctx.lineWidth = 3;
  ctx.stroke();
  // 内高光边（浅色细边，内缩 5px）
  roundRectPath(ctx, x + 5, y + 5, w - 10, h - 10, Math.max(4, r - 4));
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // 四角铆钉
  const inset = 13;
  const pts = [
    [x + inset, y + inset], [x + w - inset, y + inset],
    [x + inset, y + h - inset], [x + w - inset, y + h - inset],
  ];
  for (const [rx, ry] of pts) {
    fillCircle(ctx, rx, ry, 3.2, rivet);
    fillCircle(ctx, rx - 0.8, ry - 0.8, 1.2, 'rgba(255,255,255,0.5)');
  }
  ctx.restore();
}

/**
 * 绘制带描边的文字（在任意背景上保证可读，用于飘字/关键数值）
 */
export function drawTextOutlined(ctx, text, x, y, options = {}) {
  const {
    size = 18, color = '#FFFFFF', outline = 'rgba(40,26,12,0.85)',
    outlineWidth = 4, align = 'center', baseline = 'middle', weight = 'bold',
  } = options;
  ctx.font = `${weight} ${size}px sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = outline;
  ctx.lineWidth = outlineWidth;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/**
 * 绘制进度条
 * @param {number} progress 0~1
 */
export function drawProgressBar(ctx, x, y, w, h, progress, bgColor, fgColor) {
  fillRoundRect(ctx, x, y, w, h, h / 2, bgColor);
  if (progress > 0) {
    fillRoundRect(ctx, x, y, Math.max(h, w * progress), h, h / 2, fgColor);
  }
}

/**
 * 等距菱形路径（2:1 斜俯视地块顶面）
 * @param {number} cx 中心X
 * @param {number} cy 中心Y
 * @param {number} hw 半宽
 * @param {number} hh 半高
 */
export function diamondPath(ctx, cx, cy, hw, hh) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
}

/** 填充等距菱形 */
export function fillDiamond(ctx, cx, cy, hw, hh, color) {
  diamondPath(ctx, cx, cy, hw, hh);
  ctx.fillStyle = color;
  ctx.fill();
}

/** 描边等距菱形 */
export function strokeDiamond(ctx, cx, cy, hw, hh, color, lineWidth = 2) {
  diamondPath(ctx, cx, cy, hw, hh);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/**
 * 绘制 2.5D 立体土壤块（顶面菱形 + 左右侧壁 + 底部阴影）
 * @param {number} cx 顶面中心X
 * @param {number} cy 顶面中心Y
 * @param {number} hw 半宽
 * @param {number} hh 半高
 * @param {number} depth 侧壁厚度
 * @param {Object} colors { top, left, right, edge }
 */
export function fillSoilBlock(ctx, cx, cy, hw, hh, depth, colors) {
  // 底部投影（先画，被土块覆盖大部分，露出下缘形成悬浮感）
  ctx.save();
  ctx.globalAlpha = 0.16;
  fillDiamond(ctx, cx, cy + depth + 4, hw * 0.96, hh * 0.96, '#1E3A12');
  ctx.restore();

  // 左壁：左下三角带
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx, cy + hh + depth);
  ctx.lineTo(cx - hw, cy + depth);
  ctx.closePath();
  ctx.fillStyle = colors.left;
  ctx.fill();

  // 右壁
  ctx.beginPath();
  ctx.moveTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx, cy + hh + depth);
  ctx.lineTo(cx + hw, cy + depth);
  ctx.closePath();
  ctx.fillStyle = colors.right;
  ctx.fill();

  // 顶面
  fillDiamond(ctx, cx, cy, hw, hh, colors.top);
  if (colors.edge) strokeDiamond(ctx, cx, cy, hw, hh, colors.edge, 1.5);
}

/**
 * 绘制 2.5D 站立作物（茎 + 叶 + 果实，带地面投影）
 * 作物在菱形中心向上生长，用椭圆投影和明暗面营造立体感。
 * @param {number} x 地面中心X
 * @param {number} y 地面中心Y
 * @param {string} color 果实主色
 * @param {number} h 高度（像素）
 * @param {number} stage 生长阶段 0幼苗 1成长 2成熟
 * @param {string} cropId 作物ID（决定造型）
 */
export function drawIsoCrop(ctx, x, y, color, h, stage, cropId) {
  // 地面投影
  ctx.save();
  ctx.globalAlpha = 0.2;
  fillCircle(ctx, x + 4, y + 3, Math.max(5, h * 0.32), '#20330F');
  ctx.restore();

  // 茎（带高光的双色，模拟圆柱）
  ctx.strokeStyle = '#3F7A2E';
  ctx.lineWidth = Math.max(3, 5 - stage);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - h);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(160,220,120,0.7)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x - 1, y - 2);
  ctx.lineTo(x - 1, y - h + 2);
  ctx.stroke();

  // 叶片（椭圆，压扁，带叶脉）
  if (stage >= 1) {
    const leafY = y - h * 0.55;
    const lw = 9 + stage * 2;
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.translate(x + dir * lw * 0.6, leafY);
      ctx.rotate(dir * 0.32);
      ctx.beginPath();
      ctx.ellipse(0, 0, lw, lw * 0.42, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#57A83F';
      ctx.fill();
      ctx.strokeStyle = '#3F7A2E';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-lw * 0.8, 0);
      ctx.lineTo(lw * 0.8, 0);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 果实/主体（立体球：主色圆 + 高光 + 暗面）
  const r = stage === 2 ? 13 : (stage === 1 ? 9 : 5);
  const fy = y - h;
  fillCircle(ctx, x, fy, r, color);
  // 暗面（右下月牙）
  ctx.save();
  ctx.globalAlpha = 0.22;
  fillCircle(ctx, x + r * 0.35, fy + r * 0.3, r * 0.8, '#000');
  ctx.restore();
  // 高光（左上）
  fillCircle(ctx, x - r * 0.32, fy - r * 0.34, Math.max(1.6, r * 0.26), 'rgba(255,255,255,0.75)');

  // 成熟作物顶部小叶冠（胡萝卜/玉米的辨识特征）
  if (stage === 2 && cropId === 'carrot') {
    ctx.strokeStyle = '#4E9E3A';
    ctx.lineWidth = 2.5;
    for (const a of [-0.5, 0, 0.5]) {
      ctx.beginPath();
      ctx.moveTo(x, fy - r * 0.6);
      ctx.lineTo(x + Math.sin(a) * 9, fy - r - 8);
      ctx.stroke();
    }
  }
}

/**
 * 判断点是否在矩形内
 */
export function pointInRect(px, py, x, y, w, h) {
  return px >= x && px <= x + w && py >= y && py <= y + h;
}
