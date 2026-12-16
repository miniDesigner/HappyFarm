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
import {
  getGameConfig, getCrop, getCrops, getGood, getRecipes, getAnimals, getAnimal, getDemoSteps,
  getBuildingCategories, getBuildingCategory, isUnlocked, getUnlockLevel,
  getPlacementConfig, getShopItem, getStallSlotConfig, getStallItemConfig, getMoruoMessageConfig,
  getFeatureBuildings,
} from '../data/ConfigLoader.js';
import {
  fillRoundRect, strokeRoundRect, fillCircle, drawText, drawTextOutlined,
  drawProgressBar, pointInRect, fillDiamond, strokeDiamond,
  fillSoilBlock, drawIsoCrop, fillWoodPanel,
} from '../utils/draw.js';
import { isoParams, gridToScreen } from '../utils/iso.js';
import { computeViewport } from '../utils/viewport.js';
import { drawPropLabel } from '../utils/scene.js';
import WxProfileService from '../services/WxProfileService.js';
import OpenDataBridge from '../services/OpenDataBridge.js';
import ComplianceService, {
  HEALTH_ADMONITION_LINES, AGE_RATING, LEGAL_DOCS, LEGAL_TABS,
} from '../services/ComplianceService.js';
import {
  drawSceneBackground, getSceneArtObjects, drawClearableObstacles,
  drawArtBarn, drawArtGranary, drawArtWorkshop, drawArtHouse,
  drawArtOrderBoard, drawArtLiveStock, drawArtShopItem, drawArtPen, drawArtStall, penAnimalOffset,
  drawArtFeatureBuilding, SCENE_SHOW,
} from '../utils/sceneArt.js';

// 设计分辨率
const DESIGN_W = 400;
const DESIGN_H = 720;

class RenderSystem {
  /**
   * @param {CanvasRenderingContext2D} ctx 画布上下文
   * @param {number} screenW 屏幕宽
   * @param {number} screenH 屏幕高
   * @param {Object|null} safeArea 安全区矩形；设计视口会等比映射进该区域
   */
  constructor(ctx, screenW, screenH, safeArea = null) {
    this.ctx = ctx;
    this.screenW = screenW;
    this.screenH = screenH;
    this.safeArea = safeArea;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.safeRect = null;
    // 农场世界与相机：世界层随相机平移，顶部栏/弹窗/Toast 固定在视口
    const worldCfg = getGameConfig().world || { width: DESIGN_W, height: DESIGN_H };
    this.world = {
      width: worldCfg.width,
      height: worldCfg.height,
      // 世界原点在定稿图 (667,384)，故可拖到负坐标查看主屋左侧的果园/牧场
      minX: worldCfg.minX ?? 0,
      minY: worldCfg.minY ?? 0,
    };
    this.camera = { x: 0, y: 0 };
    // v0.17：场景缩放（双指 pinch）。UI 层不缩放，只有世界层跟随 zoom。
    this.zoom = 1;
    this._computeViewport();
  }

  /** 场景缩放范围（设计口径：1=原始，0.6 缩小看全局，2.0 放大看细节） */
  static get ZOOM_MIN() { return 0.6; }
  static get ZOOM_MAX() { return 2.0; }

  /** 当前缩放下的可见世界尺寸 */
  _visibleSize() {
    return { w: DESIGN_W / this.zoom, h: this.viewH / this.zoom };
  }

  /**
   * 设置相机位置（自动夹紧到世界边界，禁止把画面拖出世界之外）
   * 下界可为负（定稿世界原点不在地图左上角），上界随 zoom 变化：
   * 放大后可见世界更小，相机可移动范围相应变大。
   * @returns {{x:number,y:number}} 夹紧后的相机坐标
   */
  setCamera(x, y) {
    const vis = this._visibleSize();
    const minX = this.world.minX, minY = this.world.minY;
    const maxX = Math.max(minX, minX + this.world.width - vis.w);
    const maxY = Math.max(minY, minY + this.world.height - vis.h);
    this.camera.x = Math.round(Math.min(maxX, Math.max(minX, x)));
    this.camera.y = Math.round(Math.min(maxY, Math.max(minY, y)));
    return { ...this.camera };
  }

  /**
   * 设计坐标 → 世界坐标（考虑场景缩放）。
   * 渲染世界层围绕视口中心缩放，这里做严格逆变换，保证渲染与命中同源。
   */
  designToWorld(dx, dy) {
    const cx = DESIGN_W / 2, cy = this.viewH / 2;
    return {
      x: this.camera.x + cx + (dx - cx) / this.zoom,
      y: this.camera.y + cy + (dy - cy) / this.zoom,
    };
  }

  /** 世界坐标 → 设计坐标（漂浮文字等世界层反馈回到视口时使用） */
  worldToDesign(wx, wy) {
    const cx = DESIGN_W / 2, cy = this.viewH / 2;
    return {
      x: cx + (wx - this.camera.x - cx) * this.zoom,
      y: cy + (wy - this.camera.y - cy) * this.zoom,
    };
  }

  /** 屏幕逻辑坐标 → 世界坐标（输入命中与渲染共用相机与缩放） */
  screenToWorld(sx, sy) {
    const p = this.screenToDesign(sx, sy);
    return this.designToWorld(p.x, p.y);
  }

  /**
   * 设置场景缩放。锚点为设计坐标，缩放前后该点对应的世界坐标保持不变
   * （即双指中点下的内容不跑掉），随后重新夹紧相机。
   * @returns {number} 夹紧后的 zoom
   */
  setZoom(next, anchor = null) {
    const z = Math.min(RenderSystem.ZOOM_MAX, Math.max(RenderSystem.ZOOM_MIN, next));
    if (Math.abs(z - this.zoom) < 1e-6) return this.zoom;
    const a = anchor || { x: DESIGN_W / 2, y: this.viewH / 2 };
    const before = this.designToWorld(a.x, a.y);
    this.zoom = z;
    const after = this.designToWorld(a.x, a.y);
    this.setCamera(this.camera.x + (before.x - after.x), this.camera.y + (before.y - after.y));
    return this.zoom;
  }

  /**
   * 计算等比缩放与居中偏移。
   * 关键：scale 是单一标量（contain 到安全区），scaleX === scaleY，
   * 因此任何界面都不会被纵向压缩；安全区外的区域只用于铺背景。
   */
  _computeViewport() {
    const vp = computeViewport(this.screenW, this.screenH, this.safeArea, DESIGN_W, DESIGN_H);
    this.scale = vp.scale;
    this.offsetX = vp.offsetX;
    this.offsetY = vp.offsetY;
    this.viewH = vp.viewH; // v0.11：动态设计高度，底边贴齐安全区底部
    this.safeRect = vp.safe;
  }

  /** 更新屏幕尺寸 / 安全区（与画布尺寸同步由上层负责） */
  resize(screenW, screenH, safeArea = this.safeArea) {
    this.screenW = screenW;
    this.screenH = screenH;
    this.safeArea = safeArea;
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
   * 设计坐标 → 屏幕逻辑坐标（wx.createUserInfoButton 的 style 用屏幕逻辑像素）
   */
  designToScreen(x, y) {
    return {
      left: this.offsetX + x * this.scale,
      top: this.offsetY + y * this.scale,
      scale: this.scale,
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

    // v0.89：启动 Loading 直接短路渲染，不注册任何热区，防止加载期误触场景
    if (ui.loading) {
      this._drawLoading(ctx, ui.loading);
      ctx.restore();
      return;
    }

    const colors = getGameConfig().colors;
    // 天空渐变背景（固定在视口，云朵随相机做视差）
    this._drawBackground(ctx, colors, ui);

    // ===== 世界层：随相机平移 + 双指缩放（地图大于视口，可拖动/缩放查看全景）=====
    // 世界层内注册的热区（_tileCenters / _bottomRects）均为世界坐标，
    // 输入层统一用 designToWorld() 换算后命中，渲染与输入共用相机与 zoom。
    // 围绕视口中心缩放：zoom=1 时退化为旧的「只平移」，保证既有布局不变。
    ctx.save();
    const cx = DESIGN_W / 2, cy = this.viewH / 2;
    ctx.translate(cx, cy);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-cx - this.camera.x, -cy - this.camera.y);
    // v0.25：地面/道路/水面固定为背景图层；其余场景物件统一按世界坐标 y 深度排序绘制。
    drawSceneBackground(ctx);
    ui._movableRects = {};                 // v0.18：每帧重建可移动实体热区（地块/默认建筑/放置建筑）
    ui._tileCenters = {};
    ui._bottomRects = {};
    ui._placedBuildingRects = {};
    // v0.55：访问好友时整屏切换到好友农场场景，自己的场景热区一律不注册。
    const visitingFriend = !!(state.social && state.social.visiting);
    const wechatVisit = visitingFriend && state.social.visiting.source === 'wechat';
    if (visitingFriend) {
      ui._modalRect = null;
      ui._modalClose = null;
      // v0.88：微信好友农场由开放域绘制，主域只贴 sharedCanvas，不再画自己的场景
      if (!wechatVisit) this._drawFriendWorld(ctx, state, ui);
    } else {
      const sceneQueue = this._buildSceneQueue(ctx, state, ui);
      for (const obj of sceneQueue) obj.draw(ctx);
      this._drawPlacementPreview(ctx, state, ui); // 放置/重摆预览始终盖在场景物件之上
    }
    ctx.restore();

    // ===== UI 层：固定在视口，不随相机移动 =====
    // 微信好友场景的顶部信息条由开放域画在 sharedCanvas 上，主域顶栏跳过避免重叠
    if (!wechatVisit) this._drawTopBar(ctx, state);
    if (visitingFriend) {
      if (wechatVisit) {
        this._drawWechatFriendFarm(ctx, ui);
      } else {
        // v0.57：好友场景可拖动浏览，摊位不再默认展开；只留顶部信息条 + 底部轻提示。
        // 商品热区每帧重建，仅在点击好友摊位打开弹窗后注册。
        ui._friendGoodRects = {};
        this._drawFriendVisitHud(ctx, state, ui);
        if (ui.panel === 'friendStall') this._drawFriendStallPanel(ctx, state, ui);
        else this._drawFriendVisitHint(ctx, ui);
      }
    } else {
      this._drawDemoHud(ctx, state);   // 十一步 Demo 当前目标条（不注册热区、不吞点击）
      this._drawSystemButtons(ctx, ui); // v0.8：左下角商店系统按钮（固定视口，热区为屏幕坐标）
      this._drawZoomBadge(ctx, ui);     // v0.49：缩放倍率反馈（1.4s 淡出，不注册热区）
      // ===== 特殊建筑弹窗（住房 / 订单）：v0.45 仅这两类保留居中模态 =====
      if (ui.panel === 'orders') this._drawOrdersPanel(ctx, state, ui);
      if (ui.panel === 'player') this._drawPlayerPanel(ctx, state, ui); // v0.39：住房 → 玩家信息
      if (ui.panel === 'friends') this._drawFriendsPanel(ctx, state, ui); // v0.54：好友列表
      // v0.64：Demo STEP12 摩若来信（模态消息框，读到即推进步骤）
      if (ui.panel === 'moruoMessage') this._drawMoruoMessagePanel(ctx, state, ui);
      if (ui.panel === 'newspaper') this._drawNewspaperPanel(ctx, state, ui); // v0.59：农场邮报
      if (ui.panel === 'stall') this._drawStallPanel(ctx, state, ui); // v0.56：8 槽经营弹窗
      if (ui.panel === 'stallSetup') this._drawStallSetupPanel(ctx, state, ui); // v0.56：上架配置
      // ===== 普通建筑底部操作栏（GDD §4.36）：点建筑 → 下方出栏 → 栏内点操作 =====
      if (ui.panel === 'granary') this._drawGranaryPanel(ctx, state, ui);
      if (ui.panel === 'inventory') this._drawInventoryPanel(ctx, state, ui);
      if (ui.panel === 'recipe') this._drawRecipePanel(ctx, state, ui);
      if (ui.panel === 'feedmill') this._drawFeedMillPanel(ctx, state, ui);
      if (ui.panel === 'ranch') this._drawRanchPanel(ctx, state, ui);
      // 播种 / 农田处理（地块仍沿用底部抽屉，交互规则一致）
      if (ui.panel === 'plant') this._drawPlantPanel(ctx, state, ui);
      if (ui.panel === 'crop') this._drawCropPanel(ctx, state, ui);
      if (ui.panel === 'obstacle') this._drawObstaclePanel(ctx, state, ui); // v0.78 P0-B：清障面板
      if (ui.panel === 'build') this._drawBuildPanel(ctx, state, ui);
      if (ui.panel === 'shop') this._drawShopPanel(ctx, state, ui);
      if (ui.panel === 'business') this._drawBusinessPanel(ctx, state, ui); // v0.80 长线经营
      if (ui.panel === 'businessSell') this._drawBusinessSellPanel(ctx, state, ui); // v0.80 渠道出售
      // 放置模式：屏幕层取消胶囊（世界层的半透明预览在上方已绘制）
      this._drawPlacementCancel(ctx, ui);
      // v0.31：长按计时中的抓取反馈（跟随对象顶部，UI 层不随相机缩放）
      this._drawLongPressProgress(ctx, ui);
      // 拖动提示（仅主场景、初始视角显示，不注册热区、不吞点击）
      if (!ui.panel && state.settings?.panHint !== false) this._drawPanHint(ctx, ui); // v0.39：设置项联动
    }
    // 提示 Toast：模态面板打开时上移到窗体上方，避免遮挡面板按钮（如建造面板第三行）
    if (ui.toast) {
      const ty = (ui.panel && ui._modalRect) ? Math.max(70, ui._modalRect.y - 52) : null;
      this._drawToast(ctx, ui.toast, ui, ty);
    } else ui._toastRect = null;
    // 离线欢迎回来
    if (ui.panel === 'welcome' && !visitingFriend) this._drawWelcomePanel(ctx, state, ui);
    // 视觉特效（飘字）—— 置于最上层
    this._drawFx(ctx, ui);
    // v0.90：适龄确认弹窗（规范 B-1）置于最顶层，遮罩+官方图标+健康忠告
    if (ui.ageConfirm && ui.panel !== 'legal') this._drawAgeConfirm(ctx, ui);
    // 合规入口（用户协议 / 隐私政策 / 实名引导）：可从适龄弹窗或玩家信息面板打开，
    // 永远画在最上层，保证从适龄弹窗进入时不会被遮罩挡住。
    if (ui.panel === 'legal') this._drawLegalPanel(ctx, ui);

    ctx.restore();
  }

  /**
   * v0.90 适龄提示确认弹窗（规范 B-1）：复用 Loading 的官方 8+ 图标资源，
   * 玩家确认后才进入 Stage C 隐私授权链路。热区由本方法注册，与绘制同源。
   */
  _drawAgeConfirm(ctx, ui) {
    ctx.fillStyle = 'rgba(20,36,26,0.62)';
    ctx.fillRect(0, 0, DESIGN_W, this.viewH);

    const w = 316, h = 424, x = (DESIGN_W - w) / 2, y = (this.viewH - h) / 2;
    fillWoodPanel(ctx, x, y, w, h, 20);
    drawText(ctx, '适龄提示', DESIGN_W / 2, y + 28, {
      size: 19, color: '#4A3B2A', weight: 'bold',
    });

    // 官方 CADPA 8+ 原图（与 Loading 同资源）
    const iconW = 88, iconH = 109, ix = (DESIGN_W - iconW) / 2, iy = y + 46;
    const ageIcon = ComplianceService.getAgeIcon();
    if (ageIcon) {
      ctx.drawImage(ageIcon, ix, iy, iconW, iconH);
    } else {
      fillRoundRect(ctx, ix, iy, iconW, iconH, 10, '#2E9E5B');
      drawText(ctx, AGE_RATING, DESIGN_W / 2, iy + iconH / 2, {
        size: 32, color: '#FFFFFF', weight: 'bold',
      });
    }

    HEALTH_ADMONITION_LINES.forEach((line, i) => {
      drawText(ctx, line, DESIGN_W / 2, y + 182 + i * 21, {
        size: 11, color: '#5A4A32',
      });
    });
    drawText(ctx, `本游戏适合 ${AGE_RATING.replace('+', '')} 周岁及以上玩家`, DESIGN_W / 2, y + 278, {
      size: 12, color: '#2E7A3B', weight: 'bold',
    });

    // 实名认证引导（微信平台统一实名，本按钮只做查询引导，不收集身份信息）
    const rw = 236, rh = 34, rx = (DESIGN_W - rw) / 2, ry = y + 298;
    fillRoundRect(ctx, rx, ry, rw, rh, 10, '#F4E6C4');
    strokeRoundRect(ctx, rx, ry, rw, rh, 10, '#C9A24B', 1.5);
    drawText(ctx, '实名认证引导', DESIGN_W / 2, ry + rh / 2, {
      size: 14, color: '#8A5A20', weight: 'bold',
    });
    ui._ageRealNameRect = { x: rx, y: ry, w: rw, h: rh };

    const bw = 236, bh = 42, bx = (DESIGN_W - bw) / 2, by = y + h - 62;
    fillRoundRect(ctx, bx, by, bw, bh, 12, '#2E7A3B');
    drawText(ctx, '已知悉，进入游戏', DESIGN_W / 2, by + bh / 2, {
      size: 16, color: '#FFFFFF', weight: 'bold',
    });
    ui._ageConfirmRect = { x: bx, y: by, w: bw, h: bh };
  }

  /**
   * 合规入口面板：用户协议 / 隐私政策 / 实名认证与防沉迷。
   * 数据来自 ComplianceService.LEGAL_DOCS，与申报材料同口径；热区与绘制同源。
   */
  _drawLegalPanel(ctx, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 20, ph = Math.min(this.viewH - 40, 520);
    const px = 10, py = (this.viewH - ph) / 2;
    fillWoodPanel(ctx, px, py, pw, ph, 18);
    ui._legalRect = { x: px, y: py, w: pw, h: ph };

    const active = LEGAL_TABS.includes(ui.legalTab) ? ui.legalTab : LEGAL_TABS[0];
    ui.legalTab = active;
    const tabW = (pw - 28) / 3;
    ui._legalTabRects = {};
    LEGAL_TABS.forEach((key, i) => {
      const tx = px + 14 + i * tabW, ty = py + 12;
      const on = key === active;
      fillRoundRect(ctx, tx, ty, tabW - 4, 30, 8, on ? '#2E7A3B' : '#EFE1BD');
      drawText(ctx, LEGAL_DOCS[key].title, tx + (tabW - 4) / 2, ty + 15, {
        size: 11, color: on ? '#FFFFFF' : '#6B5B49', weight: on ? 'bold' : 'normal',
      });
      ui._legalTabRects[key] = { x: tx, y: ty, w: tabW - 4, h: 30 };
    });

    const doc = LEGAL_DOCS[active];
    drawText(ctx, doc.title, DESIGN_W / 2, py + 62, {
      size: 15, color: '#4A3B2A', weight: 'bold',
    });
    let lineY = py + 86;
    doc.lines.forEach((line) => {
      if (!line) { lineY += 8; return; }
      drawText(ctx, line, px + 20, lineY, {
        size: 10, color: '#5A4A32', align: 'left',
      });
      lineY += 17;
    });

    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 16, { size: 13, color: '#6B5B49' });
    ui._legalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 40, w: 100, h: 32 };
  }

  /**
   * v0.89 启动 Loading 画面。
   * 不依赖 GameState——state.init() 之前就要能画，避免白屏。
   * @param {{text?:string, progress?:number}} loading
   */
  drawLoading(loading = {}) {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = '#5BA8D4';
    ctx.fillRect(0, 0, this.screenW, this.screenH);
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);
    this._drawLoading(ctx, loading);
    ctx.restore();
  }

  /** Loading 内容层（调用方已完成清屏与视口变换） */
  _drawLoading(ctx, loading) {
    this._drawBackground(ctx, getGameConfig().colors, { time: 0 });
    const cx = DESIGN_W / 2;
    const cy = this.viewH / 2;
    ctx.fillStyle = 'rgba(24,52,38,0.32)';
    ctx.fillRect(0, 0, DESIGN_W, this.viewH);

    // v0.90：主木牌上移，给底部合规条留出空间（规范 B-1 强制常驻）
    const cw = 280, ch = 172, x = cx - cw / 2, y = cy - ch / 2 - 52;
    fillWoodPanel(ctx, x, y, cw, ch, 18);
    drawText(ctx, '🌾', cx, y + 42, { size: 36 });
    drawText(ctx, '真心农场', cx, y + 80, { size: 24, color: '#4A3B2A', weight: 'bold' });
    drawText(ctx, loading.text || '正在进入农场…', cx, y + 106,
      { size: 12, color: '#7A6A52' });
    const p = Math.max(0, Math.min(1, Number(loading.progress) || 0));
    drawProgressBar(ctx, x + 28, y + 128, cw - 56, 10, p, 'rgba(0,0,0,0.14)', '#2E7A3B');
    drawText(ctx, `${Math.round(p * 100)}%`, cx, y + 156, { size: 10, color: '#9A8A72' });

    this._drawComplianceStrip(ctx);
  }

  /**
   * v0.90：《健康游戏忠告》全文 + CADPA 官方 8+ 标识常驻条（规范 B-1）。
   * 图标取自包内 assets/age-rating/CADPA_8plus.png（官方原件逐字节复制，非手绘）；
   * 首帧图片未就绪时用 8+ 文字占位，加载完成后下一帧自动替换为原图。
   */
  _drawComplianceStrip(ctx) {
    const h = 128, y = this.viewH - h - 12;
    fillRoundRect(ctx, 16, y, DESIGN_W - 32, h, 12, 'rgba(255,252,240,0.94)');
    strokeRoundRect(ctx, 16, y, DESIGN_W - 32, h, 12, '#C9A24B', 1.5);

    // 官方适龄标识（规范最小边长 ≥ 屏幕最小边 1/10 = 40px）
    const iconSize = 48, ix = 26, iy = y + (h - iconSize) / 2;
    const ageIcon = ComplianceService.getAgeIcon();
    if (ageIcon) {
      ctx.drawImage(ageIcon, ix, iy, iconSize, iconSize * (1070 / 864));
    } else {
      fillRoundRect(ctx, ix, iy + 4, iconSize, iconSize - 8, 8, '#2E9E5B');
      drawText(ctx, AGE_RATING, ix + iconSize / 2, iy + iconSize / 2, {
        size: 20, color: '#FFFFFF', weight: 'bold',
      });
    }

    // 健康游戏忠告标题 + 四行全文（官方逐字）
    const tx = ix + iconSize + 14, ty = y + 18;
    drawText(ctx, '健康游戏忠告', tx, ty, {
      size: 11, color: '#8A5A20', weight: 'bold', align: 'left',
    });
    HEALTH_ADMONITION_LINES.forEach((line, i) => {
      drawText(ctx, line, tx, ty + 20 + i * 21, {
        size: 10, color: '#5A4A32', align: 'left',
      });
    });
  }

  /** 绘制渐变天空背景 */
  _drawBackground(ctx, colors, ui) {
    const t = ui?.time || 0;
    const grad = ctx.createLinearGradient(0, 0, 0, this.viewH);
    grad.addColorStop(0, '#8FD8F5');
    grad.addColorStop(0.45, '#C8EFA8');
    grad.addColorStop(1, '#7CC24A');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, DESIGN_W, this.viewH);
    // 太阳（缓慢呼吸光晕）
    const glow = 30 + Math.sin(t * 1.5) * 2.5;
    fillCircle(ctx, DESIGN_W - 48, 92, glow + 10, 'rgba(255,240,170,0.22)');
    fillCircle(ctx, DESIGN_W - 48, 92, glow, 'rgba(255,240,170,0.9)');
    // 云朵：缓慢横向漂移 + 相对相机 0.15x 视差，强化 2.5D 空间层次
    const d1 = ((t * 5) % 520);
    const d2 = ((t * 3.2 + 260) % 520);
    const shiftX = this.camera.x * 0.15, shiftY = this.camera.y * 0.1;
    this._drawCloud(ctx, ((70 + d1) % 520) - 60 - shiftX, 90 - shiftY, 1.0);
    this._drawCloud(ctx, ((250 + d2) % 520) - 60 - shiftX, 140 - shiftY, 0.7);
  }

  /**
   * v0.49 缩放倍率提示：双指缩放期间及结束后 1.4s 显示当前倍率，
   * 固定在 UI 层（不随相机/zoom 缩放），不注册热区、不吞点击。
   * 面板绘制在其后，因此弹窗打开时会被自然盖住。
   */
  _drawZoomBadge(ctx, ui) {
    const badge = ui._zoomBadge;
    const left = badge ? badge.until - (ui.time || 0) : 0;
    const visible = left > 0;
    ui._zoomBadgeVisible = visible;
    if (!visible) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, left / 0.4);
    const w = 92, h = 24, x = DESIGN_W - w - 12, y = 154;
    fillRoundRect(ctx, x, y, w, h, 12, 'rgba(48,64,36,0.80)');
    drawText(ctx, `缩放 ${badge.text}`, x + w / 2, y + h / 2, {
      size: 11, color: '#FFF6E0', weight: 'bold',
    });
    ctx.restore();
  }

  /** 拖动提示：初始视角、无弹窗时显示在视口底部，纯装饰不注册热区 */
  _drawPanHint(ctx, ui) {
    if (this.camera.x !== 0 || this.camera.y !== 0) return;
    ctx.save();
    ctx.globalAlpha = 0.72;
    fillRoundRect(ctx, DESIGN_W / 2 - 120, this.viewH - 34, 240, 24, 12, 'rgba(48,64,36,0.78)');
    drawText(ctx, '点空地选种 · 空白处拖动查看', DESIGN_W / 2, this.viewH - 18, {
      size: 11, color: '#FFF6E0', weight: 'bold',
    });
    ctx.restore();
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

  /**
   * 左下角系统按钮：商店 + 好友（v0.82 起只保留这两个）。
   * 固定在视口，不随相机移动、不占用场景与放置判定；热区注册在 _systemButtonRects（屏幕设计坐标）。
   * 放置/重摆时隐藏，避免与落点操作和取消胶囊互相干扰。
   */
  _drawSystemButtons(ctx, ui) {
    // v0.11：按钮距视口底部距离固定（原 720-608=112），视口纵向延展时跟随下移
    // v0.54：商店右侧新增好友入口，两者共用同一套热区与绘制规则
    const buttons = getGameConfig().layout.systemButtons || {};
    const defs = {
      shop: { icon: '🛒', label: '商店', stroke: '#3E8ECC', color: '#2C5F86' },
      friends: { icon: '👥', label: '好友', stroke: '#4E9E68', color: '#2E6B45' },
      // v0.82：邮报/经营已实体化为场景建筑，系统按钮只留商店与好友
    };
    ui._systemButtonRects = {};
    if (ui.placement || ui._reposition) return;
    const cam = this.camera;
    const pr = ui._pressed;
    for (const [id, cfg] of Object.entries(buttons)) {
      const def = defs[id] || { icon: '📦', label: id, stroke: '#3E8ECC', color: '#2C5F86' };
      const btn = { ...cfg, y: this.viewH - (DESIGN_H - cfg.y) };
      ui._systemButtonRects[id] = { x: btn.x, y: btn.y, w: btn.w, h: btn.h };
      const pressed = pr && pointInRect(pr.x - cam.x, pr.y - cam.y, btn.x, btn.y, btn.w, btn.h);
      const mx = btn.x + btn.w / 2, my = btn.y + btn.h / 2;
      ctx.save();
      if (pressed) { ctx.translate(mx, my); ctx.scale(0.94, 0.94); ctx.translate(-mx, -my); }
      fillRoundRect(ctx, btn.x + 2, btn.y + 4, btn.w, btn.h, 16, 'rgba(30,45,24,0.28)');
      fillRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, 16, 'rgba(255,255,255,0.95)');
      strokeRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, 16, def.stroke, 2.5);
      drawText(ctx, def.icon, mx, btn.y + 28, { size: 26 });
      drawText(ctx, def.label, mx, btn.y + 56, { size: 12, color: def.color, weight: 'bold' });
      ctx.restore();
    }
  }

  /**
   * 顶部资源栏（v0.40：等级胶囊回归 + 金币 + 钻石）
   * 等级胶囊 x=18..122（含徽章底图、Lv 数值、经验进度条），金币 x=130..198，钻石 x=206..274，
   * 背景 x=8..284；胶囊高 28、背景高 52，上下内边距各 12。
   */
  _drawTopBar(ctx, state) {
    const top = getGameConfig().layout.topBar;
    fillRoundRect(ctx, 8, top.y, 276, top.h, 14, 'rgba(255,255,255,0.92)');
    this._drawLevelBadge(ctx, 18, 36, state);
    // 金币：与等级胶囊间隔 8，中心 x = 18 + 104 + 8 + 34 = 164
    this._drawCurrency(ctx, 164, 36, '🪙', state.player.gold, '#FFC93C');
    // 钻石：与金币间隔 8
    this._drawCurrency(ctx, 240, 36, '💎', state.player.diamonds, '#5BD0E8');
  }

  /**
   * v0.40：等级胶囊——圆形徽章底图图标 + 等级数值 + 经验进度条。
   * 数据取 state.getLevelInfo()（player.totalExp 派生），与玩家信息面板同源；
   * 满级时进度条画满，避免空槽看起来像「进度丢失」。
   */
  _drawLevelBadge(ctx, x, y, state) {
    const info = state.getLevelInfo?.() || state.player.getLevelInfo();
    const w = 104, h = 28;
    fillRoundRect(ctx, x, y - h / 2, w, h, 14, '#FFF4DC');
    strokeRoundRect(ctx, x, y - h / 2, w, h, 14, '#E0B96A', 2);
    fillCircle(ctx, x + 18, y, 12, '#F2D49B'); // 徽章底图
    drawText(ctx, '🌾', x + 18, y, { size: 13 }); // 底图图标
    drawText(ctx, `Lv.${info.level}`, x + 36, y - 5,
      { size: 12, color: '#4A3B2A', weight: 'bold', align: 'left' });
    const expDone = info.next ? Math.max(0, state.player.totalExp - (info.current || 0)) : 0;
    const expNeed = info.next ? Math.max(1, info.next - (info.current || 0)) : 1;
    const ratio = info.next ? Math.min(1, expDone / expNeed) : 1;
    drawProgressBar(ctx, x + 36, y + 2, w - 46, 6, ratio,
      'rgba(0,0,0,0.16)', '#7A8B69');
  }

  /** 单个货币显示 */
  _drawCurrency(ctx, x, y, icon, value, color) {
    fillRoundRect(ctx, x - 34, y - 14, 68, 28, 14, '#FFF8E7');
    strokeRoundRect(ctx, x - 34, y - 14, 68, 28, 14, color, 2);
    drawText(ctx, icon, x - 20, y, { size: 15 });
    drawText(ctx, String(value), x + 8, y, { size: 15, color: '#4A3B2A', weight: 'bold' });
  }

  /**
   * 五步 Demo 目标条（GDD v0.4 / v0.53）
   * 固定在顶部资源栏下方，文案由 GameState.getDemoView 提供，与流程状态单一来源。
   */
  _drawDemoHud(ctx, state) {
    if (typeof state.getDemoView !== 'function') return;
    const d = state.getDemoView();
    // v0.60：目标条保持 42px，第一行 11 步引导（短文案），第二行量化进度 + 一次性奖励
    fillRoundRect(ctx, 8, 66, 372, 42, 10,
      d.completed ? 'rgba(46,122,59,0.94)' : 'rgba(48,78,58,0.90)');
    drawText(ctx, d.text, 18, 78, { size: 11, color: '#FFFFFF', align: 'left' });
    // 耕地计数（v0.22 起随种植块真正动态新增）
    drawText(ctx, `${state.tiles.length} 田`, 374, 78, { size: 11, color: '#FFE9A8', align: 'right' });
    const detail = d.completed ? `${getDemoSteps().length} 步闭环已达成 · 可继续经营农场`
      : [d.progress, d.rewardText].filter(Boolean).join(' · ');
    drawText(ctx, detail, 18, 96, { size: 9, color: '#D8ECD4', align: 'left' });
  }

  /**
   * v0.25：构建场景物件深度队列。
   * 背景层（地面/道路/水面）已由 drawSceneBackground 单独绘制，不在此队列内。
   * 其余物件统一以「地面锚点的世界 y」为深度，小的（远处）先画、大的（近处）后画。
   * 热区注册也在收集阶段完成，与最终绘制顺序解耦，避免排序影响点击命中。
   */
  _buildSceneQueue(ctx, state, ui) {
    const queue = [];
    // v0.32：住房进入可重摆白名单后由 _drawSceneProps 按存档位置绘制，
    // 这里跳过静态美术副本；v0.35 关闭抓取后 houseMovable=false，静态副本自动恢复。
    const houseMovable = (getPlacementConfig().movableSceneProps || []).includes('house');
    for (const obj of getSceneArtObjects(ui?.time || 0)) {
      if (houseMovable && obj.key === 'house') continue;
      queue.push(obj);
    }
    this._drawObstacles(ctx, state, ui, queue);       // v0.22：未清理的树/石障碍（Demo 通路）
    this._drawLongTermObstacles(ctx, state, ui, queue); // v0.78 P0-B：长线障碍 110 个
    this._drawFarm(ctx, state, ui, queue);            // 玩法地块（覆盖定稿核心农田位置）
    this._drawSceneProps(ctx, state, ui, queue);      // 粮仓/仓库/订单板入口
    this._drawFeatureBuildings(ctx, state, ui, queue); // v0.82：邮报/渠道/繁华/成就/图鉴建筑
    this._drawPlacedBuildings(ctx, state, ui, queue); // 商店购买的建筑（可长按重摆）
    // 稳定排序：同深度保持添加顺序（定稿稿原有叠放次序）
    return queue.sort((a, b) => a.depth - b.depth);
  }

  /**
   * v0.22：绘制尚未清理的树/石障碍，并挂「可清理」提示标。
   * 清理后不再绘制，对应位置即可自由建造（与 canPlaceAt 的禁放圈同源）。
   */
  _drawObstacles(ctx, state, ui, queue) {
    // v0.29：障碍视觉先撤掉（禁放判定仍在 GameState 中生效），后续布置时改 SCENE_SHOW.obstacles。
    if (!SCENE_SHOW.obstacles) return;
    const obstacles = getPlacementConfig().clearableObstacles || [];
    const cleared = state.clearedObstacles || [];
    const remaining = obstacles.filter(o => !cleared.includes(o.id));
    const t = ui?.time || 0;
    for (const o of remaining) {
      // v0.25：障碍与其他场景物件一起按自身 y 深度排序，不再一次性盖在最上层
      queue.push({
        depth: o.cy,
        draw: (c) => {
          drawClearableObstacles(c, [o]);
          const bx = o.cx, by = o.cy - (o.kind === 'tree' ? 82 : 30);
          const pulse = 0.75 + Math.sin(t * 2 + o.cx) * 0.12;
          c.save();
          c.globalAlpha = pulse;
          fillRoundRect(c, bx - 20, by - 11, 40, 22, 11, 'rgba(255,250,230,0.95)');
          drawText(c, '可清理', bx, by, { size: 10, color: '#7A5A2A', weight: 'bold' });
          c.restore();
        },
      });
    }
  }

  /**
   * v0.78 P0-B：长线障碍（110 个/5 种）绘制 + 点击热区注册。
   * 热区用世界坐标（与 _tileCenters/_bottomRects 一致），美术绘制时加 viewOrigin 偏移。
   * 与 Demo 的 3 个障碍（_drawObstacles）完全隔离。
   */
  _drawLongTermObstacles(ctx, state, ui, queue) {
    ui._obstacleRects = {};
    if (typeof state.getRemainingLongTermObstacles !== 'function') return;
    const wc = getGameConfig().world;
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const t = ui?.time || 0;
    const remaining = state.getRemainingLongTermObstacles();
    for (const o of remaining) {
      const r = o.r || 36;
      // 世界坐标热区（点击命中用），足够大的触摸区
      ui._obstacleRects[o.id] = { x: o.cx - r, y: o.cy - r * 1.6, w: r * 2, h: r * 2.3, key: o.id };
      queue.push({
        depth: o.cy,
        draw: (c) => {
          drawClearableObstacles(c, [o]);
          // 「可清理」脉冲标：仅在该障碍进入视口时绘制由裁剪自然处理
          const pulse = 0.7 + Math.sin(t * 2 + o.cx) * 0.12;
          c.save();
          c.globalAlpha = pulse;
          fillRoundRect(c, ax(o.cx) - 24, ay(o.cy) - (o.kind === 'bigTree' ? 100 : 44), 48, 20, 10, 'rgba(255,250,230,0.92)');
          drawText(c, '点击清理', ax(o.cx), ay(o.cy) - (o.kind === 'bigTree' ? 90 : 34),
            { size: 10, color: '#7A5A2A', weight: 'bold' });
          c.restore();
        },
      });
    }
  }

  /** 绘制 2.5D 农场（等距菱形地块阵列，画家算法保证遮挡正确） */
  _drawFarm(ctx, state, ui, queue) {
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const p = isoParams(cfg.iso);
    const now = state.now();

    // 定稿场景已铺满整块草地，地块不再使用「悬浮草平台」；
    // 仅铺一层柔和投影把可交互田区从草地上托起来，风格与定稿装饰田一致。
    const center = gridToScreen((cols - 1) / 2, (rows - 1) / 2, p);
    const platHW = p.halfW * (cols + 0.9);
    const platHH = p.halfH * (rows + 0.9);
    fillDiamond(ctx, center.x, center.y + 14, platHW * 0.97, platHH * 0.97, 'rgba(30,58,18,0.12)');

    // v0.18：每块地是独立可移动单元，按实体自身 y 深度排序（画家算法）
    ui._tileCenters = ui._tileCenters || {};
    ui._movableRects = ui._movableRects || {};
    const orderedTiles = [...state.tiles].sort((a, b) => (a.cy - b.cy) || (a.index - b.index));
    for (const tile of orderedTiles) {
      const idx = tile.index;
      const x = tile.cx, y = tile.cy;
      ui._tileCenters[idx] = { x, y };
      ui._movableRects[`t:${idx}`] = {
        x: x - p.halfW, y: y - p.halfH,
        w: p.halfW * 2, h: p.halfH * 2 + p.depth,
        key: `t:${idx}`, kind: 'tile', name: `地块 ${idx + 1}`,
      };
      // v0.22：锁地块设定已删除，所有地块一律画成可播种空地/作物，不再有荒地+🔒
      // v0.25：地块作为场景物件入队，与树/建筑按 y 深度统一排序
      queue.push({ depth: tile.cy, draw: (c) => this._drawTile(c, tile, x, y, p, now, ui, idx) });
    }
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
      // 照料状态角标：干燥/肥力不足/生虫，提示玩家该地块需要处理
      // 位置沿地块左上角依次排开，只在状态成立时显示
      const care = [
        { on: typeof tile.isDry === 'function' && tile.isDry(now), icon: '💧', color: '#4FA8E0' },
        { on: typeof tile.isLowFertility === 'function' && tile.isLowFertility(now), icon: '🌱', color: '#9B6B2F' },
        { on: typeof tile.hasPest === 'function' && tile.hasPest(now), icon: '🐛', color: '#C0503A' },
      ].filter(c => c.on);
      care.forEach((c, ci) => {
        const ix = x - p.halfW * 0.62 + ci * 17;
        const iy = y - p.halfH - 10;
        fillCircle(ctx, ix, iy, 8, 'rgba(255,255,255,0.92)');
        drawText(ctx, c.icon, ix, iy, { size: 10 });
      });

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

  /** 场景部件入口：谷仓(仓库)/工坊(加工)/订单板(订单)/牲畜棚(牧场)，完全融入农场场景 */
  _drawSceneProps(ctx, state, ui, queue) {
    const cfg = getGameConfig();
    const props = cfg.layout.sceneProps;
    const wc = cfg.world;
    ui._movableRects = ui._movableRects || {};
    const movableProps = getPlacementConfig().movableSceneProps || [];
    // 入口绘制函数使用定稿图坐标；热区使用世界坐标。此处做单向换算。
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const pr = ui._pressed;

    // ---- 状态角标计算 ----
    // v0.77：加工坊固定入口已移除，进度与角标由商店落地建筑自行绘制；这里只保留订单角标。
    // 订单：可交付订单数
    const readyOrders = state.getOrderViews().filter(o => o.canComplete).length;
    const orderRefresh = state.getOrderRefreshView();
    // 池空时徽标显示倒计时，玩家在场景里也能看到订单板正在备新单
    const orderBadge = readyOrders > 0 ? String(readyOrders)
      : (orderRefresh.refreshing ? `${orderRefresh.remaining}s` : null);
    const pressed = (rect) => pr && pointInRect(pr.x, pr.y, rect.x, rect.y, rect.w, rect.h);

    // v0.25：入口建筑以自身 y 入队，与树/地块/商店建筑按坐标统一遮挡；
    // 热区注册仍在收集阶段完成，绘制顺序变化不影响点击命中。
    const pushProp = (prop, rect, drawArt, label, labelOpts = {}) => {
      queue.push({
        depth: prop.cy,
        draw: (c) => {
          c.save();
          if (pressed(rect)) {
            c.translate(prop.cx, prop.cy); c.scale(0.94, 0.94); c.translate(-prop.cx, -prop.cy);
          }
          drawArt(c);
          c.restore();
          drawPropLabel(c, prop.cx, prop.cy + 50, label, { ...labelOpts, pressed: pressed(rect) });
        },
      });
    };

    // ---- 0) 玩家住房（v0.32 临时可重摆；v0.35 起分支惰性，静态美术接管）----
    if (SCENE_SHOW.artHouse && movableProps.includes('house')) {
      const house = state.getPropPosition('house') || props.house;
      const houseRect = { x: house.cx - house.w / 2, y: house.cy - house.h / 2, w: house.w, h: house.h };
      ui._movableRects['s:house'] = { ...houseRect, key: 's:house', kind: 'prop', name: '住房' };
      // 美术锚点就是 cy（世界坐标），与静态版本的 depth = 600-384 = 216 完全一致
      pushProp(house, houseRect,
        (c) => drawArtHouse(c, ax(house.cx), ay(house.cy)), '住房');
    }

    // ---- 1) 谷仓 = 仓库 ----
    const barn = state.getPropPosition('barn') || props.barn;
    const barnRect = { x: barn.cx - barn.w / 2, y: barn.cy - barn.h / 2, w: barn.w, h: barn.h };
    if (movableProps.includes('barn')) ui._movableRects['s:barn'] = { ...barnRect, key: 's:barn', kind: 'prop', name: '仓库' };
    // 每帧重建热区：Demo 中未建成的加工坊不注册入口（避免幽灵点击）
    ui._bottomRects = {};

    // ---- 0) 粮仓 = 农作物存储（系统默认建筑）----
    const granary = state.getPropPosition('granary') || props.granary;
    const granaryRect = { x: granary.cx - granary.w / 2, y: granary.cy - granary.h / 2, w: granary.w, h: granary.h };
    ui._bottomRects.granary = granaryRect;
    if (movableProps.includes('granary')) ui._movableRects['s:granary'] = { ...granaryRect, key: 's:granary', kind: 'prop', name: '粮仓' };
    pushProp(granary, granaryRect,
      (c) => drawArtGranary(c, ax(granary.cx), ay(granary.cy + 16)), '粮仓');

    ui._bottomRects.inventory = barnRect;
    pushProp(barn, barnRect,
      (c) => drawArtBarn(c, ax(barn.cx), ay(barn.cy + 16)), '仓库');

    // v0.77：工坊固定入口已移除。加工坊只能从商店购买并拖入场景，
    // 由 _drawPlacedBuildings() 注册 recipe 热区并绘制进度；此处不再有隐藏的第二入口。

    // ---- 3) 订单板 = 订单（v0.32 临时：跟随重摆位置）----
    const board = state.getPropPosition('orderBoard') || props.orderBoard;
    const boardRect = { x: board.cx - board.w / 2, y: board.cy - board.h / 2, w: board.w, h: board.h };
    ui._bottomRects.orders = boardRect;
    ui._orderPreviewRect = boardRect; // 兼容既有测试与收获守卫热区引用（历史「订单速览卡」）
    if (movableProps.includes('orderBoard')) ui._movableRects['s:orderBoard'] = { ...boardRect, key: 's:orderBoard', kind: 'prop', name: '订单板' };
    pushProp(board, boardRect,
      (c) => drawArtOrderBoard(c, ax(board.cx), ay(board.cy + 16)), '订单',
      { badge: orderBadge, badgeColor: '#E8604C' });

    // ---- 4) 玩家默认摊位（v0.54 社交：展示/售卖自己的商品）----
    // v0.77：摊位固定读取配置默认位置（由实机存档标定），不再注册长按重摆热区。
    // 仍走 getPropPosition()：stall 已不在白名单，旧档 propPositions.stall 自动失效。
    const stall = state.getPropPosition('stall') || props.stall;
    const stallRect = { x: stall.cx - stall.w / 2, y: stall.cy - stall.h / 2, w: stall.w, h: stall.h };
    ui._bottomRects.stall = stallRect;
    pushProp(stall, stallRect,
      (c) => drawArtStall(c, ax(stall.cx), ay(stall.cy + 16)), '摊位');

    // v0.8：商店已移出场景，改为左下角固定系统按钮（见 _drawSystemButtons）
    // v0.53：养殖舍不再预置在场景里；STEP5 由商店购买后作为已放置建筑出现
  }

  /**
   * v0.82：功能建筑绘制与热区注册。
   * 遵循「功能归建筑」铁律：邮报、6 个新出售渠道、繁华、成就、图鉴各一栋实体建筑。
   * 热区始终注册；未解锁时灰暗 + 锁标，点击给门槛提示；解锁后彩色 + 运转光点。
   * 渠道建筑的解锁态直接复用 getBusinessViews() 的口径，避免两套门槛。
   */
  _drawFeatureBuildings(ctx, state, ui, queue) {
    ui._featureBuildingRects = {};
    const wc = getGameConfig().world;
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const t = ui?.time || 0;
    const channelViews = typeof state.getBusinessViews === 'function' ? state.getBusinessViews() : [];
    for (const b of getFeatureBuildings()) {
      let unlocked = state.player.level >= b.unlockLevel;
      let reason = unlocked ? '' : `需 ${b.unlockLevel} 级`;
      if (b.kind === 'channel') {
        const v = channelViews.find(x => x.id === b.channelId);
        if (v) {
          // 等级与建筑双门槛决定建筑外观；每日/每周次数用尽只影响点击出售，不把建筑变回未解锁
          const needBuilding = /需建造/.test(v.reason || '');
          unlocked = v.unlocked && !needBuilding;
          reason = !v.unlocked ? `需 ${b.unlockLevel} 级` : (needBuilding ? v.reason : '');
        }
      }
      const rect = {
        x: b.cx - b.w / 2, y: b.cy - b.h / 2, w: b.w, h: b.h,
        id: b.id, kind: b.kind, channelId: b.channelId || null, unlocked, reason,
        // v0.83：面板锁定态所需元数据（建筑名 / 图标 / 解锁等级）
        name: b.name, icon: b.icon, unlockLevel: b.unlockLevel,
      };
      ui._featureBuildingRects[b.id] = rect;
      queue.push({
        depth: b.cy,
        draw: (c) => {
          drawArtFeatureBuilding(c, ax(b.cx), ay(b.cy + 16), b, unlocked, t);
          // 二字简称 + 窄标签（36px）：10 栋并列不重叠，也不压到下一排建筑
          const label = b.short || b.name;
          fillRoundRect(c, b.cx - 18, b.cy, 36, 16, 8, 'rgba(60,40,20,0.82)');
          strokeRoundRect(c, b.cx - 18, b.cy, 36, 16, 8, 'rgba(255,235,190,0.55)', 1);
          drawText(c, label, b.cx, b.cy + 8, { size: 10, color: '#FFF6E0', weight: 'bold' });
        },
      });
    }
  }

  /**
   * v0.7：绘制玩家从商店购买并放置的建筑实例（按 y 深度排序，画家算法）。
   * 同时注册场景热区：PlacedBuilding 用于长按重摆，加工坊复用 recipe 入口。
   */
  _drawPlacedBuildings(ctx, state, ui, queue) {
    // 商店购买落地的建筑属于玩家玩法产物，不属于预设场景装饰，默认继续显示
    if (!SCENE_SHOW.placedBuildings) { ui._placedBuildingRects = {}; return; }
    const cfg = getGameConfig();
    const colors = cfg.colors; // v0.44：饲料厂完成角标沿用语义色
    const wc = cfg.world;
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const pr = ui._pressed;
    const list = [...(state.placedBuildings || [])].sort((a, b) => a.cy - b.cy);
    ui._placedBuildingRects = {};
    // v0.46：围栏内每只动物的世界命中矩形，与 drawArtPen 的位置计算同源
    ui._penAnimalRects = {};
    const dragAction = ui._dragAction?.active ? ui._dragAction.actionId : null;
    for (const b of list) {
      const isPen = getShopItem(b.shopId)?.effect === 'shelter';
      const rect = isPen
        ? { x: b.cx - 66, y: b.cy - 52, w: 132, h: 104, uid: b.uid, shopId: b.shopId }
        : { x: b.cx - 38, y: b.cy - 58, w: 76, h: 92, uid: b.uid, shopId: b.shopId };
      ui._placedBuildingRects[b.uid] = rect;
      ui._movableRects[`p:${b.uid}`] = {
        ...rect, key: `p:${b.uid}`, kind: 'placed',
        name: getShopItem(b.shopId)?.name || '建筑',
      };
      const pressed = pr && pointInRect(pr.x, pr.y, rect.x, rect.y, rect.w, rect.h);
      // v0.25：以建筑自身 y 入队，与地块/树/入口建筑按坐标统一遮挡
      queue.push({
        depth: b.cy,
        draw: (c) => {
          c.save();
          if (pressed && !(ui._reposition && ui._reposition.uid === b.uid)) {
            c.translate(b.cx, b.cy); c.scale(0.94, 0.94); c.translate(-b.cx, -b.cy);
          }
          // 被长按托起时原位置淡化，预览由 _drawPlacementPreview 绘制
          if (ui._reposition && ui._reposition.uid === b.uid) c.globalAlpha = 0.35;
          if (isPen) {
            const h = Number.isInteger(b.slot) ? state.habitats[b.slot] : null;
            const animals = h?.animals || [];
            drawArtPen(c, ax(b.cx), ay(b.cy + 16), b.shopId, animals, ui.time || 0, dragAction);
            // 实时注册动物热区：ui.time 每帧变化，热区跟着动物一起动
            if (animals.length) {
              ui._penAnimalRects = ui._penAnimalRects || {};
              for (const a of animals) {
                const off = penAnimalOffset(a, ui.time || 0);
                const x = b.cx + off.dx, y = b.cy + 16 + off.dy;
                ui._penAnimalRects[a.uid] = {
                  x: x - 13, y: y - 20, w: 26, h: 24,
                  uid: a.uid, slot: b.slot, stage: a.stage, shopId: b.shopId,
                };
              }
            }
          } else {
            drawArtShopItem(c, b.shopId, ax(b.cx), ay(b.cy + 16));
          }
          c.restore();

          // v0.48：按用户要求移除围栏上方的「n/capacity / 空闲围栏」标牌，容量仍在底部操作栏展示。
          // v0.44：饲料厂屋顶进度条与完成角标（与加工坊同一视觉语言）
          if (b.shopId === 'feedmill') {
            const mill = state.feedMill;
            // v0.62：进度条与待取角标独立判断——成品不再阻塞后续加工，两者可同时出现
            if (mill.hasProcessing()) {
              const idx = mill.slots.findIndex(s => s.state === SLOT_STATE.PROCESSING);
              drawProgressBar(c, b.cx - 26, b.cy - 72, 40, 7, mill.progressAt(idx, state.now()), 'rgba(0,0,0,0.25)', '#C9975A');
            }
            if (mill.hasDone()) {
              fillCircle(c, b.cx + 38, b.cy - 68, 11, '#FFFFFF');
              drawText(c, '✓', b.cx + 38, b.cy - 68, { size: 13, color: colors.successText, weight: 'bold' });
            }
          }
        },
      });

      // v0.45：普通建筑统一入口——每栋实例独立注册（工坊/饲料厂全行业主副本地唯一，
      // 养殖舍带 uid/slot，彻底解决旧实现「多栋动物舍共用 ranch 键、只有最后一栋可点」的覆盖 bug）
      if (b.shopId === 'workshop') ui._bottomRects.recipe = rect;
      if (b.shopId === 'feedmill') ui._bottomRects.feedmill = rect;
      if (['chicken', 'cow', 'sheep'].includes(b.shopId)) {
        ui._bottomRects[`ranch:${b.uid}`] = {
          ...rect, uid: b.uid, slot: Number.isInteger(b.slot) ? b.slot : null,
        };
      }
      // v0.20：种植块不再作为浮空装饰建筑绘制；落地即在落点生成真实空耕地，
      // 由 _drawFarm 统一绘制（带「+」可播种），此处不再画种满苗的土块与角标。
    }
  }

  /** 放置/重摆预览：半透明建筑 + 绿/红菱形落点（世界坐标层） */
  _drawPlacementPreview(ctx, state, ui) {
    const ghost = ui._reposition || ui.placement;
    if (!ghost || typeof ghost.wx !== 'number') return;
    const cfg = getGameConfig();
    const wc = cfg.world;
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const ok = !!ghost.valid;
    ctx.save();
    // v0.21：动物商品不画落点菱形——高亮命中的养殖建筑，并在手指处显示入住/错配提示。
    const ghostItem = !ui._reposition ? getShopItem(ghost.shopId) : null;
    if (ghostItem?.effect === 'animal') {
      const target = ui._placedBuildingRects?.[ghost.targetUid];
      if (target) {
        ctx.save();
        ctx.strokeStyle = ok ? '#4CD06A' : '#E8604C';
        ctx.lineWidth = 3;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([6, 4]);
        ctx.strokeRect(target.x, target.y, target.w, target.h);
        ctx.restore();
      }
      drawText(ctx, getBuildingCategory(ghostItem.category)?.icon || '🐾', ghost.wx, ghost.wy - 34, { size: 26 });
      drawText(ctx, ok ? '松手入住' : (ghost.reason || '拖到对应养殖建筑'), ghost.wx, ghost.wy - 58, {
        size: 12, color: ok ? '#0B6E2B' : '#B4342A', weight: 'bold',
      });
      ctx.restore();
      return;
    }
    // 落点菱形
    fillDiamond(ctx, ghost.wx, ghost.wy, 40, 20, ok ? 'rgba(90,200,90,0.35)' : 'rgba(220,70,60,0.35)');
    strokeDiamond(ctx, ghost.wx, ghost.wy, 40, 20, ok ? '#4CD06A' : '#E8604C', 3);
    // v0.19：吸附命中时加一圈青色田格轮廓 + 引导线，明确「松手会贴到这里」
    if (ghost.snapped) {
      const anchor = Number.isInteger(ghost.anchor) ? ui._tileCenters?.[ghost.anchor] : null;
      if (anchor) {
        ctx.save();
        ctx.strokeStyle = 'rgba(123,232,255,0.85)';
        ctx.lineWidth = 2;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(ghost.wx, ghost.wy);
        ctx.lineTo(anchor.x, anchor.y);
        ctx.stroke();
        ctx.restore();
      }
      strokeDiamond(ctx, ghost.wx, ghost.wy, 50, 26, '#7BE8FF', 2.5);
    }
    // 半透明预览：商店种植块与重摆中的耕地都画成空耕地（+），与落地后的真实地块一致；
    // 其它建筑复用美术入口。v0.31 起原始地块重摆也有预览，吸附反馈才完整可见。
    ctx.globalAlpha = 0.62;
    if (getShopItem(ghost.shopId)?.effect === 'tiles' || (ui._reposition && ui._reposition.kind === 'tile')) {
      fillSoilBlock(ctx, ghost.wx, ghost.wy, 40, 20, 10, {
        top: '#9A6B3F', left: '#6E4420', right: '#7C4F26', edge: 'rgba(70,40,15,0.5)',
      });
      fillCircle(ctx, ghost.wx, ghost.wy - 2, 16, 'rgba(255,255,255,0.32)');
      drawText(ctx, '+', ghost.wx, ghost.wy - 3, { size: 22, color: '#FFF', weight: 'bold' });
    } else {
      drawArtShopItem(ctx, ghost.shopId, ax(ghost.wx), ay(ghost.wy + 16));
    }
    if (ghost.snapped) {
      ctx.globalAlpha = 1;
      drawText(ctx, '已对齐田格', ghost.wx, ghost.wy - 46, {
        size: 11, color: '#0B6E86', weight: 'bold',
      });
    }
    ctx.restore();
  }

  /** 放置模式下固定在视口的提示条 + 取消热区（不随相机移动） */
  _drawPlacementCancel(ctx, ui) {
    if (!ui.placement && !ui._reposition) return;
    const ghost = ui._reposition || ui.placement;
    const isAnimal = !ui._reposition && getShopItem(ghost?.shopId)?.effect === 'animal';
    const label = isAnimal ? '拖到对应养殖建筑上 · 松手入住'
      : ghost?.snapped ? '已对齐田格 · 松手放置'
        : ui._reposition ? '拖到新位置松手 · 右键/点此取消' : '拖入场景放置 · 点此取消';
    const bw = 236, bx = (DESIGN_W - bw) / 2, by = 66;
    fillRoundRect(ctx, bx, by, bw, 30, 14, 'rgba(48,64,36,0.90)');
    drawText(ctx, label, DESIGN_W / 2, by + 16, { size: 12, color: '#FFF6E0', weight: 'bold' });
    ui._placementCancelRect = { x: bx, y: by, w: bw, h: 30 };
  }

  /**
   * v0.31：长按进度反馈。
   * InputSystem 在起手时写入 ui._longPress（key / 世界坐标 / 起手时刻 / 时长），
   * 这里每帧按真实时间算进度，在对象顶部画「向上抓取图标 + 圆形进度条」。
   * 拿起、抬手、中断、双指缩放时 ui._longPress 会被清空，反馈随之消失。
   * 位置用 worldToDesign 换算，跟随相机/缩放移动但图标本身不缩放。
   */
  _drawLongPressProgress(ctx, ui) {
    const lp = ui._longPress;
    if (!lp || !Number.isFinite(lp.startAt)) return;
    const duration = lp.duration || 2000;
    const p = Math.min(1, Math.max(0, (Date.now() - lp.startAt) / duration));
    const rect = ui._movableRects?.[lp.key];
    const wx = rect ? rect.x + rect.w / 2 : lp.wx;
    const wy = rect ? rect.y - 22 : lp.wy - 60;
    const s = this.worldToDesign(wx, wy);
    const r = 18;

    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.globalAlpha = 0.96;
    // 圆环底槽
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(28,54,24,0.55)';
    ctx.lineWidth = 5;
    ctx.stroke();
    // 进度弧：12 点方向起，顺时针走满一圈即拿起
    if (p > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.strokeStyle = p >= 1 ? '#FFE066' : '#7BE86B';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    // 中央「向上抓取」图标：上箭头 + 两侧收拢的抓钩
    ctx.strokeStyle = '#FFF8E7';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 8); ctx.lineTo(0, -5);
    ctx.stroke();
    ctx.fillStyle = '#FFF8E7';
    ctx.beginPath();
    ctx.moveTo(0, -11); ctx.lineTo(-5, -4); ctx.lineTo(5, -4);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-9, 3); ctx.quadraticCurveTo(-8, 9, -4, 9);
    ctx.moveTo(9, 3); ctx.quadraticCurveTo(8, 9, 4, 9);
    ctx.stroke();
    ctx.restore();
  }

  // ===== 弹窗面板 =====

  /** 通用弹窗背景 */
  _drawModalBg(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, DESIGN_W, this.viewH);
  }

  /**
   * v0.64：Demo STEP12 摩若来信——模仿系统好友私信的模态消息框。
   * 文案集中在 GAME.social.moruo.message；点按钮 / ✕ / 窗外都算已读并推进 Demo。
   */
  _drawMoruoMessagePanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const cfg = getMoruoMessageConfig();
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 40, ph = 350, px = 20;
    const py = Math.max(58, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 52, y: py + 12, w: 42, h: 42 };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, cfg.title || '🌻 摩若的来信', px + pw / 2 - 10, py + 34, {
      size: 17, color: colors.text, weight: 'bold',
    });
    drawText(ctx, '✕', px + pw - 31, py + 34, { size: 16, color: colors.textLight });

    fillCircle(ctx, px + 44, py + 82, 24, '#FFF3D6');
    drawText(ctx, '🌻', px + 44, py + 84, { size: 24 });
    drawText(ctx, '摩若 · 你的系统好友', px + 80, py + 76, {
      size: 11, color: colors.successText, align: 'left', weight: 'bold',
    });
    drawText(ctx, '刚刚', px + 80, py + 94, { size: 9, color: colors.textLight, align: 'left' });

    fillRoundRect(ctx, px + 16, py + 122, pw - 32, 150, 12, '#FFF9EA');
    strokeRoundRect(ctx, px + 16, py + 122, pw - 32, 150, 12, '#E0B96A', 1.5);
    (cfg.lines || []).forEach((line, i) => {
      drawText(ctx, line, px + 30, py + 150 + i * 27, {
        size: 11, color: colors.text, align: 'left',
      });
    });
    drawText(ctx, '—— 摩若', px + pw - 32, py + 260, {
      size: 9, color: colors.textLight, align: 'right',
    });

    fillRoundRect(ctx, px + 40, py + ph - 72, pw - 80, 46, 12, '#2E7A3B');
    drawText(ctx, cfg.button || '知道了，这就去', px + pw / 2, py + ph - 44, {
      size: 14, color: '#FFFFFF', weight: 'bold',
    });
    ui._moruoMessageReadRect = { x: px + 40, y: py + ph - 72, w: pw - 80, h: 46 };
  }

  /**
   * v0.54：好友列表（居中木质弹窗）。
   * 摩若固定排第一；云端好友由 refreshFriends 补齐。每行整块可点进入好友农场。
   */
  _drawFriendsPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 470, px = 16, py = Math.max(70, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 10, w: 44, h: 44 };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '👥 好友农场', px + pw / 2 - 16, py + 30, {
      size: 18, color: colors.text, weight: 'bold',
    });
    drawText(ctx, '✕', px + pw - 32, py + 30, { size: 16, color: colors.textLight });
    const openDataReady = OpenDataBridge.isReady();
    const synced = state.social?.friendsSource === 'cloud' || state.social?.friendsSource === 'wechat';
    drawText(ctx,
      openDataReady ? '微信好友已同步 · 点好友参观农场'
        : (synced ? '云端好友已同步 · 点好友去参观' : '未连接微信 · 先访问系统好友摩若'),
      px + pw / 2, py + 52, { size: 10, color: colors.textLight });

    ui._friendRects = {};
    ui._wechatFriendRowRects = {};
    const rowH = 66, gap = 8, top = py + 64;
    const drawFriendRow = (f, y) => {
      fillRoundRect(ctx, px + 14, y, pw - 28, rowH, 12, '#FFF6E2');
      strokeRoundRect(ctx, px + 14, y, pw - 28, rowH, 12, f.isSystem ? '#C9A2D8' : '#E0B96A', 2);
      drawText(ctx, f.avatar || '🌱', px + 42, y + 33, { size: 26 });
      drawText(ctx, f.name || '好友', px + 72, y + 24, {
        size: 15, color: colors.text, weight: 'bold',
      });
      const sub = `Lv.${f.level || 1} ${f.title || ''}${f.isSystem ? ' · 系统好友' : ''}${f.visits ? ` · 已访 ${f.visits} 次` : ''}`;
      drawText(ctx, sub, px + 72, y + 47, { size: 10, color: colors.textLight });
      fillRoundRect(ctx, px + pw - 100, y + 16, 70, 34, 10, '#2E7A3B');
      drawText(ctx, '参观', px + pw - 65, y + 38, { size: 13, color: '#FFFFFF', weight: 'bold' });
      ui._friendRects[f.id] = { x: px + 14, y, w: pw - 28, h: rowH };
    };

    if (openDataReady) {
      // v0.88：第 0 行系统好友由主域绘制；微信好友由开放域画到 sharedCanvas，主域只贴图
      const systemFriend = state.getFriendViews().find(f => f.isSystem);
      if (systemFriend) drawFriendRow(systemFriend, top);
      const openCanvas = OpenDataBridge.getCanvas();
      if (openCanvas) {
        const listH = (rowH + gap) * 4;
        ctx.drawImage(openCanvas, 0, 0, openCanvas.width, Math.min(openCanvas.height, listH),
          px + 14, top, pw - 28, listH);
      }
      for (let i = 0; i < 3; i += 1) {
        ui._wechatFriendRowRects[i] = {
          x: px + 14, y: top + (i + 1) * (rowH + gap), w: pw - 28, h: rowH,
        };
      }
    } else {
      state.getFriendViews().slice(0, 4).forEach((f, i) => drawFriendRow(f, top + i * (rowH + gap)));
    }

    const by = py + ph - 68;
    fillRoundRect(ctx, px + 40, by, pw - 80, 42, 12, '#2E6FA8');
    drawText(ctx, '邀请好友', px + pw / 2, by + 27, {
      size: 14, color: '#FFFFFF', weight: 'bold',
    });
    ui._friendInviteRect = { x: px + 40, y: by, w: pw - 80, h: 42 };
  }

  /**
   * v0.59：农场邮报——从云端全服摊位随机整理 40 条在售情报。
   * 只展示玩家当前等级可以拥有的道具；每条整行可点，直接前往该玩家农场参观。
   */
  /**
   * v0.83：功能建筑未解锁的统一面板态。
   * 点击未解锁建筑照常打开对应面板，但内容区替换为锁定说明：
   * 🔒 图标 + 「Lv.N 解锁「建筑名」」+ 当前等级/还差几级 + 门槛原因。
   * 建筑本体仍保持灰暗+锁标（见 _drawFeatureBuildings），此处只锁面板内容。
   * 调用方须在注册任何业务热区前调用并 return，确保锁定态下无可用操作。
   */
  _drawFeatureLockedPanel(ctx, state, ui, px, py, pw, ph, title) {
    const colors = getGameConfig().colors;
    const lock = ui.featureLocked || {};
    const level = Math.max(1, Number(lock.unlockLevel) || 1);
    const curLevel = Number(state.player.level) || 1;
    const reason = lock.reason || '';
    const cx = px + pw / 2;
    const boxY = py + 64;
    const boxH = ph - 96;
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, title, px + 18, py + 30, {
      size: 16, color: colors.text, weight: 'bold', align: 'left',
    });
    drawText(ctx, '✕', px + pw - 32, py + 30, { size: 16, color: colors.textLight });
    fillRoundRect(ctx, px + 12, boxY, pw - 24, boxH, 14, '#EFE9DC');
    strokeRoundRect(ctx, px + 12, boxY, pw - 24, boxH, 14, '#CFC6B4', 1.5);
    drawText(ctx, lock.icon || '🔒', cx, boxY + 76, { size: 52 });
    drawText(ctx, `${lock.name || '该功能'} 尚未解锁`, cx, boxY + 126, {
      size: 16, color: colors.text, weight: 'bold',
    });
    fillRoundRect(ctx, cx - 96, boxY + 146, 192, 42, 12, '#7A6A50');
    drawText(ctx, `🔒 Lv.${level} 解锁`, cx, boxY + 167, {
      size: 15, color: '#FFFFFF', weight: 'bold',
    });
    drawText(ctx, `当前 Lv.${curLevel} · 还差 ${Math.max(0, level - curLevel)} 级`,
      cx, boxY + 214, { size: 12, color: colors.textLight });
    if (reason && !/^\d+\s*级$/.test(reason)) {
      drawText(ctx, reason, cx, boxY + 240, { size: 11, color: '#A06030' });
    }
    drawText(ctx, '提升角色等级后，点击场景中的对应建筑即可进入',
      cx, boxY + boxH - 26, { size: 10, color: colors.textLight });
  }

  _drawNewspaperPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const view = state.getNewspaperView();
    const pw = DESIGN_W - 32, ph = 560, px = 16, py = Math.max(40, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 10, w: 44, h: 44 };
    ui._newspaperRects = {};
    ui._newspaperPagePrevRect = null;
    ui._newspaperPageNextRect = null;
    if (ui.featureLocked) {
      this._drawFeatureLockedPanel(ctx, state, ui, px, py, pw, ph, '🗞️ 农场邮报');
      return;
    }
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🗞️ 农场邮报', px + pw / 2 - 16, py + 30, {
      size: 18, color: colors.text, weight: 'bold',
    });
    drawText(ctx, '✕', px + pw - 32, py + 30, { size: 16, color: colors.textLight });
    const sourceHint = view.source === 'cloud' ? '云端全服' : '本地演示';
    drawText(ctx, `${sourceHint}随机 ${view.target} 条 · Lv.${view.level} 可拥有道具 · 点条目去参观`,
      px + pw / 2, py + 52, { size: 10, color: colors.textLight });

    if (view.loading || !view.listings.length) {
      drawText(ctx, view.loading ? '正在整理邮报…' : '暂时没有符合条件的在售道具',
        px + pw / 2, py + ph / 2, { size: 14, color: colors.textLight });
      return;
    }

    const size = view.pageSize;
    const maxPage = Math.max(0, Math.ceil(view.listings.length / size) - 1);
    const page = Math.min(maxPage, Math.max(0, Number(ui.newspaperPage) || 0));
    ui.newspaperPage = page;
    const shown = view.listings.slice(page * size, (page + 1) * size);
    const rowH = 46, gap = 5, top = py + 66;
    shown.forEach((l, i) => {
      const y = top + i * (rowH + gap);
      fillRoundRect(ctx, px + 12, y, pw - 24, rowH, 10, '#FFF6E2');
      strokeRoundRect(ctx, px + 12, y, pw - 24, rowH, 10, '#E0B96A', 1.5);
      drawText(ctx, l.ownerAvatar || '🌱', px + 34, y + 23, { size: 22 });
      drawText(ctx, `${l.ownerName} Lv.${l.ownerLevel}`, px + 62, y + 17, {
        size: 12, color: colors.text, weight: 'bold', align: 'left',
      });
      drawText(ctx, `${l.icon} ${l.name} ×${l.qty} · 总价 ${l.price} 金`, px + 62, y + 35, {
        size: 10, color: colors.rewardText, align: 'left',
      });
      fillRoundRect(ctx, px + pw - 88, y + 8, 64, 30, 9, '#2E7A3B');
      drawText(ctx, '参观', px + pw - 56, y + 28, {
        size: 12, color: '#FFFFFF', weight: 'bold',
      });
      ui._newspaperRects[i] = { x: px + 12, y, w: pw - 24, h: rowH, ownerId: l.ownerId };
    });

    const by = py + ph - 56;
    fillRoundRect(ctx, px + 24, by, 76, 36, 10, page > 0 ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '上一页', px + 62, by + 18, { size: 11, color: '#FFFFFF', weight: 'bold' });
    drawText(ctx, `${page + 1}/${maxPage + 1} · ${view.listings.length} 条`,
      px + pw / 2, by + 18, { size: 11, color: colors.textLight });
    fillRoundRect(ctx, px + pw - 100, by, 76, 36, 10, page < maxPage ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '下一页', px + pw - 62, by + 18, { size: 11, color: '#FFFFFF', weight: 'bold' });
    if (page > 0) ui._newspaperPagePrevRect = { x: px + 24, y: by, w: 76, h: 36 };
    if (page < maxPage) ui._newspaperPageNextRect = { x: px + pw - 100, y: by, w: 76, h: 36 };
    drawText(ctx, '点条目前往对应玩家农场 · 可在摊位购买 · 返回按钮回自己农场',
      px + pw / 2, py + ph - 14, { size: 9, color: colors.textLight });
  }

  /**
   * v0.55：好友农场景（整屏场景切换）
   * 好友快照的 crops/animals/workshops 决定田地/围栏/工坊数量，布局与玩家庄园不同；
   * 不注册任何自己的场景热区，输入层在访问态只路由「返回 / 购买」。
   */
  _drawFriendWorld(ctx, state, ui) {
    const v = state.getFriendFarmView();
    if (!v) return;
    const colors = getGameConfig().colors;
    const p = isoParams(getGameConfig().iso);
    const wc = getGameConfig().world;
    const ax = (wx) => wx + (wc.viewOriginX ?? 667);
    const ay = (wy) => wy + (wc.viewOriginY ?? 384);
    const t = ui?.time || 0;
    const queue = [];

    // 田地：按好友作物数展示成熟田，其余空地（纯观赏，不注册热区、不可交互）
    const cropIds = ['wheat', 'carrot', 'corn', 'wheat', 'carrot', 'corn', 'wheat', 'carrot', 'wheat'];
    const ripeCount = Math.max(0, Number(v.crops) || 0);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const idx = row * 3 + col;
        const x = 96 + (col - row) * p.halfW;
        const y = 252 + (col + row) * p.halfH;
        queue.push({
          depth: y,
          draw: (c) => {
            fillSoilBlock(c, x, y, p.halfW - 3, p.halfH - 2, p.depth, {
              top: idx < ripeCount ? colors.soil : '#9A6B3F',
              left: '#6E4420', right: '#7C4F26', edge: 'rgba(70,40,15,0.5)',
            });
            if (idx < ripeCount) {
              const cropId = cropIds[idx];
              const crop = getCrop(cropId);
              const sway = Math.sin(t * 1.8 + idx * 1.7) * 0.045;
              c.save(); c.translate(x, y + 2); c.rotate(sway); c.translate(-x, -(y + 2));
              drawIsoCrop(c, x, y + 2, crop?.stageColors[2] || '#F5C542', 50, 2, cropId);
              c.restore();
              strokeDiamond(c, x, y, p.halfW - 2, p.halfH - 1, '#FFE066', 2);
            } else if (idx < ripeCount + 2) {
              drawIsoCrop(c, x, y + 2, '#A8D06A', 24, 0, cropIds[idx]);
            } else {
              drawText(c, '+', x, y - 2, { size: 18, color: 'rgba(255,255,255,0.75)', weight: 'bold' });
            }
          },
        });
      }
    }

    // v0.57：好友摊位注册世界坐标热区（与玩家摊位同尺寸），点击后才打开购买弹窗
    const stallCfg = getGameConfig().layout?.sceneProps?.stall || {};
    const friendStall = { cx: -102, cy: 184, w: stallCfg.w || 88, h: stallCfg.h || 110 };
    const stallRect = {
      x: friendStall.cx - friendStall.w / 2,
      y: friendStall.cy - friendStall.h / 2,
      w: friendStall.w, h: friendStall.h,
    };
    ui._friendStallRect = stallRect;
    const stallPressed = ui._pressed
      && pointInRect(ui._pressed.x, ui._pressed.y, stallRect.x, stallRect.y, stallRect.w, stallRect.h);

    // 好友建筑布局（与玩家庄园不同：住房偏右、粮仓偏上、好友摊位在左）
    const buildings = [
      { depth: 122, draw: (c) => drawArtHouse(c, ax(196), ay(122)) },
      { depth: 18, draw: (c) => drawArtGranary(c, ax(76), ay(18)) },
      { depth: 92, draw: (c) => drawArtBarn(c, ax(-22), ay(92)) },
      { depth: 184, draw: (c) => {
        c.save();
        if (stallPressed) {
          c.translate(friendStall.cx, friendStall.cy);
          c.scale(0.94, 0.94);
          c.translate(-friendStall.cx, -friendStall.cy);
        }
        drawArtStall(c, ax(friendStall.cx), ay(friendStall.cy));
        c.restore();
      } },
      { depth: 190, draw: (c) => drawArtWorkshop(c, ax(250), ay(190)) },
    ];
    if ((Number(v.animals) || 0) > 0) {
      buildings.push({ depth: 248, draw: (c) => drawArtLiveStock(c, ax(-118), ay(248)) });
    }
    if ((Number(v.workshops) || 0) > 1) {
      buildings.push({ depth: 210, draw: (c) => drawArtWorkshop(c, ax(-40), ay(210)) });
    }
    for (const obj of queue.concat(buildings).sort((a, b) => a.depth - b.depth)) obj.draw(ctx);

    // 好友身份立牌：头像 + 名字（世界坐标，不经过 artOrigin 的定稿图偏移）
    fillRoundRect(ctx, 196 - 46, 26, 92, 34, 12, 'rgba(255,255,255,0.94)');
    drawText(ctx, `${v.avatar || '🌱'} ${v.name}`, 196, 43, {
      size: 12, color: colors.text, weight: 'bold',
    });
  }

  /**
   * v0.88：微信好友农场视图——开放数据域画关系链内容到 sharedCanvas，主域只贴图。
   * 返回按钮由主域按设计坐标注册热区，开放域不处理点击（单向通信，无数据回传）。
   */
  _drawWechatFriendFarm(ctx, ui) {
    const openCanvas = OpenDataBridge.getCanvas();
    if (openCanvas) {
      ctx.drawImage(openCanvas, 0, 0, openCanvas.width, openCanvas.height,
        0, 0, DESIGN_W, this.viewH);
    } else {
      ctx.fillStyle = '#8FC46A';
      ctx.fillRect(0, 0, DESIGN_W, this.viewH);
      drawText(ctx, '当前环境不支持微信好友农场', DESIGN_W / 2, this.viewH / 2,
        { size: 14, color: '#FFFFFF', align: 'center' });
    }
    // 与开放域 drawFarm 中「返回」按钮位置一致（x=W-100,y=22,w=80,h=32）
    ui._friendSceneBackRect = { x: DESIGN_W - 100, y: 22, w: 80, h: 32 };
    ui._friendGoodRects = {};
  }

  /** v0.55：好友场景顶部信息条（替代自己的 Demo 目标条，含返回热区） */
  _drawFriendVisitHud(ctx, state, ui) {
    const v = state.getFriendFarmView();
    if (!v) return;
    fillRoundRect(ctx, 8, 66, 372, 48, 10, 'rgba(46,122,59,0.94)');
    drawText(ctx, `${v.avatar || '🌱'} 正在参观 ${v.name} 的农场`, 20, 84, {
      size: 12, color: '#FFFFFF', align: 'left', weight: 'bold',
    });
    drawText(ctx, `Lv.${v.level || 1} ${v.title || ''} · 🌾${v.crops || 0} 🐔${v.animals || 0} 🏭${v.workshops || 0}`,
      20, 102, { size: 9, color: '#D8ECD4', align: 'left' });
    fillRoundRect(ctx, 286, 68, 88, 44, 12, '#FFFFFF');
    drawText(ctx, '← 返回', 330, 90, { size: 12, color: '#276B35', weight: 'bold' });
    ui._friendSceneBackRect = { x: 286, y: 68, w: 88, h: 44 };
  }

  /**
   * v0.57：点击好友摊位后才弹出的购买弹窗。
   * v0.65：改为与「我的摊位」完全一致的 8 槽网格布局，只是按钮从「取下返还」换成「购买」，
   * 空槽/锁槽只读；最多展示 8 件商品，所有在售卡片统一金色边框，不单独标记 Demo 作物。
   */
  _drawFriendStallPanel(ctx, state, ui) {
    const v = state.getFriendFarmView();
    if (!v) return;
    const colors = getGameConfig().colors;
    const cfg = getStallSlotConfig();
    const total = Math.max(1, Number(cfg.total) || 8);
    const free = Math.min(total, Math.max(1, Number(cfg.free) || 6));
    const goods = (v.stall || []).slice(0, total);
    const unlockedCount = Math.min(total, Math.max(free, goods.length));
    const slots = [];
    for (let i = 0; i < total; i++) {
      const g = goods[i];
      const stock = Math.max(0, Number(g?.stock) || 0);
      const unit = Math.max(0, Number(g?.price) || 0);
      const meta = g ? (getGood(g.goodId) || {}) : {};
      slots.push({
        index: i,
        unlocked: i < unlockedCount,
        goodId: g?.goodId || null,
        name: meta.name || g?.name || g?.goodId || '',
        icon: meta.icon || g?.icon || '📦',
        qty: stock,
        price: unit * stock,
        unitPrice: unit,
        unitPriceText: String(unit),
        sold: 0,
      });
    }

    const pw = DESIGN_W - 24, ph = 480, px = 12, py = Math.max(38, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 12, w: 44, h: 44 };
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, `${v.name}的摊位`, px + pw / 2 - 16, py + 30, {
      size: 18, color: colors.text, weight: 'bold',
    });
    drawText(ctx, '✕', px + pw - 34, py + 30, { size: 16, color: colors.textLight });
    drawText(ctx, `点购买收入自己仓储 · 今日 ${v.dailyBought}/${v.dailyLimit} · 持有 ${state.player.gold}🪙`,
      px + pw / 2, py + 54, { size: 10, color: colors.textLight });

    this._drawStallGrid(ctx, state, ui, { slots, visitor: true, friendView: v });
    drawText(ctx, '点槽位下方按钮购买 · 参观态不能上架 / 改价 / 解锁',
      px + pw / 2, py + ph - 36, { size: 10, color: colors.textLight });
    drawText(ctx, '关闭后可继续拖动浏览好友农场', px + pw / 2, py + ph - 16, {
      size: 9, color: colors.textLight,
    });
  }

  /** v0.57：好友场景底部轻提示（不注册热区、不遮罩，场景保持可拖动） */
  _drawFriendVisitHint(ctx, ui) {
    const y = this.viewH - 62;
    fillRoundRect(ctx, 40, y, DESIGN_W - 80, 38, 14, 'rgba(30,45,24,0.62)');
    drawText(ctx, '拖动浏览农场 · 点击摊位购买商品', DESIGN_W / 2, y + 24, {
      size: 11, color: '#FFFFFF', weight: 'bold',
    });
  }

  /**
   * v0.56：我的摊位（居中弹窗）——8 个槽位，默认 6 槽解锁，后 2 槽钻石解锁。
   * v0.65：网格绘制抽成 _drawStallGrid，参观好友摊位复用同一套卡片与热区几何。
   */
  _drawStallPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const slots = state.getStallView();
    const unlocked = slots.filter(s => s.unlocked).length;
    const pw = DESIGN_W - 24, ph = 480, px = 12, py = Math.max(38, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 12, w: 44, h: 44 };
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '我的摊位', px + pw / 2 - 16, py + 30, {
      size: 18, color: colors.text, weight: 'bold',
    });
    drawText(ctx, '✕', px + pw - 34, py + 30, { size: 16, color: colors.textLight });
    drawText(ctx, `${unlocked}/${slots.length} 槽已解锁 · 上架后好友参观时可购买`,
      px + pw / 2, py + 54, { size: 10, color: colors.textLight });

    this._drawStallGrid(ctx, state, ui, { slots, visitor: false });
    drawText(ctx, '点空槽上架 · 总价 ≤ 单价上限 × 数量 · 数量 ≤ 堆叠上限',
      px + pw / 2, py + ph - 36, { size: 10, color: colors.textLight });
    drawText(ctx, '取下时道具整槽返还粮仓/仓库', px + pw / 2, py + ph - 16, {
      size: 9, color: colors.textLight,
    });
  }

  /**
   * v0.65：摊位 8 槽网格——玩家经营态与好友参观态共用同一套布局、卡片与按钮几何。
   * visitor=true 时只注册购买热区，锁槽/空槽只读；visitor=false 时保留上架/解锁/取下。
   */
  _drawStallGrid(ctx, state, ui, { slots, visitor, friendView }) {
    const colors = getGameConfig().colors;
    const cfg = getStallSlotConfig();
    ui._stallSlotRects = {};
    ui._stallUnlockRects = {};
    ui._stallTakeRects = {};
    if (visitor) ui._friendGoodRects = {};
    const cols = 4, cw = 84, ch = 148, gapX = 8, gapY = 10;
    const totalW = cols * cw + (cols - 1) * gapX;
    const startX = 12 + (DESIGN_W - 24 - totalW) / 2;
    const startY = Math.max(38, (this.viewH - 480) / 2) + 70;
    slots.forEach((s, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const x = startX + col * (cw + gapX), y = startY + row * (ch + gapY);
      const cx = x + cw / 2;
      if (!s.unlocked) {
        const cost = Number((cfg.unlockDiamonds || [])[i - (Number(cfg.free) || 0)]);
        fillRoundRect(ctx, x, y, cw, ch, 12, '#E4DFD3');
        strokeRoundRect(ctx, x, y, cw, ch, 12, '#C8BFB0', 2);
        drawText(ctx, `第 ${i + 1} 槽`, cx, y + 16, { size: 10, color: colors.textLight });
        drawText(ctx, '🔒', cx, y + 52, { size: 28 });
        drawText(ctx, '未解锁', cx, y + 82, { size: 12, color: colors.textLight, weight: 'bold' });
        fillRoundRect(ctx, x + 10, y + 102, cw - 20, 32, 9,
          visitor ? colors.btnDisabled : '#2E6FA8');
        drawText(ctx, `💎 ${Number.isFinite(cost) ? cost : '-'} 解锁`, cx, y + 118, {
          size: 11, color: '#FFFFFF', weight: 'bold',
        });
        // 参观态不能替主人解锁：按钮灰显且不注册热区
        if (visitor) drawText(ctx, '参观态不可解锁', cx, y + 143, {
          size: 8, color: colors.textLight,
        });
        else ui._stallUnlockRects[i] = { x: x + 10, y: y + 102, w: cw - 20, h: 32 };
        return;
      }
      if (!s.goodId) {
        fillRoundRect(ctx, x, y, cw, ch, 12, '#FFF6E2');
        strokeRoundRect(ctx, x, y, cw, ch, 12, '#D9C49B', 2);
        drawText(ctx, `第 ${i + 1} 槽`, cx, y + 16, { size: 10, color: colors.textLight });
        if (visitor) {
          drawText(ctx, '📦', cx, y + 62, { size: 30 });
          drawText(ctx, '暂无商品', cx, y + 98, { size: 12, color: colors.text, weight: 'bold' });
          drawText(ctx, '好友未上架', cx, y + 120, { size: 9, color: colors.textLight });
        } else {
          drawText(ctx, '➕', cx, y + 62, { size: 30 });
          drawText(ctx, '点击上架', cx, y + 98, { size: 12, color: colors.text, weight: 'bold' });
          drawText(ctx, '粮仓/仓库道具', cx, y + 120, { size: 9, color: colors.textLight });
          ui._stallSlotRects[i] = { x, y, w: cw, h: ch };
        }
        return;
      }
      // v0.68：所有在售槽位统一金色边框，不再为 Demo 作物单独着色
      fillRoundRect(ctx, x, y, cw, ch, 12, '#FFF1D2');
      strokeRoundRect(ctx, x, y, cw, ch, 12, '#E0B96A', 2);
      drawText(ctx, `第 ${i + 1} 槽`, cx, y + 14, { size: 10, color: colors.textLight });
      drawText(ctx, s.icon, cx, y + 44, { size: 26 });
      // v0.66：数量并入名称行，总价行只留金额（主人态 / 参观态同步）
      drawText(ctx, `${s.name} ×${s.qty}`, cx, y + 72, { size: 11, color: colors.text, weight: 'bold' });
      drawText(ctx, `总价 ${s.price} 金`, cx, y + 94, {
        size: 10, color: colors.rewardText, weight: 'bold',
      });
      drawText(ctx, visitor
        ? `单价 ${s.unitPriceText ?? s.unitPrice} · 剩余 ${s.qty}`
        : `单价 ${s.unitPriceText ?? s.unitPrice} · 售出 ${s.sold}`, cx, y + 112, {
        size: 9, color: colors.textLight,
      });
      if (visitor) {
        // v0.65：参观态按钮位置与经营态完全一致，只把动作换成购买
        const enabled = s.qty > 0 && friendView
          && friendView.dailyBought < friendView.dailyLimit
          && state.player.gold >= (Number(s.unitPrice) || 0);
        const btn = { x: x + 12, y: y + 124, w: cw - 24, h: 20 };
        fillRoundRect(ctx, btn.x, btn.y, btn.w, btn.h, 7, enabled ? '#2E7A3B' : colors.btnDisabled);
        drawText(ctx, '购买', cx, y + 134, { size: 10, color: '#FFFFFF', weight: 'bold' });
        if (enabled) ui._friendGoodRects[s.goodId] = btn;
      } else {
        fillRoundRect(ctx, x + 12, y + 124, cw - 24, 20, 7, '#B97944');
        drawText(ctx, '取下返还', cx, y + 134, { size: 10, color: '#FFFFFF', weight: 'bold' });
        ui._stallTakeRects[i] = { x: x + 12, y: y + 124, w: cw - 24, h: 20 };
      }
    });
  }

  /** v0.56：上架配置——先选粮仓/仓库道具，再设定数量与总价（Canvas 无输入框，用加减按钮） */
  _drawStallSetupPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const idx = Number(ui.stallSlotIndex) || 0;
    const step = ui.stallSetupStep === 'price' ? 'price' : 'goods';
    const pw = DESIGN_W - 24, ph = 500, px = 12, py = Math.max(30, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 12, w: 44, h: 44 };
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, step === 'goods' ? '选择上架道具' : `上架到第 ${idx + 1} 槽`,
      px + pw / 2 - 16, py + 30, { size: 18, color: colors.text, weight: 'bold' });
    drawText(ctx, '✕', px + pw - 34, py + 30, { size: 16, color: colors.textLight });
    drawText(ctx, step === 'goods' ? '粮仓与仓库中有存货的道具都可以上架'
      : '设定数量与总价 · 数值不得超过该道具上限',
      px + pw / 2, py + 54, { size: 10, color: colors.textLight });

    if (step === 'goods') {
      const items = state.listStallGoodsForSale();
      const perPage = 9;
      const page = Math.max(0, Number(ui.stallGoodsPage) || 0);
      const maxPage = Math.max(0, Math.ceil(items.length / perPage) - 1);
      const shown = items.slice(page * perPage, (page + 1) * perPage);
      ui._stallGoodRects = {};
      ui._stallPagePrevRect = null;
      ui._stallPageNextRect = null;
      const cols = 3, cw = 112, ch = 92, gapX = 10, gapY = 10;
      const totalW = cols * cw + (cols - 1) * gapX;
      const startX = px + (pw - totalW) / 2;
      const startY = py + 72;
      if (!shown.length) {
        drawText(ctx, '粮仓和仓库都是空的', px + pw / 2, startY + 80, {
          size: 14, color: colors.textLight,
        });
        drawText(ctx, '先收获作物或加工道具，再来上架', px + pw / 2, startY + 106, {
          size: 11, color: colors.textLight,
        });
      }
      shown.forEach((item, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        const x = startX + col * (cw + gapX), y = startY + row * (ch + gapY);
        const cx = x + cw / 2;
        fillRoundRect(ctx, x, y, cw, ch, 12, '#FFF6E2');
        strokeRoundRect(ctx, x, y, cw, ch, 12, '#D9C49B', 2);
        drawText(ctx, item.icon, cx, y + 26, { size: 24 });
        drawText(ctx, item.name, cx, y + 50, { size: 12, color: colors.text, weight: 'bold' });
        drawText(ctx, `持有 ${item.count} · 可上架 ${item.available}`, cx, y + 70, {
          size: 9, color: colors.textLight,
        });
        drawText(ctx, `默认 ${item.defaultPrice} 金 · 上限 ${item.maxPrice} 金`, cx, y + 84, {
          size: 8, color: colors.rewardText,
        });
        ui._stallGoodRects[item.goodId] = { x, y, w: cw, h: ch };
      });
      if (maxPage > 0) {
        const by = py + ph - 72;
        fillRoundRect(ctx, px + 28, by, 76, 34, 10, page > 0 ? '#8AA46B' : '#D2CCC0');
        drawText(ctx, '上一页', px + 66, by + 17, { size: 11, color: '#FFFFFF', weight: 'bold' });
        drawText(ctx, `${page + 1}/${maxPage + 1}`, px + pw / 2, by + 17, {
          size: 11, color: colors.textLight,
        });
        fillRoundRect(ctx, px + pw - 104, by, 76, 34, 10, page < maxPage ? '#8AA46B' : '#D2CCC0');
        drawText(ctx, '下一页', px + pw - 66, by + 17, { size: 11, color: '#FFFFFF', weight: 'bold' });
        if (page > 0) ui._stallPagePrevRect = { x: px + 28, y: by, w: 76, h: 34 };
        if (page < maxPage) ui._stallPageNextRect = { x: px + pw - 104, y: by, w: 76, h: 34 };
      }
      drawText(ctx, '点道具卡片进入数量与总价设置', px + pw / 2, py + ph - 20, {
        size: 10, color: colors.textLight,
      });
      return;
    }

    const goodId = ui.stallSetupGoodId;
    const item = (state.listStallGoodsForSale() || []).find(g => g.goodId === goodId);
    if (!item) {
      drawText(ctx, '道具库存已变化，请重新选择', px + pw / 2, py + 180, {
        size: 13, color: colors.textLight,
      });
      ui._stallConfirmRect = null;
      return;
    }
    const rule = getStallItemConfig(goodId);
    const qty = Math.max(1, Number(ui.stallSetupQty) || 1);
    const price = Math.max(1, Number(ui.stallSetupPrice) || 1);
    const priceCap = rule.maxPrice * qty;
    const qtyCap = Math.min(item.count, rule.maxStack);
    ui._stallQtyMinusRect = { x: px + 56, y: py + 130, w: 48, h: 44 };
    ui._stallQtyPlusRect = { x: px + 248, y: py + 130, w: 48, h: 44 };
    ui._stallPriceMinusRect = { x: px + 56, y: py + 246, w: 48, h: 44 };
    ui._stallPricePlusRect = { x: px + 248, y: py + 246, w: 48, h: 44 };

    fillRoundRect(ctx, px + 24, py + 66, pw - 48, 48, 12, '#FFF1D2');
    drawText(ctx, `${item.icon} ${item.name}`, px + 48, py + 90, {
      size: 14, color: colors.text, weight: 'bold', align: 'left',
    });
    drawText(ctx, `${item.store === 'granary' ? '粮仓' : '仓库'}持有 ${item.count}`,
      px + pw - 44, py + 90, { size: 10, color: colors.textLight, align: 'right' });

    drawText(ctx, '上架数量', px + pw / 2, py + 120, { size: 11, color: colors.text, weight: 'bold' });
    fillRoundRect(ctx, px + 56, py + 130, 48, 44, 12, '#E4DFD3');
    drawText(ctx, '−', px + 80, py + 152, { size: 24, color: colors.text });
    fillRoundRect(ctx, px + 120, py + 130, 112, 44, 12, '#FFFFFF');
    drawText(ctx, String(qty), px + 176, py + 152, { size: 20, color: colors.text, weight: 'bold' });
    fillRoundRect(ctx, px + 248, py + 130, 48, 44, 12, qty < qtyCap ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '+', px + 272, py + 152, { size: 24, color: '#FFFFFF', weight: 'bold' });
    drawText(ctx, `最多 ${qtyCap} 份（堆叠上限 ${rule.maxStack}）`, px + pw / 2, py + 192, {
      size: 10, color: colors.textLight,
    });

    drawText(ctx, '售卖总价', px + pw / 2, py + 236, { size: 11, color: colors.text, weight: 'bold' });
    const stepPrice = 1; // v0.58：固定步进 1 金币；默认价只是初始值，不代表最低价
    fillRoundRect(ctx, px + 56, py + 246, 48, 44, 12, '#E4DFD3');
    drawText(ctx, '−', px + 80, py + 268, { size: 24, color: colors.text });
    fillRoundRect(ctx, px + 120, py + 246, 112, 44, 12, '#FFFFFF');
    drawText(ctx, `${price} 金`, px + 176, py + 268, { size: 18, color: colors.rewardText, weight: 'bold' });
    fillRoundRect(ctx, px + 248, py + 246, 48, 44, 12, price < priceCap ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '+', px + 272, py + 268, { size: 24, color: '#FFFFFF', weight: 'bold' });
    drawText(ctx, `上限 ${priceCap} 金（${rule.maxPrice} × ${qty}）· 最低 1 金 · 每次 ±${stepPrice}`,
      px + pw / 2, py + 308, { size: 10, color: colors.textLight });
    const unitPriceText = price / qty < 1 ? (price / qty).toFixed(2) : Math.round(price / qty);
    drawText(ctx, `折合单价 ${unitPriceText} 金 / 份`, px + pw / 2, py + 336, {
      size: 12, color: colors.rewardText, weight: 'bold',
    });

    const by = py + ph - 80;
    fillRoundRect(ctx, px + 24, by, 90, 44, 12, '#E4DFD3');
    drawText(ctx, '重选道具', px + 69, by + 22, { size: 12, color: colors.text, weight: 'bold' });
    ui._stallBackRect = { x: px + 24, y: by, w: 90, h: 44 };
    fillRoundRect(ctx, px + pw - 188, by, 164, 44, 12, price > 0 && price <= priceCap ? '#2E7A3B' : '#B7B0A3');
    drawText(ctx, '确认上架', px + pw - 106, by + 22, {
      size: 14, color: '#FFFFFF', weight: 'bold',
    });
    ui._stallConfirmRect = { x: px + pw - 188, y: by, w: 164, h: 44 };
  }

  /** 种粮选择面板（收获的农作物直接当种子） */
  /**
   * 种粮选择栏（Hay Day 风格）：底部横向卡片，只列仓库里有存货的作物。
   * 两种操作：① 点卡片 → 只播种当前选中地块；② 按住卡片拖出 → 关闭面板、
   * 划过空地连续播种、松手即结束。无常驻播种模式。
   */
  _drawPlantPanel(ctx, state, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 16, ph = 210, px = 8, py = this.viewH - ph - 10;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '选择种粮', DESIGN_W / 2, py + 26, { size: 18, color: '#4A3B2A', weight: 'bold' });
    drawText(ctx, '粮仓里的作物就是种粮 · 点卡片播种，拖出可连种', DESIGN_W / 2, py + 46, {
      size: 11, color: getGameConfig().colors.textLight,
    });

    const lv = state.getLevelInfo().level;
    const crops = Object.values(getCrops());
    ui._plantRects = {};
    // v0.78：作物 3→10，横向铺开会溢出屏幕（10×108=1162px > 400px）。
    // 改为每页 3 张卡片 + 翻页；ui.plantPage 存页码，默认第 0 页含小麦（守卫与手感都不变）。
    const perPage = 3;
    const pageCount = Math.max(1, Math.ceil(crops.length / perPage));
    const page = Math.min(Math.max(0, Number(ui.plantPage) || 0), pageCount - 1);
    ui.plantPage = page;
    const pageCrops = crops.slice(page * perPage, (page + 1) * perPage);
    const cardW = 108, cardH = 104, gap = 14;
    const totalW = pageCrops.length * cardW + (pageCrops.length - 1) * gap;
    const startX = (DESIGN_W - totalW) / 2;
    const cardY = py + 60;
    pageCrops.forEach((crop, i) => {
      const cx = startX + i * (cardW + gap);
      const stock = state.player.getGood(crop.id);
      const levelLocked = !isUnlocked('crop', crop.id, lv);
      const locked = levelLocked || stock < 1;
      fillRoundRect(ctx, cx, cardY, cardW, cardH, 14, locked ? '#E4DFD3' : '#FFF4DC');
      strokeRoundRect(ctx, cx, cardY, cardW, cardH, 14, locked ? '#CFC7B6' : '#E0B96A', 2);
      fillCircle(ctx, cx + cardW / 2, cardY + 34, 22, locked ? '#D4CDBE' : crop.stageColors[2]);
      drawText(ctx, crop.icon || (crop.id === 'wheat' ? '🌾' : crop.id === 'carrot' ? '🥕' : '🌽'),
        cx + cardW / 2, cardY + 34, { size: 24 });
      drawText(ctx, crop.name, cx + cardW / 2, cardY + 68, {
        size: 14, color: locked ? '#9A9182' : '#4A3B2A', weight: 'bold',
      });
      const sub = levelLocked ? `🔒 ${getUnlockLevel('crop', crop.id)}级解锁`
        : stock < 1 ? '粮仓无货 · 先收获' : `持有 ${stock} · ${crop.growTime}秒`;
      drawText(ctx, sub, cx + cardW / 2, cardY + 88, {
        size: 10, color: locked ? '#A79E8E' : getGameConfig().colors.textLight,
      });
      if (!locked) ui._plantRects[crop.id] = { x: cx, y: cardY, w: cardW, h: cardH };
    });
    // 翻页控件（左右箭头，命中区 44px；点击只切页不播种）
    ui._plantPager = { prev: null, next: null, page, pageCount };
    if (page > 0) {
      drawText(ctx, '◀', 24, cardY + cardH / 2, { size: 24, color: '#4A3B2A' });
      ui._plantPager.prev = { x: 6, y: cardY + cardH / 2 - 22, w: 44, h: 44 };
    }
    if (page < pageCount - 1) {
      drawText(ctx, '▶', DESIGN_W - 24, cardY + cardH / 2, { size: 24, color: '#4A3B2A' });
      ui._plantPager.next = { x: DESIGN_W - 50, y: cardY + cardH / 2 - 22, w: 44, h: 44 };
    }
    drawText(ctx, `${page + 1}/${pageCount}`, DESIGN_W / 2, py + ph - 34, { size: 11, color: getGameConfig().colors.textLight });
    // 关闭按钮（44px 命中区）
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 16, { size: 12, color: getGameConfig().colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 44, w: 100, h: 44 };
  }

  /**
   * 农田处理面板（Hay Day 风格）：点已种植地块弹出。
   * 生长中显示五个动作：收割/铲除/浇水/施肥/除虫，条件不满足时灰显不可点；
   * v0.15：成熟态直接移除浇水/施肥/除虫三个照料按钮（成熟即退出照料周期），只留收割与铲除。
   * 与种子栏一致：点按钮=只处理选中地块；按住按钮拖出=关面板+划过满足条件的地块批量处理。
   */
  _drawCropPanel(ctx, state, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 16, ph = 250, px = 8, py = this.viewH - ph - 10;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);

    const idx = ui.selectedTile;
    const tile = state.tiles[idx];
    const crop = tile ? getCrop(tile.cropId) : null;
    const isMature = tile?.state === TILE_STATE.READY;
    const stateText = isMature ? '已成熟' : '生长中';
    drawText(ctx, `处理 ${crop?.name || '作物'} · ${stateText}`, DESIGN_W / 2, py + 26, {
      size: 17, color: '#4A3B2A', weight: 'bold',
    });
    drawText(ctx, isMature ? '已成熟 · 收割后地块才能再播种' : '点按钮处理这块 · 按住拖出可批量处理', DESIGN_W / 2, py + 45, {
      size: 10, color: getGameConfig().colors.textLight,
    });

    const ACTIONS = [
      { id: 'harvest', icon: '🌾', name: '收割', hint: '已成熟', color: '#2E7A3B' },
      { id: 'remove',  icon: '🪓', name: '铲除', hint: '未成熟', color: '#8B5E3C' },
      { id: 'water',   icon: '💧', name: '浇水', hint: '地块干燥', color: '#2E6FA8' },
      { id: 'fertilize', icon: '🌱', name: '施肥', hint: '肥力不足', color: '#5A8A2E' },
      { id: 'deworm',  icon: '🐛', name: '除虫', hint: '作物长虫', color: '#A85F00' },
    ].filter(a => !isMature || !['water', 'fertilize', 'deworm'].includes(a.id));
    ui._cropActionRects = {};
    const cardW = 68, cardH = 84, gap = 6;
    const totalW = ACTIONS.length * cardW + (ACTIONS.length - 1) * gap;
    const startX = (DESIGN_W - totalW) / 2;
    const cardY = py + 58;
    const colors = getGameConfig().colors;
    ACTIONS.forEach((a, i) => {
      const cx = startX + i * (cardW + gap);
      const enabled = idx != null && state.canAct(a.id, idx);
      fillRoundRect(ctx, cx, cardY, cardW, cardH, 12, enabled ? '#FFF4DC' : '#E4DFD3');
      strokeRoundRect(ctx, cx, cardY, cardW, cardH, 12, enabled ? colors.panelBorder : '#CFC7B6', 2);
      ctx.globalAlpha = enabled ? 1 : 0.45;
      drawText(ctx, a.icon, cx + cardW / 2, cardY + 28, { size: 24 });
      drawText(ctx, a.name, cx + cardW / 2, cardY + 53, {
        size: 13, color: enabled ? '#4A3B2A' : colors.textLight, weight: 'bold',
      });
      drawText(ctx, a.hint, cx + cardW / 2, cardY + 70, {
        size: 9, color: colors.textLight,
      });
      ctx.globalAlpha = 1;
      // 仅可用按钮注册热区，灰掉的自然点不到
      if (enabled) ui._cropActionRects[a.id] = { x: cx, y: cardY, w: cardW, h: cardH };
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 16, { size: 12, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 42, w: 100, h: 44 };
  }

  /** 订单面板 */
  _drawOrdersPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 420, px = 16, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '📋 农场订单', DESIGN_W / 2, py + 28, { size: 18, color: '#4A3B2A', weight: 'bold' });
    const orders = state.getOrderViews();
    ui._orderRects = {};
    ui._orderAbandonRects = {};
    orders.forEach((o, i) => {
      const cx = px + 14, cy = py + 48 + i * 100, cw = pw - 28, ch = 90;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, '#F8EFD8');
      drawText(ctx, o.name, cx + 14, cy + 18, { size: 14, color: '#4A3B2A', align: 'left', weight: 'bold' });
      // 需求
      // v0.50：订单需求直接带道具图标，与仓库/粮仓列表同源
      const reqStr = Object.entries(o.require)
        .map(([g, n]) => `${getGood(g)?.icon || '📦'}${getGood(g)?.name || g}×${n}`).join('  ');
      drawText(ctx, `需求: ${reqStr}`, cx + 14, cy + 40, { size: 11, color: getGameConfig().colors.textLight, align: 'left' });
      drawText(ctx, `奖励: ${o.rewardGold}金币 + ${o.rewardExp}经验`, cx + 14, cy + 58, { size: 12, color: getGameConfig().colors.rewardText, align: 'left' });
      // v0.10：交付 / 放弃两枚并排，热区高度 44px；放弃不扣道具、不给奖励
      const deliverW = 72, abandonW = 62, btnH = 44, gap = 8, btnY = cy + 20;
      const abandonX = cx + cw - 14 - abandonW;
      const deliverX = abandonX - gap - deliverW;
      fillRoundRect(ctx, deliverX, btnY, deliverW, btnH, 10, o.canComplete ? colors.btnSuccess : colors.btnDisabled);
      drawText(ctx, o.canComplete ? '交付' : '缺货', deliverX + deliverW / 2, btnY + btnH / 2,
        { size: 14, color: '#FFF', weight: 'bold' });
      if (o.canComplete) ui._orderRects[o.id] = { x: deliverX, y: btnY, w: deliverW, h: btnH };
      // v0.69：Demo 鸡蛋订单交付前订单锁定，放弃按钮灰显且不注册热区（状态层同步拒绝）
      const locked = state.isDemoOrderLocked();
      fillRoundRect(ctx, abandonX, btnY, abandonW, btnH, 10, locked ? '#D9D2C4' : '#E4D9C6');
      drawText(ctx, '放弃', abandonX + abandonW / 2, btnY + btnH / 2,
        { size: 12, color: locked ? '#A8A096' : '#8A6B4A', weight: 'bold' });
      if (!locked) ui._orderAbandonRects[o.id] = { x: abandonX, y: btnY, w: abandonW, h: btnH };
    });
    const refresh = state.getOrderRefreshView();
    if (orders.length === 0) {
      drawText(ctx, refresh.refreshing ? `📦 新订单 ${refresh.remaining}s 后送达` : '暂无订单',
        DESIGN_W / 2, py + 176, { size: 16, color: '#8A6B4A', weight: 'bold' });
    }
    const lockedHint = state.isDemoOrderLocked()
      ? '🔒 交付 Demo 鸡蛋订单前订单保持锁定（不可放弃）'
      : `全部完成或放弃后 ${refresh.total}s 刷新订单`;
    drawText(ctx, lockedHint, DESIGN_W / 2, py + ph - 68,
      { size: 11, color: '#A29884' });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: getGameConfig().colors.textLight });
    // 热区扩大到 44px（D-10），视觉文字位置不变
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /**
   * v0.45 统一建筑操作栏骨架：贴屏幕底部。
   * 规则（GDD §4.36 / §4.38）：工坊、饲料厂、养殖舍点击后从下方升起操作栏，栏内点击操作项执行；
   * 住房、订单等特殊建筑，以及 v0.47 恢复居中弹窗的粮仓/仓库，均由各自绘制函数负责，不调用本骨架。
   * 返回布局基线供各建筑铺内容；关闭热区与 _modalRect 在此统一注册，
   * 因此「点窗外关闭 / 点✕关闭」的既有逻辑与 viewport 测试无需改动。
   */
  _drawActionBar(ctx, ui, { title, subtitle = '', ph = 300 }) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 16, px = 8, py = this.viewH - ph - 8;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    // 顶部拉手：与商店底部抽屉同一视觉语言，暗示「从下方升起」
    fillRoundRect(ctx, DESIGN_W / 2 - 26, py + 8, 52, 4, 2, '#D9BE86');
    drawText(ctx, title, DESIGN_W / 2, py + 32, { size: 17, color: colors.text, weight: 'bold' });
    if (subtitle) drawText(ctx, subtitle, DESIGN_W / 2, py + 52, { size: 10, color: colors.textLight });
    // 关闭按钮固定在栏底，44px 命中区
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 15, { size: 12, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 39, w: 100, h: 44 };
    return { px, py, pw, ph, contentTop: py + (subtitle ? 64 : 46), bottomLimit: py + ph - 44 };
  }

  /**
   * v0.78 P0-B：清障面板（点长线障碍 → 底部操作栏）。
   * 显示障碍类型/所需工具/持有量，以及滑动清理进度条。
   * 真正的清理由 InputSystem 的 obstacleClear 手势累计滑动完成后调用 clearLongTermObstacle。
   */
  _drawObstaclePanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const view = ui._obstacleView;
    const { px, py, pw, contentTop } = this._drawActionBar(ctx, ui, {
      title: view ? `${view.icon} ${view.kindName}` : '清理障碍', ph: 260,
      subtitle: '按住面板并左右滑动即可清理',
    });
    if (!view) {
      drawText(ctx, '障碍数据已失效', DESIGN_W / 2, contentTop + 40, { size: 13, color: colors.textLight });
      return;
    }
    const prog = state.getExpansionProgress();
    drawText(ctx, `长线清障进度 ${prog.cleared}/${prog.total}`, DESIGN_W / 2, contentTop + 16,
      { size: 11, color: colors.textLight });
    const toolIcon = getGood(view.tool)?.icon || '🛠️';
    const toolOk = view.canClear;
    fillRoundRect(ctx, px + 16, contentTop + 34, pw - 32, 52, 10, toolOk ? '#EAF3DE' : '#FCEBEB');
    drawText(ctx, `${toolIcon} ${view.toolName}`, px + 30, contentTop + 52,
      { size: 14, color: '#4A3B2A', align: 'left', weight: 'bold' });
    drawText(ctx, toolOk ? `持有 ×${view.have} · 可以清理` : view.reason, px + 30, contentTop + 72,
      { size: 11, color: toolOk ? '#3B6D11' : '#A32D2D', align: 'left' });
    // 滑动进度条：ui._obstacleSwipeProgress ∈ [0,1]，达标后自动清理
    const swipe = Math.max(0, Math.min(1, Number(ui._obstacleSwipeProgress) || 0));
    drawProgressBar(ctx, px + 16, contentTop + 106, pw - 32, 14, swipe,
      'rgba(0,0,0,0.16)', toolOk ? '#639922' : '#B4B2A9');
    drawText(ctx, toolOk ? `滑动清理 ${Math.round(swipe * 100)}%` : '缺少工具，无法清理',
      DESIGN_W / 2, contentTop + 140, { size: 12, color: colors.textLight });
  }

  /**
   * v0.78 P1：仓储升级按钮 + 成本/缺口提示。
   * 视觉高度与热区对齐（44px），避免热区压到下方道具卡；
   * 材料与金币缺口直接展示，让"卡住玩家"有明确目标而不是一个无说明的按钮。
   */
  _drawStorageUpgrade(ctx, state, ui, store, px, py, pw, rectKey) {
    const up = state.getStorageUpgradeView?.(store);
    const lv = state.getStorageLevel?.(store) || 1;
    const ready = !!up?.canUpgrade;
    const labelName = store === 'granary' ? '粮仓' : '仓库';
    const fillColor = ready
      ? (store === 'granary' ? '#C0DD97' : '#B5D4F4')
      : '#E8E2D5';
    fillRoundRect(ctx, px + 18, py + 92, pw - 36, 44, 8, fillColor);
    drawText(ctx,
      up?.maxed ? `${labelName} Lv${lv} · 已满级` : ready ? `⬆ 升级${labelName}（材料齐全）` : `⬆ 升级${labelName}`,
      DESIGN_W / 2, py + 114, { size: 13, color: '#4A3B2A', weight: ready ? 'bold' : 'normal' });
    ui[rectKey] = { x: px + 18, y: py + 92, w: pw - 36, h: 44 };
    if (up && !up.maxed) {
      const cost = Object.entries(up.goods || {}).map(([g, n]) => {
        const short = up.missingGoods?.[g] || 0;
        return `${getGood(g)?.name || g}×${n}${short ? `(缺${short})` : ''}`;
      }).join(' ');
      drawText(ctx, `升级 Lv${up.targetLevel} · 容量 ${up.newCapacity} · ${up.gold}金币`,
        DESIGN_W / 2, py + 151, { size: 11, color: '#6B5B49' });
      drawText(ctx, `材料 ${cost}`, DESIGN_W / 2, py + 167,
        { size: 10, color: up.goldShort > 0 ? '#A33B2A' : '#6B5B49' });
    }
  }

  /**
   * v0.47：粮仓恢复 v0.45 之前的居中弹窗模式（系统默认建筑，只读库存）。
   * 只存农作物，收获自动入仓、播种直接扣仓；顶部显示容量条，不提供出售。
   */
  _drawGranaryPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 440, px = 16, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🌾 粮仓 · 农作物', DESIGN_W / 2, py + 26, { size: 18, color: '#4A3B2A', weight: 'bold' });

    const used = state.player.getUsedCapacity('granary');
    const cap = state.player.getCapacity('granary');
    drawProgressBar(ctx, px + 18, py + 60, pw - 36, 8, cap ? used / cap : 0, 'rgba(0,0,0,0.18)', '#D9A441');
    drawText(ctx, `库容 ${used}/${cap}`, px + 18, py + 80,
      { size: 11, color: used >= cap ? '#A33B2A' : colors.textLight, align: 'left' });
    // v0.78 P0-C：粮仓升级按钮 + 成本/缺口提示
    this._drawStorageUpgrade(ctx, state, ui, 'granary', px, py, pw, '_granaryUpgradeRect');

    const entries = state.player.getItems('granary');
    if (entries.length === 0) {
      drawText(ctx, '粮仓空空的，快去收获吧！', DESIGN_W / 2, py + 210, { size: 13, color: colors.textLight });
    } else {
      entries.slice(0, 4).forEach(([good, qty], i) => {
        const cx = px + 16, cy = py + 186 + i * 46, cw = pw - 32, ch = 42;
        fillRoundRect(ctx, cx, cy, cw, ch, 10, '#F8EFD8');
        drawText(ctx, getGood(good)?.icon || '📦', cx + 15, cy + 21, { size: 16, align: 'left' });
        drawText(ctx, getGood(good)?.name || good, cx + 40, cy + 22, { size: 13, color: '#4A3B2A', align: 'left', weight: 'bold' });
        drawText(ctx, `×${qty}`, cx + 132, cy + 22, { size: 13, color: colors.textLight, align: 'left' });
        drawText(ctx, '可播种', cx + cw - 14, cy + 22, { size: 11, color: '#7A8B69', align: 'right' });
      });
    }
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /**
   * v0.47：仓库恢复 v0.45 之前的居中弹窗模式（系统默认建筑，只读库存）。
   * 只存副产品/工具/饲料/材料/加工品；面板只有标题、库容条、道具列表与关闭按钮。
   */
  _drawInventoryPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 32, ph = 440, px = 16, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '📦 仓库 · 道具', DESIGN_W / 2, py + 26, { size: 18, color: '#4A3B2A', weight: 'bold' });

    const used = state.player.getUsedCapacity('warehouse');
    const cap = state.player.getCapacity('warehouse');
    drawProgressBar(ctx, px + 18, py + 60, pw - 36, 8, cap ? used / cap : 0, 'rgba(0,0,0,0.18)', '#2E6FA8');
    drawText(ctx, `库容 ${used}/${cap}`, px + 18, py + 80,
      { size: 11, color: used >= cap ? '#A33B2A' : colors.textLight, align: 'left' });
    // v0.78 P0-C：仓库升级按钮 + 成本/缺口提示
    this._drawStorageUpgrade(ctx, state, ui, 'warehouse', px, py, pw, '_inventoryUpgradeRect');

    // v0.67：种子道具已整体移除，仓库恢复按入库顺序展示，不再需要种子优先排序
    const entries = state.player.getItems('warehouse');
    if (entries.length === 0) {
      drawText(ctx, '仓库空空的，农产品会存入粮仓', DESIGN_W / 2, py + 210, { size: 13, color: colors.textLight });
    } else {
      entries.slice(0, 4).forEach(([good, qty], i) => {
        const cx = px + 16, cy = py + 186 + i * 46, cw = pw - 32, ch = 42;
        fillRoundRect(ctx, cx, cy, cw, ch, 10, '#F8EFD8');
        drawText(ctx, getGood(good)?.icon || '📦', cx + 15, cy + 21, { size: 16, align: 'left' });
        drawText(ctx, getGood(good)?.name || good, cx + 40, cy + 22, { size: 13, color: '#4A3B2A', align: 'left', weight: 'bold' });
        drawText(ctx, `×${qty}`, cx + 132, cy + 22, { size: 13, color: colors.textLight, align: 'left' });
        drawText(ctx, '订单物资', cx + cw - 14, cy + 22, { size: 11, color: '#7A8B69', align: 'right' });
      });
    }

    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /**
   * 玩家信息面板（v0.39）：点击住房打开。
   * 上半为玩家卡（称号 / 等级 / 经验条 / 金币钻石）与农场概览，
   * 下半为可切换设置与只读系统信息；设置热区与绘制同源注册到 ui._playerSettingRects。
   */
  _drawPlayerPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    // v0.51：移除振动开关后面板收紧 42px，只读信息上移，避免空出一行
    const pw = DESIGN_W - 32, ph = 510, px = 16, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🏠 玩家信息', DESIGN_W / 2, py + 27, { size: 18, color: '#4A3B2A', weight: 'bold' });

    // v0.88：未授权微信头像昵称时给一个显式入口；wx.createUserInfoButton 必须由用户点击触发
    const canAuthWx = typeof wx !== 'undefined' && typeof wx.createUserInfoButton === 'function';
    if (canAuthWx && !WxProfileService.getProfile()?.avatarUrl) {
      fillRoundRect(ctx, px + pw - 112, py + 13, 96, 28, 9, '#2E7A3B');
      drawText(ctx, '微信头像昵称', px + pw - 64, py + 27,
        { size: 11, color: '#FFFFFF', weight: 'bold' });
      ui._playerWxAuthRect = { x: px + pw - 112, y: py + 13, w: 96, h: 28 };
    } else {
      ui._playerWxAuthRect = null;
    }

    const p = state.player;
    const info = state.getLevelInfo();
    const cardX = px + 14, cardY = py + 44, cardW = pw - 28, cardH = 104;
    fillRoundRect(ctx, cardX, cardY, cardW, cardH, 14, '#FFF4DC');
    strokeRoundRect(ctx, cardX, cardY, cardW, cardH, 14, '#E0B96A', 2);
    // v0.88：已授权时用真实微信头像（wx.createImage 加载微信 CDN），未授权保留 emoji
    const wxProfile = WxProfileService.getProfile();
    const avatarImg = WxProfileService.getAvatarImage();
    fillCircle(ctx, cardX + 38, cardY + 38, 25, '#F2D49B');
    if (avatarImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cardX + 38, cardY + 38, 25, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(avatarImg, cardX + 13, cardY + 13, 50, 50);
      ctx.restore();
    } else {
      drawText(ctx, wxProfile ? '🌾' : '🙂', cardX + 38, cardY + 38, { size: 24 });
    }
    drawText(ctx, wxProfile?.nickName || p.levelTitle || '农场新手', cardX + 74, cardY + 24,
      { size: 15, color: '#4A3B2A', weight: 'bold', align: 'left' });
    drawText(ctx, `Lv.${info.level}`, cardX + 74, cardY + 46,
      { size: 12, color: colors.textLight, align: 'left' });
    drawText(ctx, `🪙 ${p.gold}`, cardX + cardW - 12, cardY + 24,
      { size: 12, color: '#9A6B1F', align: 'right', weight: 'bold' });
    drawText(ctx, `💎 ${p.diamonds}`, cardX + cardW - 12, cardY + 46,
      { size: 12, color: '#2E6FA8', align: 'right', weight: 'bold' });
    const expDone = Math.max(0, p.totalExp - (info.current || 0));
    const expNeed = info.next ? Math.max(1, info.next - (info.current || 0)) : 1;
    const expRatio = info.next ? Math.min(1, expDone / expNeed) : 1;
    drawProgressBar(ctx, cardX + 74, cardY + 62, cardW - 96, 8, expRatio,
      'rgba(0,0,0,0.16)', '#7A8B69');
    drawText(ctx, info.next ? `经验 ${expDone}/${expNeed}` : `累计经验 ${p.totalExp}`,
      cardX + 74, cardY + 84, { size: 10, color: colors.textLight, align: 'left' });

    drawText(ctx, '农场概览', px + 18, py + 168,
      { size: 13, color: '#4A3B2A', weight: 'bold', align: 'left' });
    const stats = [
      ['开垦耕地', `${state.tiles.length} 块`],
      ['进行中订单', `${p.activeOrders.length} 个`],
      ['农场阶段', `${state.demo.step}/${getDemoSteps().length}`],
      ['库存合计', `${p.getUsedCapacity('granary') + p.getUsedCapacity('warehouse')} 件`],
    ];
    const cellW = (pw - 34) / 2;
    stats.forEach(([label, value], i) => {
      const cx = px + 14 + (i % 2) * (cellW + 6);
      const cy = py + 180 + Math.floor(i / 2) * 46;
      fillRoundRect(ctx, cx, cy, cellW, 40, 10, '#F8EFD8');
      drawText(ctx, label, cx + 10, cy + 14, { size: 10, color: colors.textLight, align: 'left' });
      drawText(ctx, value, cx + 10, cy + 29,
        { size: 12, color: '#4A3B2A', weight: 'bold', align: 'left' });
    });

    drawText(ctx, '设置', px + 18, py + 284,
      { size: 13, color: '#4A3B2A', weight: 'bold', align: 'left' });
    ui._playerSettingRects = {};
    // v0.51：振动反馈已移除，玩家信息面板只保留操作提示一项
    const toggles = [
      ['panHint', '操作提示', '显示场景拖动提示'],
    ];
    toggles.forEach(([key, label, desc], i) => {
      const cx = px + 14, cy = py + 296 + i * 50, cw = pw - 28, ch = 44;
      fillRoundRect(ctx, cx, cy, cw, ch, 10, '#F8EFD8');
      const on = state.settings?.[key] !== false;
      drawText(ctx, label, cx + 12, cy + 16,
        { size: 13, color: '#4A3B2A', weight: 'bold', align: 'left' });
      drawText(ctx, desc, cx + 12, cy + 32, { size: 10, color: colors.textLight, align: 'left' });
      const sw = 44, sh = 24, sx = cx + cw - sw - 12, sy = cy + 10;
      fillRoundRect(ctx, sx, sy, sw, sh, 12, on ? '#7A8B69' : '#CFC7B6');
      fillCircle(ctx, on ? sx + sw - 12 : sx + 12, sy + 12, 10, '#FFF8E8');
      drawText(ctx, on ? '开' : '关', on ? sx + 12 : sx + sw - 12, sy + 17,
        { size: 10, color: on ? '#FFF8E8' : '#6B6355' });
      ui._playerSettingRects[key] = { x: cx, y: cy, w: cw, h: ch };
    });

    // 合规入口：从玩家住房面板进入，不新增系统按钮（遵守"功能归建筑"铁律）
    const lx = px + 14, ly = py + 346, lw = pw - 28, lh = 38;
    fillRoundRect(ctx, lx, ly, lw, lh, 10, '#F4E6C4');
    strokeRoundRect(ctx, lx, ly, lw, lh, 10, '#C9A24B', 1.5);
    drawText(ctx, '用户协议 · 隐私政策 · 实名引导', DESIGN_W / 2, ly + lh / 2,
      { size: 12, color: '#8A5A20', weight: 'bold' });
    ui._playerLegalRect = { x: lx, y: ly, w: lw, h: lh };

    const d = p.lastSaveAt ? new Date(p.lastSaveAt * 1000) : null;
    const pad = n => String(n).padStart(2, '0');
    const stamp = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '尚未存档';
    const readonlyRows = [
      ['自动存档', '开启 · 每次操作后保存'],
      ['游戏版本', 'v0.69 · Demo'],
      ['上次存档', stamp],
    ];
    readonlyRows.forEach(([label, value], i) => {
      const cy = py + 396 + i * 20;
      drawText(ctx, label, px + 18, cy, { size: 10, color: colors.textLight, align: 'left' });
      drawText(ctx, value, px + pw - 18, cy, { size: 10, color: '#6B6355', align: 'right' });
    });

    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 16, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 46, w: 100, h: 44 };
  }

  /**
   * v0.50：生产建筑队列条（工坊 / 饲料厂共用）。
   * v0.62 串行口径：制作中 / 完成 / 排队可同时出现在不同格；完成后自动续产，
   * 每个完成格各自可点取，每格带产出道具图标。
   * 解锁不再是独立标题按钮，而是接在队列框后面的「解锁格」（满 5 条时不显示）。
   * 返回下一区块的 top 基线；同时注册按格取出热区与解锁格热区。
   */
  _drawProductionQueue(ctx, state, ui, { px, pw, top, kind }) {
    const colors = getGameConfig().colors;
    const view = state.getProductionQueueView(kind);
    const isFeed = kind === 'feedmill';
    const collectKey = isFeed ? '_feedCollectRects' : '_recipeCollectRects';
    const legacyKey = isFeed ? '_feedCollectRect' : '_recipeCollectRect';
    const unlockKey = isFeed ? '_feedUnlockRect' : '_recipeUnlockRect';
    ui[collectKey] = {};
    ui[legacyKey] = null;
    ui[unlockKey] = null;

    // v0.50：标题后不再显示 3/5，队列数由格子数量自解释
    drawText(ctx, '生产队列', px + 16, top + 12, {
      size: 11, color: colors.text, align: 'left', weight: 'bold',
    });
    drawText(ctx, '完成自动续产', px + pw - 16, top + 12, {
      size: 9, color: '#8A6A3A', align: 'right',
    });

    const canUnlock = view.nextCost !== null;
    const cells = view.unlocked + (canUnlock ? 1 : 0);
    const gap = 6, ch = 48;
    const cw = Math.floor((pw - 28 - gap * (cells - 1)) / cells);
    const sy = top + 22;

    view.slots.forEach((s, i) => {
      const cx = px + 14 + i * (cw + gap);
      const queued = s.state === 'queued';
      const bg = s.state === 'done' ? '#DFF0C8'
        : s.state === 'processing' ? '#F5E9CE'
          : queued ? '#E3D9C1' : '#EDE3CF';
      fillRoundRect(ctx, cx, sy, cw, ch, 9, bg);
      const good = getGood(s.outputGood);
      if (good) drawText(ctx, good.icon || '📦', cx + 9, sy + 16, { size: 16, align: 'left' });
      const label = s.state === 'done' ? '完成'
        : s.state === 'processing' ? '制作中' : queued ? '排队' : '空闲';
      drawText(ctx, label, cx + 30, sy + 16, {
        size: 10,
        color: s.state === 'done' ? colors.successText : queued ? '#8A6A3A' : colors.text,
        align: 'left', weight: 'bold',
      });
      if (s.state === 'processing') {
        drawProgressBar(ctx, cx + 8, sy + 32, cw - 16, 5, s.progress, '#E8DCC0', '#F0A93B');
      } else if (s.state === 'done') {
        drawText(ctx, '点取', cx + 30, sy + 35, {
          size: 9, color: colors.successText, align: 'left',
        });
      } else if (queued) {
        drawText(ctx, `×${s.outputAmount}`, cx + cw - 8, sy + 35, {
          size: 9, color: '#8A6A3A', align: 'right',
        });
      }
      if (s.state === 'done') {
        const rect = { x: cx, y: sy, w: cw, h: ch, index: i };
        ui[collectKey][i] = rect;
        if (!ui[legacyKey]) ui[legacyKey] = rect;
      }
    });

    // 解锁格与队列格同高同宽，直接排在最后一条队列右边
    if (canUnlock) {
      const ux = px + 14 + view.unlocked * (cw + gap);
      fillRoundRect(ctx, ux, sy, cw, ch, 9, '#DCE7F7');
      drawText(ctx, '💎', ux + cw / 2, sy + 16, { size: 16 });
      drawText(ctx, `${view.nextCost}钻解锁`, ux + cw / 2, sy + 35, {
        size: 10, color: '#3F67A0', weight: 'bold',
      });
      ui[unlockKey] = { x: ux, y: sy, w: cw, h: ch };
    }
    return sy + ch + 10;
  }

  /**
   * 加工坊（普通建筑）：底部操作栏。
   * v0.45：成品取出也收进栏内；v0.48：顶部增加 3→5 生产队列与钻石解锁。
   */
  _drawRecipePanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const { px, pw, contentTop } = this._drawActionBar(ctx, ui, {
      title: '🔨 加工坊', subtitle: '粮仓作物 → 加工成品 · 完成自动续产', ph: 410,
    });
    const ws = state.workshop;
    const queueTop = this._drawProductionQueue(ctx, state, ui, {
      px, pw, top: contentTop, kind: 'workshop',
    });

    drawText(ctx, '加工配方', px + 18, queueTop + 4, {
      size: 11, color: colors.textLight, align: 'left', weight: 'bold',
    });
    const recipes = Object.values(getRecipes());
    const lv = state.getLevelInfo().level;
    const idle = ws.idleCount();
    const needCollect = idle === 0 && ws.hasDone();
    ui._recipeRects = {};
    recipes.forEach((r, i) => {
      const cx = px + 14, cy = queueTop + 14 + i * 68, cw = pw - 28, ch = 62;
      const levelLocked = !isUnlocked('recipe', r.id, lv);
      const canStart = !levelLocked && idle > 0;
      fillRoundRect(ctx, cx, cy, cw, ch, 11, levelLocked ? '#E8E2D5' : canStart ? '#F5E6C0' : '#EDE3CF');
      drawText(ctx, r.name, cx + 12, cy + 18, { size: 13, color: colors.text, align: 'left', weight: 'bold' });
      const inputStr = Object.entries(r.inputs).map(([g, n]) => `${getGood(g)?.name || g}×${n}`).join(' + ');
      drawText(ctx, levelLocked ? `🔒 ${getUnlockLevel('recipe', r.id)}级解锁` : `${inputStr} → ${getGood(r.output)?.name || r.output}`,
        cx + 12, cy + 40, { size: 10, color: colors.textLight, align: 'left' });
      const bx = cx + cw - 78, by = cy + 14, bw = 66, bh = 34;
      fillRoundRect(ctx, bx, by, bw, bh, 9, canStart ? colors.btnInfo : colors.btnDisabled);
      const btnLabel = levelLocked ? '锁定' : canStart ? '制作' : needCollect ? '先取出' : '队列已满';
      drawText(ctx, btnLabel, bx + bw / 2, by + bh / 2, {
        size: 12, color: '#FFF', weight: 'bold',
      });
      if (canStart) ui._recipeRects[r.id] = { x: bx, y: by - 5, w: bw, h: bh + 10 };
    });
  }

  /**
   * 饲料厂（普通建筑）：底部操作栏 = 独立生产槽 + 饲料配方卡。
   * v0.45：从居中弹窗并入统一操作栏，热区名保持不变（_feedCollectRect / _feedRecipeRects）。
   */
  _drawFeedMillPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const view = state.getFeedMillView();
    // v0.48：库存数字直接作为 subtitle 交给骨架绘制，避免与标题文字重叠
    const { px, py, pw, contentTop } = this._drawActionBar(ctx, ui, {
      title: '🌾 饲料厂',
      subtitle: `粮仓小麦 ${state.player.getGood('wheat')} · 鸡${view.feedStocks.chickenFeed} 牛${view.feedStocks.cowFeed} 羊${view.feedStocks.sheepFeed}`,
      ph: 470,
    });

    const queueTop = this._drawProductionQueue(ctx, state, ui, {
      px, pw, top: contentTop, kind: 'feedmill',
    });

    drawText(ctx, '饲料配方（原料来自粮仓）', px + 18, queueTop + 4, {
      size: 11, color: colors.textLight, align: 'left', weight: 'bold',
    });
    const views = state.getFeedRecipeViews();
    ui._feedRecipeRects = {};
    views.forEach((r, i) => {
      const cx = px + 14, cy = queueTop + 14 + i * 84, cw = pw - 28, ch = 76;
      fillRoundRect(ctx, cx, cy, cw, ch, 11, r.available ? '#F5E6C0' : '#E8E2D5');
      drawText(ctx, r.name, cx + 12, cy + 18, { size: 13, color: colors.text, align: 'left', weight: 'bold' });
      const inputStr = Object.entries(r.inputs).map(([g, n]) => `${getGood(g)?.name || g}×${n}`).join(' + ');
      const sub = r.available
        ? `${inputStr} → ${getGood(r.output)?.name || '饲料'}×${r.outputAmount} · ${r.processTime}s`
        : r.reason;
      drawText(ctx, sub, cx + 12, cy + 44, { size: 10, color: r.available ? colors.textLight : colors.btnDisabled, align: 'left' });
      const bx = cx + cw - 78, by = cy + 18, bw = 66, bh = 36;
      fillRoundRect(ctx, bx, by, bw, bh, 9, r.available ? colors.btnInfo : colors.btnDisabled);
      drawText(ctx, r.available ? '制作' : '不可用', bx + bw / 2, by + bh / 2, {
        size: 12, color: '#FFF', weight: 'bold',
      });
      if (r.available) ui._feedRecipeRects[r.id] = { x: bx, y: by - 5, w: bw, h: bh + 10 };
    });
    drawText(ctx, '点最左「完成」格取出 · 左侧完成后排队自动补位', DESIGN_W / 2, py + 400, {
      size: 10, color: colors.textLight,
    });
  }

  /**
   * 养殖舍（普通建筑）：底部操作栏。
   * v0.45：取消原「我的牧场」全槽位居中面板，改为点击场景中具体养殖建筑后，
   * 底部只出该建筑对应栏位的操作菜单（喂养 / 收取 / 买动物）。
   * 热区仍写 _habitatRects[slot] 以兼容既有测试与输入分发。
   */
  _drawRanchPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const { px, pw, contentTop } = this._drawActionBar(ctx, ui, {
      title: '🐄 养殖围栏', subtitle: '按住操作拖到围栏里的动物身上 · 划过多只连续执行', ph: 320,
    });
    const views = state.getHabitatViews();
    // 选中栏位：优先点击建筑时写入的 selectedHabitat；否则回退到首个已建栏位
    let slot = ui.selectedHabitat;
    if (!Number.isInteger(slot) || !views[slot]) {
      const built = views.findIndex(v => v.buildingUid || v.state !== HABITAT_STATE.EMPTY);
      slot = built >= 0 ? built : 0;
    }
    ui.selectedHabitat = slot;
    const v = views[slot];
    ui._habitatRects = {};
    ui._habitatActionRects = {};
    if (!v) return;

    if (!v.animals.length) {
      // 空围栏：保留「买动物 / 去建造」入口，动物从商店拖出放进围栏
      const hasBuilding = !!v.buildingUid;
      const cx = px + 14, cw = pw - 28, cardY = contentTop;
      fillRoundRect(ctx, cx, cardY, cw, 150, 14, '#EFE9DC');
      drawText(ctx, hasBuilding ? (v.buildingName || '养殖围栏') : `栏位 ${slot + 1}`,
        cx + 16, cardY + 36, { size: 15, color: colors.text, align: 'left', weight: 'bold' });
      drawText(ctx, hasBuilding ? `等待${getAnimal(v.shelterFor)?.animal || '动物'}入住 →` : '尚未建造养殖建筑 · 到商店购买',
        cx + 16, cardY + 66, { size: 11, color: colors.textLight, align: 'left' });
      const action = hasBuilding ? 'buyAnimal' : 'build';
      const b = { x: cx + cw - 96, y: cardY + 18, w: 80, h: 44 };
      fillRoundRect(ctx, b.x, b.y, b.w, b.h, 10, colors.btnInfo);
      drawText(ctx, hasBuilding ? '买动物' : '去建造', b.x + b.w / 2, b.y + b.h / 2, {
        size: 13, color: '#FFF', weight: 'bold',
      });
      ui._habitatRects[slot] = { ...b, action, slot };
      drawText(ctx, `围栏最多住 ${v.capacity} 只 · 商店「动物」页拖入`, DESIGN_W / 2, contentTop + 180, {
        size: 10, color: colors.textLight,
      });
      return;
    }

    const cfg = v.animal || getAnimal(v.shelterFor);
    const name = cfg?.animal || '动物';
    const counts = v.stageCounts || {};
    drawText(ctx, `${name}围栏  ${v.animals.length}/${v.capacity}`, px + 16, contentTop + 10, {
      size: 15, color: colors.text, align: 'left', weight: 'bold',
    });
    drawText(ctx, `走动 ${counts.move || 0} · 生产 ${counts.producing || 0} · 有蛋 ${counts.nesting || 0} · 趴窝 ${counts.resting || 0}`,
      px + 16, contentTop + 32, { size: 10, color: colors.textLight, align: 'left' });

    // 个体状态点：每只动物一颗，颜色对应四阶段
    const dotColor = { move: '#8CCB5A', producing: '#F0B84A', nesting: '#F2C14E', resting: '#A79B8D' };
    v.animals.forEach((a, i) => {
      const x = px + 26 + i * 34, y = contentTop + 60;
      fillCircle(ctx, x, y, 11, dotColor[a.stage] || '#DDD');
      drawText(ctx, String(i + 1), x, y, { size: 10, color: a.stage === 'nesting' ? '#8A6A3A' : '#FFF', weight: 'bold' });
    });

    // 两个可拖出的操作卡：轻点=对全栏可执行动物执行；拖动=逐只划过执行
    const cardY = contentTop + 88, cardH = 88, gap = 12;
    const cardW = (pw - 28 - gap) / 2;
    const feedable = (counts.move || 0) + (counts.resting || 0);
    const cards = [
      {
        action: 'feed', x: px + 14, icon: '🌾', title: '喂养',
        enabled: feedable > 0 && v.feedReady,
        sub: !v.feedReady
          ? `${v.feedName || '饲料'}不足 ×${v.feedAmount}`
          : `可喂 ${feedable} 只 · ${v.feedName || '饲料'}×${v.feedAmount}`,
      },
      {
        action: 'collect', x: px + 14 + cardW + gap, icon: '🥚', title: '收取',
        enabled: (counts.nesting || 0) > 0,
        sub: `${counts.nesting || 0} 只有蛋可收`,
      },
    ];
    cards.forEach(c => {
      fillRoundRect(ctx, c.x, cardY, cardW, cardH, 14, c.enabled ? '#F5E6C0' : '#E8E2D5');
      drawText(ctx, c.icon, c.x + 24, cardY + 27, { size: 20 });
      drawText(ctx, c.title, c.x + 48, cardY + 24, {
        size: 15, color: colors.text, align: 'left', weight: 'bold',
      });
      drawText(ctx, c.sub, c.x + 14, cardY + 60, {
        size: 10, color: c.enabled ? colors.textLight : colors.btnDisabled, align: 'left',
      });
      if (c.enabled) {
        const rect = { x: c.x, y: cardY - 4, w: cardW, h: cardH + 8, action: c.action, slot };
        ui._habitatActionRects[c.action] = rect;
        // 兼容旧单一按钮热区：有蛋优先收取，否则喂养
        if (!ui._habitatRects[slot] || c.action === 'collect') {
          ui._habitatRects[slot] = {
            x: c.x + cardW - 84, y: cardY + 8, w: 76, h: 44,
            action: c.action, slot,
          };
        }
      }
    });
    drawText(ctx, '收完会趴窝 · 再喂一次才起身产蛋', DESIGN_W / 2, contentTop + 196, {
      size: 10, color: colors.textLight,
    });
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

  /**
   * 建造与扩建面板（五步 Demo）
   * STEP2 种植块 → STEP3 土地扩建 → STEP3 加工坊；灰显原因由 GameState.getBuildViews 提供
   */
  _drawBuildPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 48, ph = 340, px = 24, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🏗 建造与扩建', DESIGN_W / 2, py + 30, { size: 18, color: colors.text, weight: 'bold' });

    const views = typeof state.getBuildViews === 'function' ? state.getBuildViews() : [];
    ui._demoBuildRects = {};
    views.forEach((v, i) => {
      const cx = px + 16, cy = py + 52 + i * 76, cw = pw - 32, ch = 68;
      fillRoundRect(ctx, cx, cy, cw, ch, 12, v.done ? '#DFF0D8' : (v.available ? '#F5E6C0' : '#E8E2D5'));
      drawText(ctx, `${v.done ? '✅' : '🔨'} ${v.name}`, cx + 14, cy + 18,
        { size: 14, color: colors.text, align: 'left', weight: 'bold' });
      const sub = v.done ? '已完成' : (v.available ? `${v.cost} 金币 · 点击执行` : v.reason);
      drawText(ctx, sub, cx + 14, cy + 42,
        { size: 11, color: v.available ? colors.successText : colors.textLight, align: 'left' });
      if (v.available) ui._demoBuildRects[v.id] = { x: cx, y: cy, w: cw, h: ch };
    });
    drawText(ctx, '✕ 关闭', DESIGN_W / 2, py + ph - 18, { size: 13, color: colors.textLight });
    ui._modalClose = { x: DESIGN_W / 2 - 50, y: py + ph - 48, w: 100, h: 44 };
  }

  /**
   * 商店底部抽屉（v0.13）：四页签（养殖建筑 / 生产设施 / 动物 / 装饰）。
   * 布局锚点：抽屉下沿贴齐安全区底部；页签在卡片上方；卡片按页展示，最多三列。
   * 交互：点页签换页；按住卡片拖出 → 抽屉关闭露出场景 → 合法落点松手才扣费。
   */
  /**
   * v0.80：长线经营总面板。五个标签页共用一块木牌窗体，热区统一注册到
   * ui._businessRects，输入层只按 key 分发，避免渲染与点击各写一套坐标。
   */
  _drawBusinessPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const pw = DESIGN_W - 24, ph = 560, px = 12, py = Math.max(40, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 10, w: 44, h: 44 };
    ui._businessRects = {};
    if (ui.featureLocked) {
      this._drawFeatureLockedPanel(ctx, state, ui, px, py, pw, ph, '🏆 农场经营');
      return;
    }
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🏆 农场经营', px + 18, py + 30, { size: 17, color: colors.text, weight: 'bold', align: 'left' });
    drawText(ctx, '✕', px + pw - 32, py + 30, { size: 16, color: colors.textLight });
    const prosperity = state.getProsperityView();
    fillRoundRect(ctx, px + 12, py + 48, pw - 24, 42, 10, '#FFF4DC');
    strokeRoundRect(ctx, px + 12, py + 48, pw - 24, 42, 10, '#E0B96A', 1.5);
    drawText(ctx, `${prosperity.tier} · 繁华度 ${prosperity.total}`, px + 24, py + 69, {
      size: 13, color: colors.rewardText, weight: 'bold', align: 'left',
    });
    drawText(ctx, prosperity.next ? `下一级 ${prosperity.next.min}` : '已达最高级', px + pw - 24, py + 69, {
      size: 10, color: colors.textLight, align: 'right',
    });

    // v0.82：标签栏整体移除——四栋场景建筑各自直接打开对应面板。
    // ui.businessTab 只作面板类型（channels / prosperity / achievements / codex），不再可点击切换。
    const tabNames = { channels: '出售渠道', prosperity: '农场繁华', achievements: '成就殿堂', codex: '田间图鉴' };
    const tab = tabNames[ui.businessTab] ? ui.businessTab : 'channels';
    ui.businessTab = tab;
    fillRoundRect(ctx, px + 12, py + 100, pw - 24, 38, 10, '#EFE4CC');
    drawText(ctx, `🏛️ ${tabNames[tab]} · 由场景建筑进入`, px + pw / 2, py + 119, {
      size: 12, color: colors.text, weight: 'bold',
    });

    if (tab === 'channels') this._drawBusinessChannels(ctx, state, ui, px, py + 150, pw);
    else if (tab === 'prosperity') this._drawBusinessProsperity(ctx, state, ui, px, py + 150, pw);
    else if (tab === 'achievements') this._drawBusinessAchievements(ctx, state, ui, px, py + 150, pw);
    else if (tab === 'codex') this._drawBusinessCodex(ctx, state, ui, px, py + 150, pw);
  }

  /** 出售渠道：8 条渠道的等级/建筑/限额状态与「出售」入口 */
  _drawBusinessChannels(ctx, state, ui, px, top, pw) {
    const colors = getGameConfig().colors;
    const views = state.getBusinessViews();
    views.forEach((v, i) => {
      const y = top + i * 48;
      fillRoundRect(ctx, px + 12, y, pw - 24, 44, 10, v.available ? '#FFF6E2' : '#EFE9DC');
      strokeRoundRect(ctx, px + 12, y, pw - 24, 44, 10, v.available ? '#E0B96A' : '#CFC6B4', 1.2);
      drawText(ctx, v.icon, px + 32, y + 22, { size: 19 });
      drawText(ctx, `${v.name} ×${v.mul.toFixed(2)}`, px + 56, y + 16, {
        size: 12, color: colors.text, weight: 'bold', align: 'left',
      });
      drawText(ctx, v.available ? `${v.remaining}/${v.limit} 次 · ${v.limitPeriod === 'week' ? '本周' : '今日'}`
        : (v.reason || '暂不可用'), px + 56, y + 34, {
        size: 10, color: v.available ? colors.successText : colors.textLight, align: 'left',
      });
      const bx = px + pw - 88, bw = 68;
      fillRoundRect(ctx, bx, y + 4, bw, 36, 9, v.available ? '#2E7A3B' : '#7A6A50');
      drawText(ctx, '出售', bx + bw / 2, y + 22, { size: 12, color: '#FFFFFF', weight: 'bold' });
      ui._businessRects[`sell:${v.id}`] = { x: bx, y, w: bw, h: 44, available: v.available };
    });
    drawText(ctx, '高价渠道收顶级品 · 商店单价永久固定，出售只按参考价结算',
      px + pw / 2, top + 8 * 48 + 18, { size: 9, color: colors.textLight });
  }

  /** 繁华度：公式五要素实时展开 */
  _drawBusinessProsperity(ctx, state, ui, px, top, pw) {
    const colors = getGameConfig().colors;
    const v = state.getProsperityView();
    drawText(ctx, `繁华度 ${v.total} · ${v.tier}`, px + pw / 2, top + 14, {
      size: 15, color: colors.rewardText, weight: 'bold',
    });
    v.parts.forEach((p, i) => {
      const y = top + 36 + i * 60;
      fillRoundRect(ctx, px + 12, y, pw - 24, 52, 10, '#FFF6E2');
      strokeRoundRect(ctx, px + 12, y, pw - 24, 52, 10, '#E0B96A', 1.2);
      drawText(ctx, p.name, px + 28, y + 26, { size: 13, color: colors.text, weight: 'bold', align: 'left' });
      drawText(ctx, `${p.count} × ${p.each} = ${p.score}`, px + pw - 28, y + 26, {
        size: 12, color: colors.rewardText, align: 'right',
      });
    });
    drawText(ctx, '建筑+装饰+运转设施+渠道，满 70 进入传奇田园',
      px + pw / 2, top + 36 + 5 * 60 + 18, { size: 9, color: colors.textLight });
  }

  /** 成就：分类筛选 + 每页 6 条 + 领取按钮 */
  _drawBusinessAchievements(ctx, state, ui, px, top, pw) {
    const colors = getGameConfig().colors;
    const cats = [
      { id: null, name: '全部' }, { id: 'craft', name: '加工' }, { id: 'collect', name: '品级' },
      { id: 'business', name: '经营' }, { id: 'prosperity', name: '繁华' }, { id: 'social', name: '社交' },
    ];
    cats.forEach((c, i) => {
      const x = px + 12 + i * 60, y = top, w = 56, h = 38;
      const active = (ui.businessAchCategory || null) === c.id;
      fillRoundRect(ctx, x, y, w, h, 9, active ? '#2E7A3B' : '#EFE4CC');
      drawText(ctx, c.name, x + w / 2, y + h / 2, {
        size: 11, color: active ? '#FFFFFF' : colors.textLight, weight: 'bold',
      });
      ui._businessRects[`cat:${c.id || 'all'}`] = { x, y, w, h };
    });
    const all = state.getAchievementViews(ui.businessAchCategory || null);
    const perPage = 6;
    const maxPage = Math.max(0, Math.ceil(all.length / perPage) - 1);
    const page = Math.min(maxPage, Math.max(0, Number(ui.businessAchPage) || 0));
    ui.businessAchPage = page;
    const shown = all.slice(page * perPage, (page + 1) * perPage);
    shown.forEach((a, i) => {
      const y = top + 46 + i * 48;
      fillRoundRect(ctx, px + 12, y, pw - 24, 44, 10, a.claimable ? '#FFF0C8' : '#FFF6E2');
      strokeRoundRect(ctx, px + 12, y, pw - 24, 44, 10, a.claimable ? '#C98A28' : '#E0B96A', 1.2);
      drawText(ctx, a.name, px + 24, y + 15, { size: 11, color: colors.text, weight: 'bold', align: 'left' });
      drawText(ctx, `${a.progress}/${a.target} · +${a.reward.gold}金`, px + 24, y + 33, {
        size: 10, color: colors.textLight, align: 'left',
      });
      if (!a.claimed) {
        const bx = px + pw - 88, bw = 68;
        fillRoundRect(ctx, bx, y + 4, bw, 36, 9, a.claimable ? '#2E7A3B' : '#7A6A50');
        drawText(ctx, a.claimable ? '领取' : '未达成', bx + bw / 2, y + 22, {
          size: 11, color: '#FFFFFF', weight: 'bold',
        });
        if (a.claimable) ui._businessRects[`claim:${a.id}`] = { x: bx, y, w: bw, h: 44 };
      }
    });
    const by = top + 344;
    fillRoundRect(ctx, px + 24, by, 76, 40, 9, page > 0 ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '上一页', px + 62, by + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
    drawText(ctx, `${page + 1}/${maxPage + 1} · ${all.length}项`, px + pw / 2, by + 20, {
      size: 10, color: colors.textLight,
    });
    fillRoundRect(ctx, px + pw - 100, by, 76, 40, 9, page < maxPage ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '下一页', px + pw - 62, by + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
    if (page > 0) ui._businessRects['page:prev'] = { x: px + 24, y: by, w: 76, h: 40 };
    if (page < maxPage) ui._businessRects['page:next'] = { x: px + pw - 100, y: by, w: 76, h: 40 };
  }

  /** 图鉴：4 组进度与整组奖励，点组查看道具发现态 */
  _drawBusinessCodex(ctx, state, ui, px, top, pw) {
    const colors = getGameConfig().colors;
    const groups = state.getCodexViews();
    groups.forEach((g, i) => {
      const y = top + i * 58;
      fillRoundRect(ctx, px + 12, y, pw - 24, 52, 10, g.complete ? '#FFF0C8' : '#FFF6E2');
      strokeRoundRect(ctx, px + 12, y, pw - 24, 52, 10, g.complete ? '#C98A28' : '#E0B96A', 1.2);
      drawText(ctx, g.icon, px + 30, y + 26, { size: 20 });
      drawText(ctx, g.name, px + 52, y + 19, { size: 12, color: colors.text, weight: 'bold', align: 'left' });
      drawText(ctx, `${g.found}/${g.items.length} · 奖励 ${g.rewardGold}金`, px + 52, y + 37, {
        size: 10, color: colors.textLight, align: 'left',
      });
      ui._businessRects[`codex:${g.id}`] = { x: px + 12, y, w: pw - 24, h: 52 };
      if (g.complete && !g.claimed) {
        const bx = px + pw - 84, bw = 64;
        fillRoundRect(ctx, bx, y + 8, bw, 36, 9, '#2E7A3B');
        drawText(ctx, '领奖', bx + bw / 2, y + 26, { size: 11, color: '#FFFFFF', weight: 'bold' });
        ui._businessRects[`codexClaim:${g.id}`] = { x: bx, y: y + 4, w: bw, h: 44 };
      }
    });
    const selected = groups.find(g => g.id === ui.businessCodexGroup) || groups[0];
    ui.businessCodexGroup = selected.id;
    // 每页 8 件（4×2 网格）：第三行会与底部分页按钮重叠，故严格限制两行
    const perPage = 8;
    const maxPage = Math.max(0, Math.ceil(selected.items.length / perPage) - 1);
    const page = Math.min(maxPage, Math.max(0, Number(ui.businessCodexPage) || 0));
    ui.businessCodexPage = page;
    drawText(ctx, `${selected.name} · ${page + 1}/${maxPage + 1}`, px + pw / 2, top + 244, {
      size: 11, color: colors.rewardText, weight: 'bold',
    });
    selected.items.slice(page * perPage, (page + 1) * perPage).forEach((item, i) => {
      const x = px + 14 + (i % 4) * 90, y = top + 258 + Math.floor(i / 4) * 42;
      fillRoundRect(ctx, x, y, 86, 38, 8, item.discovered ? '#FFF6E2' : '#E9E3D6');
      drawText(ctx, item.discovered ? `${item.icon} ${item.name}` : '❔ ???', x + 43, y + 19, {
        size: 10, color: item.discovered ? colors.text : colors.textLight,
      });
    });
    const pagerY = top + 352;
    if (page > 0) ui._businessRects['codexPage:prev'] = { x: px + 24, y: pagerY, w: 76, h: 40 };
    if (page < maxPage) ui._businessRects['codexPage:next'] = { x: px + pw - 100, y: pagerY, w: 76, h: 40 };
    fillRoundRect(ctx, px + 24, pagerY, 76, 40, 9, page > 0 ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '上一页', px + 62, pagerY + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
    fillRoundRect(ctx, px + pw - 100, pagerY, 76, 40, 9, page < maxPage ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '下一页', px + pw - 62, pagerY + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
  }

  /** 渠道出售二级面板：列出玩家库存并给出快捷出售按钮 */
  _drawBusinessSellPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    const channel = state.getSaleChannel?.(ui.businessSellChannel) || null;
    const pw = DESIGN_W - 32, ph = 520, px = 16, py = Math.max(40, (this.viewH - ph) / 2);
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    ui._modalClose = { x: px + pw - 54, y: py + 10, w: 44, h: 44 };
    ui._businessSellRects = {};
    if (ui.featureLocked) {
      this._drawFeatureLockedPanel(ctx, state, ui, px, py, pw, ph, `💰 ${channel?.name || '出售'} · 选道具`);
      return;
    }
    this._drawModalBg(ctx);
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, `💰 ${channel?.name || '出售'} · 选道具`, px + 18, py + 30, {
      size: 16, color: colors.text, weight: 'bold', align: 'left',
    });
    drawText(ctx, '✕', px + pw - 32, py + 30, { size: 16, color: colors.textLight });
    const items = [
      ...state.player.getItems('granary'),
      ...state.player.getItems('warehouse'),
    ].filter(([id]) => {
      if (channel?.minTier === 'top') return state._topGoods().has(id);
      return !!getGood(id);
    });
    if (!items.length) {
      drawText(ctx, '暂无可出售的道具', px + pw / 2, py + ph / 2, { size: 13, color: colors.textLight });
      return;
    }
    const perPage = 7;
    const maxPage = Math.max(0, Math.ceil(items.length / perPage) - 1);
    const page = Math.min(maxPage, Math.max(0, Number(ui.businessSellPage) || 0));
    ui.businessSellPage = page;
    items.slice(page * perPage, (page + 1) * perPage).forEach(([id, qty], i) => {
      const good = getGood(id);
      const y = py + 56 + i * 54;
      fillRoundRect(ctx, px + 12, y, pw - 24, 50, 10, '#FFF6E2');
      strokeRoundRect(ctx, px + 12, y, pw - 24, 50, 10, '#E0B96A', 1.2);
      drawText(ctx, good?.icon || '📦', px + 32, y + 25, { size: 19 });
      drawText(ctx, `${good?.name || id} ×${qty}`, px + 58, y + 19, {
        size: 12, color: colors.text, weight: 'bold', align: 'left',
      });
      const price = Math.max(1, Math.round((good?.sellPrice || 1) * (channel?.mul || 1)));
      drawText(ctx, `${price}金/件`, px + 58, y + 37, { size: 10, color: colors.rewardText, align: 'left' });
      const bx = px + pw - 92, bw = 72;
      fillRoundRect(ctx, bx, y + 7, bw, 36, 9, '#2E7A3B');
      drawText(ctx, '出售1件', bx + bw / 2, y + 25, { size: 11, color: '#FFFFFF', weight: 'bold' });
      ui._businessSellRects[id] = { x: bx, y: y + 3, w: bw, h: 44 };
    });
    const by = py + ph - 58;
    fillRoundRect(ctx, px + 24, by, 76, 40, 9, page > 0 ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '上一页', px + 62, by + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
    drawText(ctx, `${page + 1}/${maxPage + 1}`, px + pw / 2, by + 20, { size: 11, color: colors.textLight });
    fillRoundRect(ctx, px + pw - 100, by, 76, 40, 9, page < maxPage ? '#8AA46B' : '#D2CCC0');
    drawText(ctx, '下一页', px + pw - 62, by + 20, { size: 11, color: '#FFFFFF', weight: 'bold' });
    if (page > 0) ui._businessSellRects['page:prev'] = { x: px + 24, y: by, w: 76, h: 40 };
    if (page < maxPage) ui._businessSellRects['page:next'] = { x: px + pw - 100, y: by, w: 76, h: 40 };
  }

  _drawShopPanel(ctx, state, ui) {
    const colors = getGameConfig().colors;
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 16, ph = 278, px = 8, py = this.viewH - ph;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);

    // 抽屉拉手（视觉锚点：告诉玩家这是从底部展开的面板）
    fillRoundRect(ctx, DESIGN_W / 2 - 22, py + 8, 44, 4, 2, 'rgba(90,70,40,0.35)');
    drawText(ctx, '🛒 农场商店', px + 18, py + 30, {
      size: 16, color: colors.text, align: 'left', weight: 'bold',
    });
    // v0.14：角色等级属性在商店标题行露出，不回加顶部玩家信息（沿用 v0.4 精简口径）
    const lvInfo = state.getLevelInfo();
    fillRoundRect(ctx, px + pw - 178, py + 18, 54, 24, 12, '#DDF0D2');
    drawText(ctx, `Lv.${lvInfo.level}`, px + pw - 151, py + 30, {
      size: 11, color: colors.successText, weight: 'bold',
    });
    drawText(ctx, `🪙 ${state.player.gold}`, px + pw - 110, py + 30, {
      size: 12, color: colors.rewardText, align: 'left', weight: 'bold',
    });
    fillCircle(ctx, px + pw - 26, py + 26, 14, 'rgba(120,78,32,0.22)');
    drawText(ctx, '✕', px + pw - 26, py + 27, { size: 14, color: colors.textLight, weight: 'bold' });
    ui._modalClose = { x: px + pw - 42, y: py + 10, w: 32, h: 32 };

    // 四个分页：顺序 = BUILDING_CATEGORIES 声明顺序；热区比视觉高 8px 便于点按
    const cats = Object.values(getBuildingCategories());
    const tabY = py + 48, tabH = 32, tabGap = 6;
    const tabW = (pw - 24 - (cats.length - 1) * tabGap) / cats.length;
    ui._shopCategoryRects = {};
    cats.forEach((cat, i) => {
      const tx = px + 12 + i * (tabW + tabGap);
      const active = (ui.shopCategory || 'breeding') === cat.id;
      fillRoundRect(ctx, tx, tabY, tabW, tabH, 9, active ? cat.color : '#E8E2D5');
      drawText(ctx, `${cat.icon} ${cat.name}`, tx + tabW / 2, tabY + tabH / 2, {
        size: 10, color: active ? '#FFFFFF' : colors.textLight, weight: active ? 'bold' : 'normal',
      });
      ui._shopCategoryRects[cat.id] = { x: tx, y: tabY - 4, w: tabW, h: tabH + 8 };
    });

    // 当前分页商品：v0.21 养殖建筑页有 4 件（种植块/鸡舍/牛棚/羊圈），自动切四列避免漏项
    const items = state.getShopViews(ui.shopCategory || 'breeding');
    ui._shopItemRects = {};
    const cols = items.length > 3 ? 4 : 3;
    const cardY = py + 94, cardH = 126, cardGap = cols === 4 ? 6 : 8;
    const cardW = (pw - 24 - cardGap * (cols - 1)) / cols;
    items.slice(0, cols).forEach((item, i) => {
      const cx = px + 12 + i * (cardW + cardGap);
      const cat = getBuildingCategory(item.category);
      fillRoundRect(ctx, cx, cardY, cardW, cardH, 12, item.available ? '#FFF4DC' : '#E8E2D5');
      strokeRoundRect(ctx, cx, cardY, cardW, cardH, 12, item.available ? colors.panelBorder : '#CFC7B6', 2);
      drawText(ctx, item.icon || cat?.icon || '📦', cx + cardW / 2, cardY + 26, { size: cols === 4 ? 21 : 24 });
      drawText(ctx, item.name, cx + cardW / 2, cardY + 52, {
        size: cols === 4 ? 12 : 13, color: item.available ? colors.text : colors.textLight, weight: 'bold',
      });
      // desc 形如「新增 1 块可耕地 · 养殖建筑」：抽屉里只显示主卖点，分类由页签承担
      const desc = String(item.desc || '').split(' · ')[0];
      drawText(ctx, desc, cx + cardW / 2, cardY + 72, { size: cols === 4 ? 8 : 9, color: colors.textLight });
      fillRoundRect(ctx, cx + 5, cardY + 88, cardW - 10, 24, 12, item.available ? '#E6F6D5' : '#DCD5C8');
      drawText(ctx, item.available ? `🪙 ${item.cost}` : item.reason, cx + cardW / 2, cardY + 100, {
        size: cols === 4 ? 8 : 10, color: item.available ? colors.successText : colors.textLight, weight: 'bold',
      });
      drawText(ctx, item.available ? '按住拖出' : '暂不可购', cx + cardW / 2, cardY + 117, {
        size: 9, color: item.available ? colors.textLight : '#9A8E7B',
      });
      // 只有可购买条目才注册热区（灰显项点击也不会进入放置模式）
      if (item.available) ui._shopItemRects[item.id] = { x: cx, y: cardY, w: cardW, h: cardH };
    });
    if (items.length === 0) {
      drawText(ctx, '该分类暂无商品', DESIGN_W / 2, cardY + 60, { size: 13, color: colors.textLight });
    }
    const isAnimalTab = (ui.shopCategory || 'breeding') === 'animals';
    const isProductionTab = (ui.shopCategory || 'breeding') === 'production';
    const hidden = items.length - cols;
    const footer = hidden > 0 ? `还有 ${hidden} 件商品即将上架`
      : isAnimalTab ? '动物需拖到对应养殖建筑上 · 松手入住'
        : isProductionTab ? '建筑按住拖入场景 · 清障扩建点一下即执行' : '按住卡片拖入场景 · 松手放置';
    drawText(ctx, footer, DESIGN_W / 2, py + ph - 16, { size: 10, color: colors.textLight });
  }

  /** 离线欢迎回来面板 */
  _drawWelcomePanel(ctx, state, ui) {
    this._drawModalBg(ctx);
    const pw = DESIGN_W - 56, ph = 250, px = 28, py = (this.viewH - ph) / 2;
    ui._modalRect = { x: px, y: py, w: pw, h: ph };
    fillWoodPanel(ctx, px, py, pw, ph, 20);
    drawText(ctx, '🌤 欢迎回来！', DESIGN_W / 2, py + 40, { size: 20, color: '#4A3B2A', weight: 'bold' });
    const r = state.offlineReport;
    if (r) {
      drawText(ctx, '离线期间农场也在成长：', DESIGN_W / 2, py + 80, { size: 13, color: getGameConfig().colors.textLight });
      if (r.readyCrops > 0) drawText(ctx, `🌾 ${r.readyCrops} 块作物成熟了`, DESIGN_W / 2, py + 102, { size: 15, color: '#5BA838' });
      if (r.readyWorkshop) drawText(ctx, '🔨 工坊成品已做好', DESIGN_W / 2, py + 124, { size: 15, color: '#5BA838' });
      if (r.readyFeedMill) drawText(ctx, '🌾 饲料厂成品已做好', DESIGN_W / 2, py + 146, { size: 15, color: '#5BA838' });
      if (r.readyAnimals > 0) drawText(ctx, `🐄 ${r.readyAnimals} 个动物舍有产物`, DESIGN_W / 2, py + 168, { size: 15, color: '#5BA838' });
      if (r.capped) drawText(ctx, '（离线收益已按8小时上限结算）', DESIGN_W / 2, py + 190, { size: 11, color: getGameConfig().colors.textLight });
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
  _drawToast(ctx, toast, ui, yOverride = null) {
    const alpha = Math.min(1, toast.remaining / 0.4);
    ctx.save();
    ctx.globalAlpha = alpha;
    const cfg = getGameConfig().layout.toast;
    const { w, h } = cfg;
    const y = yOverride ?? cfg.y;
    const x = (DESIGN_W - w) / 2;
    // 注册 Toast 命中矩形：输入层据此吞掉落在提示条上的点击，避免穿透到底层场景入口
    // （提示条固定在顶部 HUD 下方，不遮挡商店拖出的落点）
    ui._toastRect = { x, y, w, h };
    fillRoundRect(ctx, x, y, w, h, 22, 'rgba(40,30,20,0.88)');
    drawText(ctx, toast.text, DESIGN_W / 2, y + h / 2, { size: 14, color: '#FFF', weight: 'bold' });
    ctx.restore();
  }
}

export default RenderSystem;
