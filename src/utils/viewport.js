/**
 * 屏幕 / 安全区 / 设计视口 统一适配工具
 *
 * 背景（本次修复的核心问题）：
 *   历史上 game.js 取到了 safeArea 却从未使用，且浏览器预览 resize 时只更新了
 *   渲染视口、没有同步 canvas 物理尺寸与 ctx 变换。结果是「渲染按新尺寸算，画布
 *   还是旧尺寸」，微信/浏览器把缓冲区铺满显示区时就会把画面纵向压缩/拉伸。
 *
 * 三条铁律：
 *   1. 物理画布尺寸 = 逻辑屏幕尺寸 × pixelRatio。绝不能用 safeArea.height 去设
 *      canvas 高度——那会让缓冲区宽高比与显示区不一致，直接导致画面被压扁。
 *   2. 设计视口 400×基准720 等比 contain 到 safeArea 矩形（而非整屏），内容避开刘海、
 *      状态栏、胶囊按钮与底部 Home Indicator，且 scaleX === scaleY 永不变形。
 *      v0.11：视口上下贴齐安全区边界，纵向多出的空间折算成动态设计高度 viewH，
 *      不再垂直居中留白（旧版上下各留几十像素空白）。
 *   3. 背景清屏覆盖整屏；安全区之外只做纯色填充，不缩放、不裁切任何界面元素。
 *
 * 本模块同时用于微信小游戏入口（game.js）与浏览器预览层（preview/index.html），
 * 保证两端行为一致，避免「预览正常、真机压缩」这类环境差异。
 */

/** 设计分辨率（渲染与命中判定共用） */
export const DESIGN_W = 400;
export const DESIGN_H = 720;

/**
 * 归一化安全区：缺失/非法时回退整屏，越界时收敛到屏幕范围。
 * @param {Object|null} safe 微信返回的 safeArea
 * @param {number} screenW 逻辑屏幕宽
 * @param {number} screenH 逻辑屏幕高
 * @returns {{left:number,top:number,right:number,bottom:number,width:number,height:number}}
 */
export function normalizeSafeArea(safe, screenW, screenH) {
  const full = { left: 0, top: 0, right: screenW, bottom: screenH, width: screenW, height: screenH };
  if (!safe || !(safe.width > 0) || !(safe.height > 0)) return full;

  const left = Math.max(0, Math.min(Number(safe.left) || 0, screenW));
  const top = Math.max(0, Math.min(Number(safe.top) || 0, screenH));
  const right = Math.max(left, Math.min(Number(safe.right) || left + safe.width, screenW));
  const bottom = Math.max(top, Math.min(Number(safe.bottom) || top + safe.height, screenH));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/**
 * 读取当前环境的显示信息（微信优先，浏览器兜底）。
 * @returns {{screenWidth:number,screenHeight:number,pixelRatio:number,safeArea:Object}}
 */
export function readDisplayInfo() {
  let raw = null;
  if (typeof wx !== 'undefined') {
    if (typeof wx.getWindowInfo === 'function') {
      try { raw = wx.getWindowInfo(); } catch (e) { /* 降级到 getSystemInfoSync */ }
    }
    if (!raw || !raw.screenWidth || !raw.screenHeight) {
      try { raw = wx.getSystemInfoSync(); } catch (e) { /* 降级到 window */ }
    }
  }
  if ((!raw || !raw.screenWidth || !raw.screenHeight) && typeof window !== 'undefined') {
    raw = {
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      pixelRatio: window.devicePixelRatio || 1,
      safeArea: null,
    };
  }
  raw = raw || {};
  const screenWidth = Number(raw.screenWidth) || 375;
  const screenHeight = Number(raw.screenHeight) || 667;
  return {
    screenWidth,
    screenHeight,
    pixelRatio: Number(raw.pixelRatio) || 1,
    safeArea: normalizeSafeArea(raw.safeArea, screenWidth, screenHeight),
  };
}

/**
 * 计算设计视口：等比（contain）映射到安全区，返回统一 scale 与偏移。
 * scale 只有一个值，天然保证 scaleX === scaleY，画面不会被压扁。
 *
 * v0.11：视口不再在安全区内垂直居中，而是**顶部贴安全区顶、底部贴安全区底**。
 * 做法是把「设计高度」从固定 720 扩展为 viewH = safe.height / scale：
 *   - 瘦高屏（宽度受限，绝大多数手机）：scale = safe.width / designW，
 *     viewH > designH，多出的纵向空间用于铺背景/延展 UI，画面顶天立地；
 *   - 矮宽屏（高度受限）：scale = safe.height / designH，viewH = designH，
 *     视口正好占满安全区高度，左右居中留白。
 * 两种情况下视口都完整落在安全区内，且上下零留白。
 *
 * @param {number} screenW 逻辑屏幕宽（用于背景铺满与兜底）
 * @param {number} screenH 逻辑屏幕高
 * @param {Object|null} safeArea 安全区
 * @param {number} designW 设计宽（默认 400）
 * @param {number} designH 基准设计高（默认 720，仅用于求 scale 下限）
 */
export function computeViewport(screenW, screenH, safeArea, designW = DESIGN_W, designH = DESIGN_H) {
  const safe = normalizeSafeArea(safeArea, screenW, screenH);
  const scale = Math.min(safe.width / designW, safe.height / designH);
  return {
    scale,
    offsetX: safe.left + (safe.width - designW * scale) / 2,
    offsetY: safe.top,                          // 顶部紧贴安全区上边界
    viewH: Math.max(designH, safe.height / scale), // 动态设计高度：底部紧贴安全区下边界
    safe,
    screenW,
    screenH,
  };
}

/**
 * 把画布尺寸与屏幕尺寸严格对齐（初始化 / resize 都必须调用）。
 * 设置 width/height 会重置 ctx 状态，因此 setTransform 必须放在最后。
 *
 * @param {HTMLCanvasElement|Object} canvas 画布
 * @param {CanvasRenderingContext2D} ctx 2D 上下文
 * @param {{screenWidth:number,screenHeight:number,pixelRatio:number}} display 显示信息
 * @returns {Object} 原样返回 display，便于链式调用
 */
export function applyCanvasSize(canvas, ctx, display) {
  const { screenWidth, screenHeight, pixelRatio } = display;
  const pw = Math.round(screenWidth * pixelRatio);
  const ph = Math.round(screenHeight * pixelRatio);
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;

  // 浏览器预览：CSS 显示尺寸也要同步，否则缓冲区与显示区比例不一致同样会压缩画面
  if (typeof window !== 'undefined' && canvas.style) {
    canvas.style.width = screenWidth + 'px';
    canvas.style.height = screenHeight + 'px';
  }

  // 用 setTransform 重置而非累加 scale，避免多次 resize 后倍率叠加导致画面越缩越大
  if (ctx && typeof ctx.setTransform === 'function') {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  } else if (ctx && typeof ctx.scale === 'function') {
    ctx.scale(pixelRatio, pixelRatio);
  }
  return display;
}
