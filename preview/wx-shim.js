/**
 * WeChat API 适配层 - 让微信小游戏代码在浏览器中运行
 * 欢乐农场 Demo 预览用
 */

const wx = {
  _canvas: null,

  /** wx.onTouch* 全局回调注册表（真机路径） */
  _touchHandlers: {},
  _touchBridged: false,

  /**
   * 把浏览器 canvas 的 DOM 触摸事件桥接到 wx.onTouch* 回调，
   * 让预览页走与真机一致的全局触摸 API 路径，而不是 canvas DOM 事件路径。
   * 预览页直接用 getElementById 拿 canvas（不经 wx.createCanvas），
   * 所以在首次注册 wx.onTouch* 时按 id 绑定即可。
   */
  _bridgeTouch() {
    if (this._touchBridged || typeof document === 'undefined') return;
    const canvas = document.getElementById('gameCanvas');
    if (!canvas) return;
    this._touchBridged = true;
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      canvas.addEventListener(type, (e) => {
        const payload = {
          touches: Array.from(e.touches || []),
          changedTouches: Array.from(e.changedTouches || []),
          timeStamp: e.timeStamp,
          preventDefault: () => { if (e.cancelable !== false) e.preventDefault(); },
        };
        for (const cb of (this._touchHandlers[type] || [])) {
          try { cb(payload); } catch (err) { console.error('[wx touch]', err); }
        }
      }, { passive: false });
    }
  },

  _onTouch(type, cb) {
    this._bridgeTouch();
    (this._touchHandlers[type] ||= []).push(cb);
  },

  onTouchStart(cb) { this._onTouch('touchstart', cb); },
  onTouchMove(cb) { this._onTouch('touchmove', cb); },
  onTouchEnd(cb) { this._onTouch('touchend', cb); },
  onTouchCancel(cb) { this._onTouch('touchcancel', cb); },

  createCanvas() {
    if (!this._canvas) {
      this._canvas = document.getElementById('gameCanvas');
      this._bridgeTouch();
    }
    return this._canvas;
  },

  createImage() {
    return new Image();
  },

  /** 安全区 inset 可由 URL 参数模拟刘海屏，例如 ?safeTop=44&safeBottom=34 */
  _safeInsets() {
    let q;
    try { q = new URLSearchParams(location.search); } catch (e) { return { top: 0, right: 0, bottom: 0, left: 0 }; }
    const read = (k) => {
      const v = Number(q.get(k));
      return Number.isFinite(v) && v >= 0 ? v : 0;
    };
    return { top: read('safeTop'), right: read('safeRight'), bottom: read('safeBottom'), left: read('safeLeft') };
  },

  _safeAreaRect(w, h) {
    const i = this._safeInsets();
    return {
      top: i.top,
      left: i.left,
      right: w - i.right,
      bottom: h - i.bottom,
      width: Math.max(1, w - i.left - i.right),
      height: Math.max(1, h - i.top - i.bottom),
    };
  },

  getSystemInfoSync() {
    return {
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      pixelRatio: window.devicePixelRatio || 1,
      platform: 'browser',
      safeArea: this._safeAreaRect(window.innerWidth, window.innerHeight),
    };
  },

  getWindowInfo() {
    return {
      screenWidth: window.innerWidth,
      screenHeight: window.innerHeight,
      pixelRatio: window.devicePixelRatio || 1,
      safeArea: this._safeAreaRect(window.innerWidth, window.innerHeight),
    };
  },

  setStorageSync(key, data) {
    localStorage.setItem(key, data);
  },

  getStorageSync(key) {
    return localStorage.getItem(key) || '';
  },

  removeStorageSync(key) {
    localStorage.removeItem(key);
  },

  // v0.51：振动反馈已移除，不再模拟 vibrateShort / vibrateLong

  showToast({ title }) {
    console.log('[Toast]', title);
  },

  onShareAppMessage(callback) {
    this._shareCallback = callback;
  },

  onKeyDown() {},
};

window.wx = wx;
window.__hfBrowser = true;
wx.__hfBrowser = true;
