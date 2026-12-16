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
import CloudSaveService from '../services/CloudSaveService.js';
import WxProfileService from '../services/WxProfileService.js';
import OpenDataBridge from '../services/OpenDataBridge.js';
import FriendService from '../services/FriendService.js';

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
      loading: null,           // v0.89：启动 Loading { text, progress }，非空时短路渲染与输入
      legalTab: null,          // 合规入口当前页：agreement / privacy / realname
      _legalReturnPanel: null, // 关闭合规入口后返回的原面板
    };

    this.input = new InputSystem(this.state, this.renderer, this.ui);
    // v0.90：适龄确认回调（规范 B-1），确认后才拉起隐私授权与账号升级
    this.input.onAgeConfirm = () => this.confirmAgeRating();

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
  async _initAuth() {
    try {
      const identity = await AuthService.login();
      this.identity = identity;

      // v0.88：已授权时取真实微信头像昵称；未授权保持云端默认资料，
      // 等玩家在信息面板点「使用微信头像昵称」再补授权（不阻塞首帧）。
      let wxProfile = WxProfileService.getProfile();
      if (identity?.source === 'cloud') {
        try { wxProfile = await WxProfileService.fetchIfAuthorized(); } catch (err) { /* 忽略 */ }
      }
      if (wxProfile?.avatarUrl) {
        this.identity = {
          ...identity,
          profile: {
            ...(identity?.profile || {}),
            nickName: wxProfile.nickName,
            avatar: wxProfile.avatarUrl,
          },
        };
      }

      if (identity?.source === 'cloud') {
        AuthService.syncProfile({
          nickName: this.identity.profile?.nickName,
          avatar: this.identity.profile?.avatar,
          level: this.state.player.level,
          title: this.identity.profile?.title,
        });
      }
      this._publishFarmSummary();
    } catch (err) {
      this.identity = null;
    }
  }

  /**
   * v0.89：Loading 结束后的账号升级链路（项目资产《微信接入-程序执行手册》§2.2 / §3.2）。
   *
   * 主路径：系统隐私弹窗 → 微信静默授权 → 拿到真实头像昵称 → 游客身份换成
   * hfLogin 云函数在服务端按 OPENID 建立的正式账号，旧游客 uid 留作 legacyUid。
   * 玩家拒绝、后台未配置、云函数不可用都静默降级，游戏照常可玩。
   */
  /** v0.90：适龄提示确认（规范 B-1 确认弹窗 → Stage C 隐私授权链路） */
  confirmAgeRating() {
    if (!this.ui.ageConfirm) return;
    this.ui.ageConfirm = false;
    this.ui.ageConfirmed = true;
    this._afterLoading().catch(() => {});
  }

  async _afterLoading() {
    let wxProfile = null;
    try {
      wxProfile = await WxProfileService.autoFetchProfile();
    } catch (err) { /* 隐私授权失败 → 保留游客资料 */ }

    if (wxProfile) {
      try {
        const upgraded = await AuthService.upgradeGuestToWechat();
        if (upgraded?.source === 'cloud') {
          this.identity = {
            ...upgraded,
            profile: {
              ...(upgraded.profile || {}),
              nickName: wxProfile.nickName,
              avatar: wxProfile.avatarUrl,
            },
          };
          // 新微信账号云端可能还没有档：把当前本地进度送上去，避免升级后进度归零
          const reason = this.cloudRestore?.reason;
          if (reason === 'empty' || reason === 'local-identity' || reason === 'cloud-off') {
            CloudSaveService.flush(this.state).catch(() => {});
          }
          this.ui.toast = { text: '已绑定微信账号', remaining: 2.0 };
        } else if (this.identity) {
          // 已经是微信账号或云端不可用：只更新展示资料，不动身份
          this.identity = {
            ...this.identity,
            profile: {
              ...(this.identity.profile || {}),
              nickName: wxProfile.nickName,
              avatar: wxProfile.avatarUrl,
            },
          };
        }
      } catch (err) { /* 升级失败保持原身份 */ }
    }

    if (this.identity?.source === 'cloud') {
      AuthService.syncProfile({
        nickName: this.identity.profile?.nickName,
        avatar: this.identity.profile?.avatar,
        level: this.state.player.level,
        title: this.identity.profile?.title,
      }).catch(() => {});
    }
    this._publishFarmSummary().catch(() => {});
  }

  /**
   * v0.88：把农场摘要写入微信托管数据，让本玩家出现在好友的开放数据域列表里。
   * 只写 5 个数字字段，单条远小于 1KB 限制；失败静默，不影响游戏。
   */
  _publishFarmSummary() {
    const s = this.state;
    const crops = (s.tiles || []).filter(t => t && (t.crop || t.cropId || t.plant)).length;
    const habitats = s.habitats || [];
    const animals = Array.isArray(habitats)
      ? habitats.length
      : Object.keys(habitats).length;
    return FriendService.publishFarmSummary({
      lv: s.player?.level,
      gold: s.player?.gold,
      crops,
      animals,
      workshops: s.workshop ? 1 : 0,
    });
  }

  /**
   * 启动游戏
   * @returns {Promise<void>}
   */
  async start() {
    // v0.89：首帧 Loading 必须在 state.init() 之前画，否则白屏/半初始化场景闪出。
    // drawLoading 不依赖 GameState，只用到屏幕尺寸与视口变换。
    this.ui.loading = { text: '正在进入农场…', progress: 0.06 };
    this.renderer.drawLoading(this.ui.loading);

    // v0.87：首帧前限时拉取云存档（最多 1.5s），云不可用立即走本地档。
    // 云端更新 → 用它初始化；本地更新 → 同步层会回传云端；两边都没有 → 新档稍后补传。
    let cloudRestore = { applied: false, reason: 'not-started' };
    try {
      cloudRestore = await CloudSaveService.restore();
    } catch (err) {
      console.warn('[Game] 云存档恢复失败，改用本地档', err);
    }
    this.cloudRestore = cloudRestore;

    this.ui.loading = { text: '正在同步农场数据…', progress: 0.54 };
    this.renderer.drawLoading(this.ui.loading);

    // 初始化状态（读存档/新游戏 + 离线收益结算）
    this.state.init(cloudRestore.applied ? cloudRestore.save : undefined);
    this.ui.loading = { text: '正在整理田地…', progress: 0.88 };
    if (cloudRestore.reason === 'empty') {
      // 全新玩家：首档立刻建一份云备份，不等 15s 自动存档
      CloudSaveService.flush(this.state).catch(() => {});
    }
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
    const handleResize = () => {
      const display = readDisplayInfo();
      applyCanvasSize(this.canvas, this.ctx, display);
      this.resize(display.screenWidth, display.screenHeight, display.safeArea);
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', handleResize);
    }
    // v0.89：真机尺寸/安全区变化走 wx 官方 API；浏览器没有 window.resize 兜底时会漏同步
    if (typeof wx !== 'undefined' && typeof wx.onWindowResize === 'function') {
      wx.onWindowResize(handleResize);
    }

    // 若有离线收益，弹出欢迎面板
    if (this.state.offlineReport) {
      this.ui.panel = 'welcome';
    }

    // 启动渲染循环
    this._running = true;
    this._lastFrame = performance.now();
    this._loop(this._lastFrame);

    // v0.89：Loading 收尾后自动获取微信头像昵称并升级账号。
    // 两段定时保证进度条至少有一帧走到 100%，再进入授权弹窗。
    setTimeout(() => {
      if (this.ui.loading) {
        this.ui.loading.progress = 1;
        this.ui.loading.text = '准备就绪';
      }
    }, 240);
    setTimeout(() => {
      this.ui.loading = null;
      // v0.90（规范 B-1 / Stage C）：Loading 后先显示适龄确认弹窗（复用官方 8+ 图标），
      // 玩家点「已知悉，进入游戏」后才拉起系统隐私弹窗并升级微信账号，避免一进游戏就弹授权。
      // 已有确认记录（同一启动会话内重进）直接跳过。
      if (this.ui.ageConfirmed) this._afterLoading().catch(() => {});
      else this.ui.ageConfirm = true;
    }, 460);

    // v0.88：初始化开放数据域（微信好友列表 / 好友农场由 sharedCanvas 呈现）
    OpenDataBridge.init();

    // v0.86：异步微信登录（不 await，不阻塞首帧；失败自动降级本地身份）
    this._initAuth();

    // 自动存档（每 15 秒本地；云端按 60s 节流异步跟随，不阻塞主循环）
    this._autoSaveTimer = setInterval(() => {
      this.state.save();
      CloudSaveService.backup(this.state).catch(() => {});
      this._publishFarmSummary().catch(() => {});
    }, 15000);

    // 退出 / 切后台前强制把最后一版进度送上车；失败静默，本地档仍在
    const flushSave = () => {
      this.state.save();
      CloudSaveService.flush(this.state).catch(() => {});
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', flushSave);
    }
    if (typeof wx !== 'undefined' && typeof wx.onHide === 'function') wx.onHide(flushSave);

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
