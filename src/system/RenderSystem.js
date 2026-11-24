/**
 * 渲染系统
 *
 * 职责：用 Canvas 2D 绘制整个游戏画面——顶部资源栏、农场场景（3×3地块）、
 * 工坊区、订单面板、底部功能栏，以及播种/商品选择弹窗。
 *
 * 布局基于设计分辨率 400×720，运行时等比缩放居中（适配不同屏幕）。
 * 美术风格：明亮卡通风（晴空乐园主调），全部用 Canvas 绘制，无需美术资源即可预览。
 */

import { TILE_STATE } from '../entity/FarmTile.js';
import { SLOT_STATE } from '../entity/Workshop.js';
import { HABITAT_STATE } from '../entity/AnimalHabitat.js';
import { getGameConfig, getCrop, getCrops, getGood, getRecipes, getLevels, getAnimals } from '../data/ConfigLoader.js';
import {
  fillRoundRect, strokeRoundRect, fillCircle, drawText, drawTextOutlined,
  drawProgressBar, pointInRect, fillDiamond, strokeDiamond,
  fillSoilBlock, drawIsoCrop, fillWoodPanel,
} from '../utils/draw.js';
import { isoParams, gridToScreen, drawOrder } from '../utils/iso.js';

// 设计分辨率
const DESIGN_W = 400;
const DESIGN_H = 720;

class RenderSystem {
  /**
   * @param {CanvasRenderingContext2D} ctx 画布上下文
   * @param {number} screenW 屏幕宽
   * @param {number} screenH 屏幕高
   */
  constructor(ctx, screenW, screenH) {
    this.ctx = ctx;
    this.screenW = screenW;
    this.screenH = screenH;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this._computeViewport();
  }

  /** 计算等比缩放与居中偏移 */
  _computeViewport() {
    this.scale = Math.min(this.screenW / DESIGN_W, this.screenH / DESIGN_H);
    this.offsetX = (this.screenW - DESIGN_W * this.scale) / 2;
    this.offsetY = (this.screenH - DESIGN_H * this.scale) / 2;
  }

  /** 更新屏幕尺寸 */
  resize(screenW, screenH) {
    this.screenW = screenW;
    this.screenH = screenH;
    this._computeViewport();
  }

  /**
   * 屏幕坐标 → 设计坐标
   */
  screenToDesign(sx, sy) {
    return {
      x: (sx - this.offsetX) / this.scale,
      y: (sy - this.offsetY) / this.scale,
    };
  }

  /**
   * 主渲染入口
   * @param {GameState} state 游戏状态
   * @param {Object} ui UI 状态（当前面板、选中地块等）
   */
  render(state, ui) {
    const ctx = this.ctx;
    ctx.save();
    // 清屏（全屏背景色）
    ctx.fillStyle = '#5BA8D4';
    ctx.fillRect(0, 0, this.screenW, this.screenH);
    // 平移+缩放到设计坐标系
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);

    const colors = getGameConfig().colors;
    // 天空渐变背景
    this._drawBackground(ctx, colors, ui);
    // 顶部资源栏
    this._drawTopBar(ctx, state);
    // 农场场景
    this._drawFarm(ctx, state, ui);
    // 工坊区
    this._drawWorkshop(ctx, state, ui);
    // 今日订单速览卡
    this._drawOrderPreview(ctx, state, ui);
    // 底部功能栏
    this._drawBottomBar(ctx, ui);
    // 当前面板（订单/仓库等）
    if (ui.panel === 'orders') this._drawOrdersPanel(ctx, state, ui);
    if (ui.panel === 'inventory') this._drawInventoryPanel(ctx, state, ui);
    // 播种弹窗
    if (ui.panel === 'plant') this._drawPlantPanel(ctx, state, ui);
    // 工坊配方弹窗
    if (ui.panel === 'recipe') this._drawRecipePanel(ctx, state, ui);
    // 牧场面板 / 建造动物舍面板（阶段三）
    if (ui.panel === 'ranch') this._drawRanchPanel(ctx, state, ui);
    if (ui.panel === 'build') this._drawBuildPanel(ctx, state, ui);
    // 提示 Toast
    if (ui.toast) this._drawToast(ctx, ui.toast, ui);
    else ui._toastRect = null;
    // 离线欢迎回来
    if (ui.panel === 'welcome') this._drawWelcomePanel(ctx, state, ui);
    // 视觉特效（飘字）—— 置于最上层
    this._drawFx(ctx, ui);

    ctx.restore();
  }

  /** 绘制渐变天空背景 */
  _drawBackground(ctx, colors, ui) {
    const t = ui?.time || 0;
    const grad = ctx.createLinearGradient(0, 0, 0, DESIGN_H);
    grad.addColorStop(0, '#8FD8F5');
    grad.addColorStop(0.45, '#C8EFA8');
    grad.addColorStop(1, '#7CC24A');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);
    // 太阳（缓慢呼吸光晕）
    const glow = 30 + Math.sin(t * 1.5) * 2.5;
    fillCircle(ctx, DESIGN_W - 48, 92, glow + 10, 'rgba(255,240,170,0.22)');
    fillCircle(ctx, DESIGN_W - 48, 92, glow, 'rgba(255,240,170,0.9)');
    // 云朵：缓慢横向漂移并循环回绕（Hay Day 生活感）
    const d1 = ((t * 5) % 520);
    const d2 = ((t * 3.2 + 260) % 520);
    this._drawCloud(ctx, ((70 + d1) % 520) - 60, 90, 1.0);
    this._drawCloud(ctx, ((250 + d2) % 520) - 60, 140, 0.7);
  }

  /** 绘制云朵 */
  _drawCloud(ctx, x, y, s) {
    ctx.save();
    ctx.globalAlpha = 0.85;
    fillCircle(ctx, x, y, 18 * s, '#FFFFFF');
    fillCircle(ctx, x + 20 * s, y - 8 * s, 22 * s, '#FFFFFF');
    fillCircle(ctx, x + 42 * s, y, 16 * s, '#FFFFFF');
    ctx.restore();
  }

  /** 顶部资源栏 */
  _drawTopBar(ctx, state) {
    // 顶部栏坐标与命中区共用 layout.topBar 配置（参考占地面积：顶部留 safe 区域）
    const top = getGameConfig().layout.topBar;
    fillRoundRect(ctx, 8, top.y, DESIGN_W - 16, top.h, 14, 'rgba(255,255,255,0.92)');
    // 头像 + 等级
    fillCircle(ctx, 40, 36, 20, '#FFD86B');
    drawText(ctx, '农', 40, 36, { size: 20, color: '#8B5A2B', weight: 'bold' });
    const lvInfo = state.getLevelInfo();
    drawText(ctx, `Lv.${lvInfo.level}`, 40, 60, { size: 10, color: '#FFF', weight: 'bold' });
    fillRoundRect(ctx, 26, 52, 28, 12, 6, getGameConfig().colors.btnInfo);
    // 昵称
    drawText(ctx, lvInfo.title, 72, 28, { size: 12, color: getGameConfig().colors.textLight, align: 'left' });
    // 经验条
    drawProgressBar(ctx, 72, 38, 90, 8, lvInfo.progress, '#E8E0CF', '#7ED957');
    // 金币
    this._drawCurrency(ctx, DESIGN_W - 92, 36, '🪙', state.player.gold, '#FFC93C');
    // 钻石
    this._drawCurrency(ctx, DESIGN_W - 20, 36, '💎', state.player.diamonds, '#5BD0E8');
  }

  /** 单个货币显示 */
  _drawCurrency(ctx, x, y, icon, value, color) {
    fillRoundRect(ctx, x - 34, y - 14, 68, 28, 14, '#FFF8E7');
    strokeRoundRect(ctx, x - 34, y - 14, 68, 28, 14, color, 2);
    drawText(ctx, icon, x - 20, y, { size: 15 });
    drawText(ctx, String(value), x + 8, y, { size: 15, color: '#4A3B2A', weight: 'bold' });
  }

  /** 绘制 2.5D 农场（等距菱形地块阵列，画家算法保证遮挡正确） */
  _drawFarm(ctx, state, ui) {
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const p = isoParams(cfg.iso);
    const now = state.now();

    // 草地平台：大菱形 + 厚度侧壁，营造"悬浮田园"立体地基
    const center = gridToScreen((cols - 1) / 2, (rows - 1) / 2, p);
    const platHW = p.halfW * (cols + 0.9);
    const platHH = p.halfH * (rows + 0.9);
    fillDiamond(ctx, center.x, center.y + 18, platHW * 0.97, platHH * 0.97, 'rgba(30,58,18,0.18)'); // 地面投影
    this._drawGrassPlatform(ctx, center.x, center.y, platHW, platHH, 14);

    // 按深度顺序绘制地块（后排先画，前排后画覆盖）
    ui._tileCenters = ui._tileCenters || {};
    for (const { col, row, idx } of drawOrder(cols, rows)) {
      const tile = state.tiles[idx];
      if (!tile) continue;
      const { x, y } = gridToScreen(col, row, p);
      ui._tileCenters[idx] = { x, y };
      this._drawTile(ctx, tile, x, y, p, now, ui, idx);
    }
  }

  /** 绘制草地平台（2.5D 地基：顶面菱形 + 侧壁 + 边缘草皮） */
  _drawGrassPlatform(ctx, cx, cy, hw, hh, depth) {
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + depth);
    ctx.lineTo(cx - hw, cy + depth);
    ctx.closePath();
    ctx.fillStyle = '#5B8F2E';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx, cy + hh + depth);
    ctx.lineTo(cx + hw, cy + depth);
    ctx.closePath();
    ctx.fillStyle = '#6BA838';
    ctx.fill();
    fillDiamond(ctx, cx, cy, hw, hh, '#8FD14F');
    // 顶面草皮纹理（稀疏短草）
    ctx.strokeStyle = 'rgba(90,150,50,0.5)';
    ctx.lineWidth = 1.5;
    const tufts = [[-0.6, -0.1], [-0.2, 0.35], [0.35, -0.3], [0.55, 0.25], [0, -0.5], [-0.45, 0.4]];
    for (const [rx, ry] of tufts) {
      const tx = cx + rx * hw, ty = cy + ry * hh;
      ctx.beginPath();
      ctx.moveTo(tx - 3, ty + 2); ctx.lineTo(tx, ty - 4); ctx.lineTo(tx + 3, ty + 2);
      ctx.stroke();
    }
    strokeDiamond(ctx, cx, cy, hw, hh, '#A4E06A', 2);
  }

  /** 绘制单块 2.5D 地块（立体土块 + 站立作物 + 状态标识） */
  _drawTile(ctx, tile, x, y, p, now, ui, idx = 0) {
    const colors = getGameConfig().colors;
    const t = ui?.time || 0;
    const soilTop = tile.state === TILE_STATE.EMPTY ? '#9A6B3F' : colors.soil;
    // 立体土块
    fillSoilBlock(ctx, x, y, p.halfW - 3, p.halfH - 2, p.depth, {
      top: soilTop,
      left: '#6E4420',
      right: '#7C4F26',
      edge: 'rgba(70,40,15,0.5)',
    });
    // 顶面耕地纹理（沿等距方向的浅沟）
    ctx.strokeStyle = 'rgba(80,48,20,0.45)';
    ctx.lineWidth = 1.5;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x - p.halfW * 0.55 + i * 10, y - p.halfH * 0.28);
      ctx.lineTo(x + p.halfW * 0.12 + i * 10, y + p.halfH * 0.42);
      ctx.stroke();
    }

    if (tile.state === TILE_STATE.EMPTY) {
      // 空地：悬浮的半透明"+"提示
      fillCircle(ctx, x, y - 2, 16, 'rgba(255,255,255,0.32)');
      drawText(ctx, '+', x, y - 3, { size: 22, color: '#FFF', weight: 'bold' });
    } else {
      const crop = getCrop(tile.cropId);
      const progress = tile.progress(now);
      let stage = 0;
      if (progress >= 1 || tile.state === TILE_STATE.READY) stage = 2;
      else if (progress >= 0.5) stage = 1;
      const plantH = 16 + 34 * Math.min(1, progress + 0.15);
      // 随风摇曳：以作物基部为轴轻微摆动，相位按地块错开（Hay Day 生活感）
      const sway = Math.sin(t * 1.8 + idx * 1.7) * 0.045;
      ctx.save();
      ctx.translate(x, y + 2);
      ctx.rotate(sway);
      ctx.translate(-x, -(y + 2));
      drawIsoCrop(ctx, x, y + 2, crop?.stageColors[stage] || '#8FD14F', plantH, stage, tile.cropId);
      ctx.restore();

      // 生长进度条（浮在地块上方）
      if (tile.state === TILE_STATE.GROWING) {
        drawProgressBar(ctx, x - 24, y - p.halfH - 16, 48, 6, progress, 'rgba(0,0,0,0.3)', '#7ED957');
      }
      // 成熟气泡：跳动的圆形收获提示 + 金色描边菱形（Hay Day 成熟表现）
      if (tile.state === TILE_STATE.READY) {
        strokeDiamond(ctx, x, y, p.halfW - 2, p.halfH - 1, '#FFE066', 2.5);
        const bob = Math.sin(t * 4 + idx) * 3;              // 上下跳动
        const bx = x + p.halfW - 6, by = y - p.halfH - 2 + bob;
        ctx.save();
        ctx.globalAlpha = 0.25;
        fillCircle(ctx, bx, by + 2, 13, '#000');            // 气泡投影
        ctx.restore();
        fillCircle(ctx, bx, by, 12, '#FFFFFF');              // 气泡底
        fillCircle(ctx, bx, by, 12, 'rgba(46,122,59,0.15)'); // 淡绿内圈
        strokeRoundRect(ctx, bx - 12, by - 12, 24, 24, 12, colors.btnSuccess, 2.5);
        drawText(ctx, '✓', bx, by + 1, { size: 14, color: colors.btnSuccess, weight: 'bold' });
      }
    }
  }

  /** 绘制工坊区 */
  _drawWorkshop(ctx, state, ui) {
    const now = state.now();
    const { y, h } = getGameConfig().layout.workshop;
    const colors = getGameConfig().colors;
    fillRoundRect(ctx, 16, y, DESIGN_W - 32, h, 16, 'rgba(255,248,231,0.95)');
    strokeRoundRect(ctx, 16, y, DESIGN_W - 32, h, 16, colors.panelBorder, 2);
    drawText(ctx, '🏭 加工工坊', 32, y + 20, { size: 15, color: colors.text, align: 'left', weight: 'bold' });

    const ws = state.workshop;
    const cx = DESIGN_W / 2;
    const boxX = 32, boxY = y + 32, boxW = DESIGN_W - 64, boxH = 52;
    fillRoundRect(ctx, boxX, boxY, boxW, boxH, 12, '#F0E4C8');

    if (ws.state === SLOT_STATE.IDLE) {
      drawText(ctx, '空闲 · 点击选择配方开始加工', cx, boxY + boxH / 2, { size: 13, color: getGameConfig().colors.textLight });
    } else {
      const recipe = getRecipes()[ws.recipeId];
      const progress = ws.progress(now);
      const label = ws.state === SLOT_STATE.DONE ? `✅ ${recipe.name} 已完成 · 点击取出` : `🔨 制作${recipe.name}中...`;
      drawText(ctx, label, cx, boxY + 18, { size: 13, color: '#4A3B2A', weight: 'bold' });
      drawProgressBar(ctx, boxX + 16, boxY + 34, boxW - 32, 12, progress, '#D9C9A8', ws.state === SLOT_STATE.DONE ? colors.successText : colors.btnWarning);
    }
  }

  /** 今日订单速览卡（填充中部空间，展示最易完成的一个订单） */
  _drawOrderPreview(ctx, state, ui) {
    const { y, h } = getGameConfig().layout.orderPreview;
    const colors = getGameConfig().colors;
    const orders = state.getOrderViews();
    const best = orders.find(o => o.canComplete) || orders[0];

    fillRoundRect(ctx, 16, y, DESIGN_W - 32, h, 18, 'rgba(255,248,231,0.95)');
    strokeRoundRect(ctx, 16, y, DESIGN_W - 32, h, 18, colors.panelBorder, 2);
    drawText(ctx, '📋 今日订单', 32, y + 24, { size: 16, color: colors.text, align: 'left', weight: 'bold' });
    drawText(ctx, '点击查看全部 →', DESIGN_W - 32, y + 24, { size: 11, color: colors.textLight, align: 'right' });

    if (!best) {
      drawText(ctx, '暂无订单', DESIGN_W / 2, y + h / 2, { size: 14, color: colors.textLight });
      return;
    }
    // 订单名 + 奖励（内卡高度随面板收缩）
    fillRoundRect(ctx, 30, y + 40, DESIGN_W - 60, h - 58, 14, '#F8EFD8');
    drawText(ctx, best.name, 44, y + 60, { size: 15, color: colors.text, align: 'left', weight: 'bold' });
    drawText(ctx, `奖励 ${best.rewardGold}金币 / ${best.rewardExp}经验`, DESIGN_W - 44, y + 60, { size: 12, color: getGameConfig().colors.rewardText, align: 'right' });

    // 需求商品行
    const reqs = Object.entries(best.require);
    reqs.forEach(([good, need], i) => {
      const ry = y + 86 + i * 26;
      const have = state.player.getGood(good);
      const enough = have >= need;
      const info = getGood(good);
      drawText(ctx, `${info?.name || good}  ${have}/${need}`, 48, ry, {
        size: 13, color: enough ? colors.successText : colors.text, align: 'left',
      });
      drawProgressBar(ctx, DESIGN_W - 160, ry - 5, 100, 10, Math.min(1, have / need), '#E8DCC0', enough ? colors.successText : colors.btnWarning);
    });

    // 整卡可点，打开订单面板（热区与绘制共用配置尺寸）
    ui._orderPreviewRect = { x: 16, y, w: DESIGN_W - 32, h };
  }

  /** 底部功能栏 */
  _drawBottomBar(ctx, ui) {
    const colors = getGameConfig().colors;
    const { y, h: barH } = getGameConfig().layout.bottomBar;
    fillRoundRect(ctx, 8, y, DESIGN_W - 16, barH, 16, 'rgba(255,255,255,0.95)');
    const buttons = [
      { id: 'inventory', icon: '📦', label: '仓库' },
      { id: 'orders', icon: '📋', label: '订单' },
      { id: 'recipe', icon: '🔨', label: '加工' },
      { id: 'ranch', icon: '🐄', label: '牧场' },
    ];
    const btnW = (DESIGN_W - 40) / buttons.length;
    buttons.forEach((b, i) => {
      const bx = 20 + i * (btnW + 0);
      const active = ui.panel === b.id;
      const rect = { x: bx + 4, y: y + 6, w: btnW - 8, h: 48 };
      ui._bottomRects = ui._bottomRects || {};
      ui._bottomRects[b.id] = rect;

      // 按压反馈：触点落在按钮内时整体轻微缩小 + 底色加深（Hay Day 手感）
      const pr = ui._pressed;
      const pressed = pr && pointInRect(pr.x, pr.y, rect.x, rect.y, rect.w, rect.h);
      const cx = bx + btnW / 2, cy = y + 30;
      ctx.save();
      if (pressed) { ctx.translate(cx, cy); ctx.scale(0.92, 0.92); ctx.translate(-cx, -cy); }
      if (active) fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, '#FFE9A8');
      if (pressed) fillRoundRect(ctx, rect.x, rect.y, rect.w, rect.h, 12, 'rgba(255,180,60,0.35)');
      drawText(ctx, b.icon, cx, y + 22, { size: 22 });
      drawText(ctx, b.label, cx, y + 46, { size: 12, color: active ? colors.rewardText : colors.textLight, weight: active ? 'bold' : 'normal' });
      ctx.restore();
    });
  }

  // ===== 弹窗面板 =====

  /** 通用弹窗背景 */
  _drawModalBg(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, DESIGN_W, DESIGN_H);
  }

  /** 播种选择面板 */
  _drawPlantPanel(ctx, state, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 48, ph = 300, px = 24, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '选择要种的作物', DESIGN_W / 2, py + 30, { size: 18, color: '#4A3B2A', weight: 'bold' });
    const lv = state.getLevelInfo().level;
    const crops = Object.values(getCrops());
    ui._plantRects = {};
    crops.forEach((crop, i) => {
      const cx = px + 20, cy = py + 55 + i * 62, cw = pw - 40, ch = 54;
      const locked = lv < crop.unlockLevel;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, locked ? '#E8E2D5' : '#F5E6C0');
      drawText(ctx, crop.stageColors[2] === '#F5C542' ? '🌾' : (crop.id === 'carrot' ? '🥕' : '🌽'), cx + 30, cy + 27, { size: 26 });
      drawText(ctx, crop.name, cx + 62, cy + 20, { size: 15, color: '#4A3B2A', align: 'left', weight: 'bold' });
      const sub = locked ? `🔒 ${crop.unlockLevel}级解锁` : `种子${crop.seedCost}金 · ${crop.growTime}秒 · 售${crop.sellPrice}`;
      drawText(ctx, sub, cx + 62, cy + 40, { size: 11, color: getGameConfig().colors.textLight, align: 'left' });
      if (!locked) ui._plantRects[crop.id] = { x: cx, y: cy, w: cw, h: ch };
    });
    // 关闭按钮
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 20, { size: 13, color: getGameConfig().colors.textLight });
    // 热区扩大到 44px（D-10），视觉文字位置不变
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /** 订单面板 */
  _drawOrdersPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 420, px = 16, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '📋 农场订单', DESIGN_W / 2, py + 28, { size: 18, color: '#4A3B2A', weight: 'bold' });
    const orders = state.getOrderViews();
    ui._orderRects = {};
    orders.forEach((o, i) => {
      const cx = px + 14, cy = py + 48 + i * 100, cw = pw - 28, ch = 90;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, '#F8EFD8');
      drawText(ctx, o.name, cx + 14, cy + 18, { size: 14, color: '#4A3B2A', align: 'left', weight: 'bold' });
      // 需求
      const reqStr = Object.entries(o.require).map(([g, n]) => `${getGood(g)?.name || g}×${n}`).join('  ');
      drawText(ctx, `需求: ${reqStr}`, cx + 14, cy + 40, { size: 12, color: getGameConfig().colors.textLight, align: 'left' });
      drawText(ctx, `奖励: ${o.rewardGold}金币 + ${o.rewardExp}经验`, cx + 14, cy + 58, { size: 12, color: getGameConfig().colors.rewardText, align: 'left' });
      // 交付按钮
      const btnX = cx + cw - 90, btnY = cy + 20, btnW = 76, btnH = 50;
      fillRoundRect(ctx, btnX, btnY, btnW, btnH, 10, o.canComplete ? colors.btnSuccess : colors.btnDisabled);
      drawText(ctx, o.canComplete ? '交付' : '缺货', btnX + btnW / 2, btnY + btnH / 2, { size: 14, color: '#FFF', weight: 'bold' });
      if (o.canComplete) ui._orderRects[o.id] = { x: btnX, y: btnY, w: btnW, h: btnH };
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: getGameConfig().colors.textLight });
    // 热区扩大到 44px（D-10），视觉文字位置不变
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /** 仓库面板 */
  _drawInventoryPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 400, px = 16, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '📦 我的仓库', DESIGN_W / 2, py + 28, { size: 18, color: '#4A3B2A', weight: 'bold' });
    drawText(ctx, `金币 ${state.player.gold}`, px + 20, py + 52, { size: 12, color: getGameConfig().colors.rewardText, align: 'left' });
    const entries = Object.entries(state.player.inventory).filter(([, n]) => n > 0);
    ui._sellRects = {};
    if (entries.length === 0) {
      drawText(ctx, '仓库空空的，快去收获吧！', DESIGN_W / 2, py + 160, { size: 14, color: getGameConfig().colors.textLight });
    } else {
      entries.forEach(([good, qty], i) => {
        const cx = px + 16, cy = py + 66 + i * 52, cw = pw - 32, ch = 46;
        fillRoundRect(ctx, cx, cy, cw, ch, 10, '#F8EFD8');
        drawText(ctx, getGood(good)?.name || good, cx + 14, cy + 23, { size: 14, color: '#4A3B2A', align: 'left', weight: 'bold' });
        drawText(ctx, `×${qty}`, cx + 120, cy + 23, { size: 14, color: getGameConfig().colors.textLight, align: 'left' });
        const btnX = cx + cw - 76, btnY = cy + 8, btnW = 64, btnH = 30;
        fillRoundRect(ctx, btnX, btnY, btnW, btnH, 8, colors.btnWarning);
        drawText(ctx, '出售', btnX + btnW / 2, btnY + btnH / 2, { size: 12, color: '#FFF', weight: 'bold' });
        // 热区上下各扩 7px 达 44px（D-10），视觉按钮保持 30px
        ui._sellRects[good] = { x: btnX, y: btnY - 7, w: btnW, h: btnH + 14 };
      });
    }
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: getGameConfig().colors.textLight });
    // 热区扩大到 44px（D-10），视觉文字位置不变
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /** 配方选择面板 */
  _drawRecipePanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 340, px = 16, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🔨 选择加工配方', DESIGN_W / 2, py + 28, { size: 18, color: '#4A3B2A', weight: 'bold' });
    const recipes = Object.values(getRecipes());
    const lv = state.getLevelInfo().level;
    ui._recipeRects = {};
    recipes.forEach((r, i) => {
      const cx = px + 16, cy = py + 48 + i * 92, cw = pw - 32, ch = 82;
      const locked = lv < r.unlockLevel;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, locked ? '#E8E2D5' : '#F5E6C0');
      drawText(ctx, r.name, cx + 14, cy + 18, { size: 15, color: '#4A3B2A', align: 'left', weight: 'bold' });
      const inputStr = Object.entries(r.inputs).map(([g, n]) => `${getGood(g)?.name || g}×${n}`).join(' + ');
      drawText(ctx, locked ? `🔒 ${r.unlockLevel}级解锁` : `${inputStr} → 售${r.sellPrice}`, cx + 14, cy + 40, { size: 11, color: getGameConfig().colors.textLight, align: 'left' });
      const btnX = cx + cw - 84, btnY = cy + 24, btnW = 70, btnH = 36;
      fillRoundRect(ctx, btnX, btnY, btnW, btnH, 9, locked ? colors.btnDisabled : colors.btnInfo);
      drawText(ctx, locked ? '锁定' : '制作', btnX + btnW / 2, btnY + btnH / 2, { size: 13, color: '#FFF', weight: 'bold' });
      // 热区上下各扩 4px 达 44px（D-10），视觉按钮保持 36px
      if (!locked) ui._recipeRects[r.id] = { x: btnX, y: btnY - 4, w: btnW, h: btnH + 8 };
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: getGameConfig().colors.textLight });
    // 热区扩大到 44px（D-10），视觉文字位置不变
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /** 牧场面板：展示动物舍槽位（2.5D 动物舍 + 状态操作） */
  _drawRanchPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 470, px = 16, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🐄 我的牧场', DESIGN_W / 2, py + 28, { size: 18, color: colors.text, weight: 'bold' });

    const views = state.getHabitatViews();
    ui._habitatRects = {};
    const cardH = 96, gap = 8;
    const listTop = py + 48;
    views.forEach((v, i) => {
      const cx = px + 14, cy = listTop + i * (cardH + gap), cw = pw - 28;
      fillRoundRect(ctx, cx, cy, cw, cardH, 14, v.state === HABITAT_STATE.EMPTY ? '#EFE9DC' : '#F8EFD8');

      if (v.state === HABITAT_STATE.EMPTY) {
        // 空槽位：显示建造入口
        drawText(ctx, `空地 ${i + 1}`, cx + 62, cy + 34, { size: 14, color: colors.textLight, align: 'left', weight: 'bold' });
        drawText(ctx, '建造动物舍 →', cx + 62, cy + 58, { size: 12, color: colors.textLight, align: 'left' });
        const btn = { x: cx + cw - 92, y: cy + 26, w: 80, h: 44 };
        fillRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, 10, colors.btnInfo);
        drawText(ctx, '建造', btn.x + btn.w / 2, btn.y + btn.h / 2, { size: 14, color: '#FFF', weight: 'bold' });
        ui._habitatRects[i] = { ...btn, action: 'build' };
      } else {
        // 已建造：2.5D 动物舍图标 + 状态
        this._drawAnimalShed(ctx, cx + 48, cy + 56, v.animal, v.state);
        drawText(ctx, v.animal.name, cx + 92, cy + 24, { size: 14, color: colors.text, align: 'left', weight: 'bold' });
        drawText(ctx, `产 ${v.animal.productName}×${v.animal.yield} · 售${v.animal.sellPrice}`, cx + 92, cy + 44, {
          size: 11, color: colors.textLight, align: 'left',
        });

        if (v.state === HABITAT_STATE.IDLE) {
          drawText(ctx, '饥饿 · 待喂养', cx + 92, cy + 64, { size: 11, color: colors.btnWarning, align: 'left' });
        } else if (v.state === HABITAT_STATE.PRODUCING) {
          drawProgressBar(ctx, cx + 92, cy + 62, cw - 200, 8, v.progress, '#E8DCC0', colors.btnWarning);
        } else if (v.state === HABITAT_STATE.READY) {
          drawText(ctx, `✅ ${v.goodName} 可收取`, cx + 92, cy + 64, { size: 11, color: colors.successText, align: 'left' });
        }
        const btn = { x: cx + cw - 92, y: cy + 26, w: 80, h: 44 };
        const canAct = v.state === HABITAT_STATE.IDLE || v.state === HABITAT_STATE.READY;
        fillRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, 10, canAct ? colors.btnSuccess : colors.btnDisabled);
        drawText(ctx, v.state === HABITAT_STATE.READY ? '收取' : (v.state === HABITAT_STATE.IDLE ? '喂养' : '生产中'),
          btn.x + btn.w / 2, btn.y + btn.h / 2, { size: 13, color: '#FFF', weight: 'bold' });
        if (canAct) ui._habitatRects[i] = { ...btn, action: v.state === HABITAT_STATE.READY ? 'collect' : 'feed' };
      }
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 16, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 46, w: 100, h: 44 };
  }

  /** 绘制 2.5D 动物舍小屋（等距屋顶 + 主体 + 动物剪影） */
  _drawAnimalShed(ctx, x, y, animal, state) {
    if (!animal) return;
    const c = animal.color, a = animal.accent;
    // 地面投影
    ctx.save(); ctx.globalAlpha = 0.18;
    fillDiamond(ctx, x, y + 16, 30, 14, '#000');
    ctx.restore();
    // 墙体（2.5D 立方体正面 + 侧面）
    fillRoundRect(ctx, x - 24, y - 12, 48, 30, 4, c);
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    ctx.fillRect(x + 12, y - 12, 12, 30);
    // 屋顶（三角形坡顶）
    ctx.beginPath();
    ctx.moveTo(x - 30, y - 12);
    ctx.lineTo(x, y - 34);
    ctx.lineTo(x + 30, y - 12);
    ctx.closePath();
    ctx.fillStyle = a;
    ctx.fill();
    // 门洞
    fillRoundRect(ctx, x - 7, y + 2, 14, 16, 3, '#7A5230');
    // 动物剪影（成熟时可收取显示）
    if (state === HABITAT_STATE.READY) {
      fillCircle(ctx, x - 24, y + 12, 6, a);
      fillCircle(ctx, x + 24, y + 12, 6, a);
    }
  }

  /** 建造动物舍面板（选择要建造的动物） */
  _drawBuildPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 48, ph = 320, px = 24, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '选择要建造的动物舍', DESIGN_W / 2, py + 30, { size: 17, color: colors.text, weight: 'bold' });

    const animals = getAnimals();
    const lv = state.getLevelInfo().level;
    ui._buildRects = {};
    Object.values(animals).forEach((a, i) => {
      const cx = px + 16, cy = py + 52 + i * 74, cw = pw - 32, ch = 66;
      const locked = lv < a.unlockLevel;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, locked ? '#E8E2D5' : '#F5E6C0');
      this._drawAnimalShed(ctx, cx + 34, cy + 40, a, HABITAT_STATE.IDLE);
      drawText(ctx, `${a.name}（${a.animal}）`, cx + 66, cy + 18, { size: 14, color: colors.text, align: 'left', weight: 'bold' });
      const sub = locked ? `🔒 ${a.unlockLevel}级解锁`
        : `建造${a.buildCost}金 · 喂${a.feedCost}金 · 产${a.productName}×${a.yield}`;
      drawText(ctx, sub, cx + 66, cy + 40, { size: 10.5, color: colors.textLight, align: 'left' });
      if (!locked) ui._buildRects[a.id] = { x: cx, y: cy, w: cw, h: ch };
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /** 离线欢迎回来面板 */
  _drawWelcomePanel(ctx, state, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 56, ph = 220, px = 28, py = (DESIGN_H - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🌤 欢迎回来！', DESIGN_W / 2, py + 40, { size: 20, color: '#4A3B2A', weight: 'bold' });
    const r = state.offlineReport;
    if (r) {
      drawText(ctx, '离线期间农场也在成长：', DESIGN_W / 2, py + 80, { size: 13, color: getGameConfig().colors.textLight });
      if (r.readyCrops > 0) drawText(ctx, `🌾 ${r.readyCrops} 块作物成熟了`, DESIGN_W / 2, py + 110, { size: 15, color: '#5BA838' });
      if (r.readyWorkshop) drawText(ctx, '🔨 工坊成品已做好', DESIGN_W / 2, py + 135, { size: 15, color: '#5BA838' });
      if (r.readyAnimals > 0) drawText(ctx, `🐄 ${r.readyAnimals} 个动物舍有产物`, DESIGN_W / 2, py + 157, { size: 15, color: '#5BA838' });
      if (r.capped) drawText(ctx, '（离线收益已按8小时上限结算）', DESIGN_W / 2, py + 180, { size: 11, color: getGameConfig().colors.textLight });
    } else {
      drawText(ctx, '农场一切安好，快来看看吧！', DESIGN_W / 2, py + 110, { size: 14, color: getGameConfig().colors.textLight });
    }
    fillRoundRect(ctx, DESIGN_W / 2 - 60, py + ph - 52, 120, 40, 12, getGameConfig().colors.btnSuccess);
    drawText(ctx, '继续经营', DESIGN_W / 2, py + ph - 32, { size: 15, color: '#FFF', weight: 'bold' });
    // 热区扩大到 44px（D-10），视觉按钮保持 40px
    ui._welcomeBtn = { x: DESIGN_W / 2 - 60, y: py + ph - 56, w: 120, h: 44 };
  }

  /** 视觉特效：飘字（带淡出 + 上浮，描边保证任意背景可读） */
  _drawFx(ctx, ui) {
    if (!Array.isArray(ui.fx) || ui.fx.length === 0) return;
    for (const p of ui.fx) {
      const t = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = Math.min(1, t * 1.6); // 后 37% 时间开始淡出
      const scale = 0.8 + 0.2 * Math.min(1, (1 - t) * 6); // 出场短暂放大
      ctx.translate(p.x, p.y);
      ctx.scale(scale, scale);
      drawTextOutlined(ctx, p.text, 0, 0, {
        size: p.size, color: p.color, outline: p.outline ? 'rgba(40,26,12,0.85)' : 'transparent',
        weight: p.weight,
      });
      ctx.restore();
    }
  }

  /** Toast 提示 */
  _drawToast(ctx, toast, ui) {
    const alpha = Math.min(1, toast.remaining / 0.4);
    ctx.save();
    ctx.globalAlpha = alpha;
    const { w, h, y } = getGameConfig().layout.toast;
    const x = (DESIGN_W - w) / 2;
    // 注册 Toast 命中矩形：输入层据此吞掉落在提示条上的点击，避免穿透到
    // 下方的订单速览卡（Toast y=570 与订单卡 y=490..642 重叠，历史 bug：收获后点 Toast 误开订单弹窗）
    ui._toastRect = { x, y, w, h };
    fillRoundRect(ctx, x, y, w, h, 22, 'rgba(40,30,20,0.88)');
    drawText(ctx, toast.text, DESIGN_W / 2, y + h / 2, { size: 14, color: '#FFF', weight: 'bold' });
    ctx.restore();
  }
}

export default RenderSystem;
