/**
 * 游戏主类
 *
 * 职责：游戏循环（requestAnimationFrame）、状态/渲染/输入系统调度、
 * Toast 计时、自动存档、UI 状态管理。
 *
 * 架构与《占地之王》一致：原生 ES6 模块 + Canvas 2D，无第三方引擎依赖。
 */

import GameState from './GameState.js';
import RenderSystem from '../system/RenderSystem.js';
import InputSystem from '../system/InputSystem.js';
import { updateFx } from '../utils/fx.js';
import { readDisplayInfo, applyCanvasSize } from '../utils/viewport.js';
import { getGameConfig } from '../data/ConfigLoader.js';
import AuthService from '../services/AuthService.js';

class Game {
  /**
   * @param {HTMLCanvasElement|Object} canvas 画布
   * @param {CanvasRenderingContext2D} ctx 2D上下文
   * @param {number} screenWidth 屏幕宽
   * @param {number} screenHeight 屏幕高
   * @param {Object|null} safeArea 安全区矩形（刘海屏 / 状态栏 / 底部指示条避让）
   */
  constructor(canvas, ctx, screenWidth, screenHeight, safeArea = null) {
    this.canvas = canvas;
    this.ctx = ctx;
    this.screenWidth = screenWidth;
    this.screenHeight = screenHeight;
    this.safeArea = safeArea;

    this.state = new GameState();
    this.renderer = new RenderSystem(ctx, screenWidth, screenHeight, safeArea);

    /** UI 可变状态：当前面板、选中地块、Toast、交互热区（渲染时写入） */
    this.ui = {
      panel: null,
      selectedTile: null,
      selectedHabitat: null,   // v0.45：当前点击的养殖舍栏位（底部操作栏主体）
      toast: null,
      _bottomRects: {},
      _plantRects: {},
      _orderRects: {},
      _orderAbandonRects: {}, // v0.10：订单卡片「放弃」按钮热区
      _recipeRects: {},
      _modalClose: null,
      _modalRect: null,
      _welcomeBtn: null,
      _orderPreviewRect: null,
      _toastRect: null,
      _habitatRects: {},
      _buildRects: {},
      // v0.7 商店与放置
      shopCategory: 'breeding',
      placement: null,       // { shopId, wx, wy, valid } 拖出商店后的待放置状态
      _reposition: null,     // { uid, shopId, wx, wy, valid } 长按建筑重摆预览
      _longPress: null,      // v0.31：{ key, wx, wy, startAt, duration } 按下未拿起时的进度反馈
      _placedBuildingRects: {},
      _placementCancelRect: null,
      _shopItemRects: {},
      _shopCategoryRects: {},
      _systemButtonRects: {},   // v0.8：左下角系统按钮热区（屏幕坐标）
      fx: [],        // 视觉特效粒子（飘字等），由主循环推进、渲染层绘制
      time: 0,       // 动画时钟（秒），驱动摇曳/气泡/云朵等周期性动效
      _pressed: null, // 当前按压点（设计坐标），用于按钮按下反馈
      _zoomBadge: null,        // v0.49：双指缩放倍率提示 { text, until }
      _zoomBadgeVisible: false,
    };

    this.input = new InputSystem(this.state, this.renderer, this.ui);

    /** v0.86：微信登录身份（异步填充；未登录/登录失败时保持 null，游戏照常可玩） */
    this.identity = null;

    this._lastFrame = 0;
    this._autoSaveTimer = null;
    this._running = false;
  }

  /**
   * v0.86：异步微信登录，不阻塞主循环。
   * 云端拿到 openid 后按当前玩家等级同步一次展示字段；全程异常吞掉，
   * 浏览器预览与云函数未部署时自动降级为 local 身份。
   */
  _initAuth() {
    try {
      AuthService.login().then((identity) => {
        this.identity = identity;
        if (identity?.source === 'cloud') {
          AuthService.syncProfile({
            nickName: identity.profile?.nickName,
            avatar: identity.profile?.avatar,
            level: this.state.player.level,
            title: identity.profile?.title,
          });
        }
      }).catch(() => { this.identity = null; });
    } catch (err) {
      this.identity = null;
    }
  }

  /**
   * 启动游戏
   * @returns {Promise<void>}
   */
  async start() {
    // 初始化状态（读存档/新游戏 + 离线收益结算）
    this.state.init();
    this.state.onChange(() => { /* 状态变更由循环持续渲染，无需额外处理 */ });

    // v0.33：开局视野与新默认布局配套（相机/缩放从同一次截图标定）
    const view = getGameConfig().world.initialView;
    if (view) {
      this.renderer.zoom = view.zoom ?? 1;
      this.renderer.setCamera(view.camera?.x ?? 0, view.camera?.y ?? 0);
    }

    // 绑定输入
    this.input.bind(this.canvas);

    // 监听窗口尺寸变化（浏览器预览）
    // 三件事必须同时做：画布物理尺寸 → ctx 变换 → 渲染视口。
    // 旧实现只更新了渲染视口，画布仍是旧尺寸，窗口高度一变画面就被纵向压缩。
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        const display = readDisplayInfo();
        applyCanvasSize(this.canvas, this.ctx, display);
        this.resize(display.screenWidth, display.screenHeight, display.safeArea);
      });
    }

    // 若有离线收益，弹出欢迎面板
    if (this.state.offlineReport) {
      this.ui.panel = 'welcome';
    }

    // 启动渲染循环
    this._running = true;
    this._lastFrame = performance.now();
    this._loop(this._lastFrame);

    // v0.86：异步微信登录（不 await，不阻塞首帧；失败自动降级本地身份）
    this._initAuth();

    // 自动存档（每 15 秒）
    this._autoSaveTimer = setInterval(() => {
      this.state.save();
    }, 15000);

    // 退出前存档
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.state.save());
    }

    // 调试钩子：暴露给自动化测试
    if (typeof window !== 'undefined') {
      window.__hfGame = this;
    }
  }

  /**
   * 游戏主循环
   * @param {number} timestamp 帧时间戳（毫秒）
   */
  _loop(timestamp) {
    if (!this._running) return;
    const dt = (timestamp - this._lastFrame) / 1000;
    this._lastFrame = timestamp;

    // 动画时钟 + 特效推进
    this.ui.time += dt;
    updateFx(this.ui, dt);

    // 更新 Toast 计时
    if (this.ui.toast) {
      this.ui.toast.remaining -= dt;
      if (this.ui.toast.remaining <= 0) this.ui.toast = null;
    }

    // 订单空池倒计时（v0.10）：到期由状态层整批刷新，UI 给一次送达提示
    if (this.state.tick()) {
      this.ui.toast = { text: '新订单已送达', remaining: 2.0 };
    }

    // v0.14：升级事件优先于普通提示，告诉玩家「升到几级 + 解了什么」
    const levelUp = this.state.consumeLevelUp();
    if (levelUp) {
      this.ui.toast = { text: this.state.formatLevelUpText(levelUp), remaining: 2.8 };
    } else if (typeof this.state.consumeDemoReward === 'function') {
      // v0.52：Demo 步骤奖励提示，升级时不覆盖升级文案
      const reward = this.state.consumeDemoReward();
      if (reward) this.ui.toast = { text: this.state.formatDemoRewardText(reward), remaining: 2.4 };
    }

    // v0.64：Demo STEP12 摩若来信——当前无面板、也不在好友场景时自动弹出一次
    const ui = this.ui;
    if (!ui.panel && !this.state.social?.visiting && typeof this.state.hasPendingMoruoMessage === 'function'
        && this.state.hasPendingMoruoMessage()) {
      ui.panel = 'moruoMessage';
    }

    // 渲染
    this.renderer.render(this.state, this.ui);

    requestAnimationFrame((t) => this._loop(t));
  }

  /**
   * 屏幕尺寸 / 安全区变化同步（微信 wx.onWindowResize 与浏览器 resize 共用）
   * @param {number} screenW 逻辑屏幕宽
   * @param {number} screenH 逻辑屏幕高
   * @param {Object|null} safeArea 安全区矩形
   */
  resize(screenW, screenH, safeArea = this.safeArea) {
    this.screenWidth = screenW;
    this.screenHeight = screenH;
    this.safeArea = safeArea;
    this.renderer.resize(screenW, screenH, safeArea);
  }

  /** 停止游戏循环（测试用） */
  stop() {
    this._running = false;
    if (this._autoSaveTimer) clearInterval(this._autoSaveTimer);
  }
}

export default Game;
