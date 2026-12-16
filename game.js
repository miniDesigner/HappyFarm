/**
 * 真心农场 - 微信小游戏入口（内部代号 HappyFarm）
 *
 * 职责（保持精简，游戏逻辑全部在 src/game/Game.js）：
 *  1. 创建 Canvas + 高分屏适配
 *  2. 启动 Game
 *  3. 注册被动分享
 *  4. Android 物理返回键处理
 */

import Game from './src/game/Game.js';
import { readDisplayInfo, applyCanvasSize } from './src/utils/viewport.js';

// ============ 1. Canvas + 屏幕信息（统一走 viewport 适配） ============
// 画布物理尺寸严格按「逻辑屏幕 × pixelRatio」设置，绝不用 safeArea.height 改画布高度，
// 否则缓冲区宽高比与显示区不一致，画面会被纵向压缩（本次修复的核心问题）。
const canvas = wx.createCanvas();
const ctx = canvas.getContext('2d');
const display = applyCanvasSize(canvas, ctx, readDisplayInfo());

// ============ 2. 启动游戏（把安全区交给渲染层做内容避让） ============
const game = new Game(canvas, ctx, display.screenWidth, display.screenHeight, display.safeArea);
game.start();

// ============ 2.5 运行期尺寸变化同步（横竖屏切换 / 分屏 / 模拟器切机型） ============
// 必须同时更新画布、ctx 变换与渲染视口；只改后者会造成画面拉伸压缩。
if (typeof wx.onWindowResize === 'function') {
  wx.onWindowResize(() => {
    const next = readDisplayInfo();
    applyCanvasSize(canvas, ctx, next);
    game.resize(next.screenWidth, next.screenHeight, next.safeArea);
  });
}

// ============ 3. 被动分享 ============
if (typeof wx.onShareAppMessage === 'function') {
  wx.onShareAppMessage(() => ({
    title: '真心农场 - 来我的农场串门吧！',
  }));
}

// ============ 4. 物理返回键：关闭弹窗 ============
if (typeof wx.onKeyDown === 'function') {
  wx.onKeyDown((e) => {
    if (e.key === 'Backspace' || e.keyCode === 8) {
      if (game.ui.panel) game.ui.panel = null;
    }
  });
}
