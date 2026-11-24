/**
 * 输入系统
 *
 * 职责：处理触摸/点击事件，将屏幕坐标交给 RenderSystem 转换为设计坐标，
 * 根据当前 UI 面板分发到对应的交互处理，调用 GameState 的玩法方法。
 */

import RenderSystem from './RenderSystem.js';
import { pointInRect } from '../utils/draw.js';
import { TILE_STATE } from '../entity/FarmTile.js';
import { SLOT_STATE } from '../entity/Workshop.js';
import { getGameConfig, getCrop, getRecipe } from '../data/ConfigLoader.js';
import { isoParams, hitTile } from '../utils/iso.js';
import { spawnFloatText } from '../utils/fx.js';

/**
 * 收获后弹窗抑制窗口（毫秒）。
 * 收获动作完成后的一小段时间内，吞掉「空地→播种弹窗」「速览卡→订单弹窗」
 * 这两个最容易被双击 / ghost click 连带触发的入口，避免收获后莫名弹出弹窗。
 * 450ms 覆盖常见双击间隔（100–300ms），又短到不影响玩家有意的后续操作。
 */
const HARVEST_POPUP_GUARD_MS = 450;

class InputSystem {
  /**
   * @param {GameState} state 游戏状态
   * @param {RenderSystem} renderer 渲染系统
   * @param {Object} ui UI 状态（可变对象）
   */
  constructor(state, renderer, ui) {
    this.state = state;
    this.renderer = renderer;
    this.ui = ui;
    this._harvestGuardUntil = 0; // 收获后弹窗抑制截止时间（Date.now() 毫秒）
    // 拖拽批量收获状态（Hay Day 划过即收）
    this._drag = {
      active: false,      // 是否处于拖拽收获中
      visited: new Set(), // 本次拖拽已收获的地块索引，防止同块重复收
      count: 0,           // 本次拖拽连收数量
      lastX: 0, lastY: 0, // 上一次采样点，用于插值补点（快速滑动不漏地块）
    };
  }

  /**
   * 关闭当前顶层面板（统一收口，集中处理各面板的附带清理）
   * - build 是 ranch 的子面板，关闭后回到 ranch
   * - plant 需清空选中地块
   * - welcome 需清除离线报告
   */
  _closeTopPanel() {
    const ui = this.ui;
    const panel = ui.panel;
    ui.panel = null;
    if (panel === 'build') {
      ui.panel = 'ranch';
      ui.selectedHabitat = null;
    } else if (panel === 'plant') {
      ui.selectedTile = null;
    } else if (panel === 'welcome') {
      this.state.offlineReport = null;
    }
  }

  /**
   * 尝试收获指定设计坐标处的成熟地块（点击与拖拽共用）
   * @param {number} x 设计坐标X
   * @param {number} y 设计坐标Y
   * @returns {{ok:boolean, idx?:number, msg?:string, amount?:number, crit?:boolean, cropName?:string}}
   */
  _harvestAt(x, y) {
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const p = isoParams(cfg.iso);
    const idx = hitTile(x, y, cols, rows, p);
    if (idx === null) return { ok: false };
    const tile = this.state.tiles[idx];
    if (!tile || tile.state !== TILE_STATE.READY) return { ok: false };

    const result = this.state.harvest(idx);
    if (!result.ok) return { ok: false };

    // 收获飘字：显示产物数量；暴击额外给醒目金色提示
    const center = this.ui._tileCenters?.[idx] || { x, y };
    const amount = result.msg.match(/×(\d+)/)?.[1] || '';
    const cropName = result.msg.replace(/^收获/, '').split('×')[0].replace(/ 暴击.*$/, '');
    spawnFloatText(this.ui, center.x, center.y - 24, `+${amount} ${cropName}`, {
      color: result.crit ? '#FFE066' : '#FFFFFF', size: result.crit ? 20 : 16,
    });
    if (result.crit) {
      spawnFloatText(this.ui, center.x, center.y - 48, '暴击双倍!', { color: '#FFD23F', size: 15, vy: -30 });
    }
    return { ok: true, idx, msg: result.msg, amount, crit: result.crit, cropName };
  }

  /**
   * 处理点击（设计坐标）
   * @param {number} dx 设计坐标X
   * @param {number} dy 设计坐标Y
   */
  handleTap(dx, dy) {
    const ui = this.ui;
    const state = this.state;

    // ===== 0) Toast 吞点击 =====
    // 提示条显示在订单速览卡上方（Toast y=570 落在订单卡 y=490..642 内）。
    // 点击提示条本身应被消费，不穿透到底下的订单速览卡误开订单弹窗。
    if (ui.toast && ui._toastRect
        && pointInRect(dx, dy, ui._toastRect.x, ui._toastRect.y, ui._toastRect.w, ui._toastRect.h)) {
      return;
    }

    // 收获后短暂抑制标志：仅压制「播种 / 订单」两个易误触弹窗入口
    const inHarvestGuard = Date.now() < this._harvestGuardUntil;

    // ===== 1) 弹窗面板：统一关闭判定 =====
    // 关闭规则（所有面板一致，含欢迎面板）：
    //   · 点击「✕ 关闭」按钮 → 关闭当前面板
    //   · 点击窗体矩形外的遮罩区域 → 关闭当前面板
    // build 是 ranch 的子面板，关闭时返回 ranch；welcome 关闭时清除离线报告。
    // 注意：关闭判定必须先于业务热区，否则同一次点击可能穿透到底层元素
    // （历史 bug：订单关闭坐标与订单速览卡重叠，ghost click 导致关了又开）。
    if (ui.panel) {
      const onCloseBtn = ui._modalClose
        && pointInRect(dx, dy, ui._modalClose.x, ui._modalClose.y, ui._modalClose.w, ui._modalClose.h);
      const mr = ui._modalRect;
      const outsideModal = mr && !pointInRect(dx, dy, mr.x, mr.y, mr.w, mr.h);
      if (onCloseBtn || outsideModal) {
        this._closeTopPanel();
        return;
      }
    }

    if (ui.panel === 'welcome') {
      if (ui._welcomeBtn && pointInRect(dx, dy, ui._welcomeBtn.x, ui._welcomeBtn.y, ui._welcomeBtn.w, ui._welcomeBtn.h)) {
        this._closeTopPanel();
      }
      return;
    }
    if (ui.panel === 'plant') {
      for (const [cropId, rect] of Object.entries(ui._plantRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.plant(ui.selectedTile, cropId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          if (result.ok) this._closeTopPanel();
          return;
        }
      }
      return; // 弹窗内点击不穿透
    }
    if (ui.panel === 'orders') {
      for (const [orderId, rect] of Object.entries(ui._orderRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.completeOrder(orderId);
          ui.toast = { text: result.msg, remaining: 2.0 };
          return;
        }
      }
      return;
    }
    if (ui.panel === 'inventory') {
      for (const [goodId, rect] of Object.entries(ui._sellRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.sell(goodId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          return;
        }
      }
      return;
    }
    if (ui.panel === 'recipe') {
      for (const [recipeId, rect] of Object.entries(ui._recipeRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.startProcess(recipeId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          if (result.ok) this._closeTopPanel();
          return;
        }
      }
      return;
    }
    if (ui.panel === 'ranch') {
      for (const [slotStr, rect] of Object.entries(ui._habitatRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const slot = Number(slotStr);
          if (rect.action === 'build') {
            ui.selectedHabitat = slot;
            ui.panel = 'build';
          } else {
            const result = rect.action === 'collect'
              ? state.collectHabitat(slot) : state.feedHabitat(slot);
            ui.toast = { text: result.msg, remaining: 1.6 };
          }
          return;
        }
      }
      return;
    }
    if (ui.panel === 'build') {
      for (const [animalId, rect] of Object.entries(ui._buildRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.buildHabitat(ui.selectedHabitat, animalId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          if (result.ok) ui.panel = 'ranch';
          return;
        }
      }
      return;
    }

    // 2) 底部功能栏
    for (const [btnId, rect] of Object.entries(ui._bottomRects || {})) {
      if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
        // 点击当前已激活面板则关闭，否则打开
        ui.panel = (ui.panel === btnId) ? null : btnId;
        return;
      }
    }

    // 3) 工坊区（成品可取出 / 空闲打开配方）—— 命中区与绘制共用 layout.workshop 配置
    const ws = state.workshop;
    const wsLayout = getGameConfig().layout.workshop;
    if (dy >= wsLayout.y && dy <= wsLayout.y + wsLayout.h) {
      if (ws.state === SLOT_STATE.DONE) {
        const result = state.collectProcess();
        ui.toast = { text: result.msg, remaining: 1.6 };
      } else if (ws.state === SLOT_STATE.IDLE) {
        ui.panel = 'recipe';
      } else {
        ui.toast = { text: '工坊正在加工中', remaining: 1.2 };
      }
      return;
    }

    // 3.5) 订单速览卡：点击打开订单面板
    // 收获守卫期内忽略，防止双击/ghost click 连带误开订单弹窗
    if (ui._orderPreviewRect && pointInRect(dx, dy, ui._orderPreviewRect.x, ui._orderPreviewRect.y, ui._orderPreviewRect.w, ui._orderPreviewRect.h)) {
      if (!inHarvestGuard) ui.panel = 'orders';
      return;
    }

    // 4) 农场地块 —— 2.5D 等距菱形命中，投影参数与绘制共用（GDD 9.1 斜俯视）
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const p = isoParams(cfg.iso);
    const idx = hitTile(dx, dy, cols, rows, p);
    if (idx !== null) {
      const tile = state.tiles[idx];
      if (!tile) return;
      if (tile.state === TILE_STATE.EMPTY) {
        // 收获守卫期内不弹「继续播种」弹窗，双击/ghost click 落回刚收获的空地时不再连带弹出
        if (inHarvestGuard) return;
        ui.selectedTile = idx;
        ui.panel = 'plant';
      } else if (tile.state === TILE_STATE.READY) {
        const result = this._harvestAt(dx, dy);
        if (result.ok) {
          ui.toast = { text: result.msg, remaining: result.crit ? 2.2 : 1.4 };
          this._harvestGuardUntil = Date.now() + HARVEST_POPUP_GUARD_MS;
        }
      } else {
        const crop = getCrop(tile.cropId);
        const pct = Math.floor(tile.progress(state.now()) * 100);
        ui.toast = { text: `${crop?.name || '作物'}生长中 ${pct}%`, remaining: 1.2 };
      }
    }
  }

  /**
   * 拖拽收获开始：仅当点中成熟地块且无弹窗时进入拖拽模式
   * @returns {boolean} 是否进入拖拽
   */
  _dragStart(x, y) {
    if (this.ui.panel) return false;
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const idx = hitTile(x, y, cols, rows, isoParams(cfg.iso));
    if (idx === null || this.state.tiles[idx]?.state !== TILE_STATE.READY) return false;

    this._drag.active = true;
    this._drag.visited.clear();
    this._drag.count = 0;
    this._drag.lastX = x;
    this._drag.lastY = y;
    this._applyDragHarvest(x, y); // 起点也收掉
    return true;
  }

  /**
   * 拖拽移动：沿上一点到当前点的线段插值采样，避免快速滑动漏掉地块
   */
  _dragMove(x, y) {
    if (!this._drag.active) return;
    const { lastX, lastY } = this._drag;
    const dist = Math.hypot(x - lastX, y - lastY);
    const step = 14; // 采样间距（设计像素），小于菱形最小尺寸
    const samples = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      this._applyDragHarvest(lastX + (x - lastX) * t, lastY + (y - lastY) * t);
    }
    this._drag.lastX = x;
    this._drag.lastY = y;
  }

  /** 在单个采样点尝试收获（去重 + 计数） */
  _applyDragHarvest(x, y) {
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const idx = hitTile(x, y, cols, rows, isoParams(cfg.iso));
    if (idx === null || this._drag.visited.has(idx)) return;
    // 先标记再尝试：即便收获失败也不重复尝试该块
    this._drag.visited.add(idx);
    const result = this._harvestAt(x, y);
    if (result.ok) {
      this._drag.count++;
      this._harvestGuardUntil = Date.now() + HARVEST_POPUP_GUARD_MS;
    }
  }

  /**
   * 拖拽结束：连收 ≥2 给连击反馈；重置拖拽状态
   */
  _dragEnd() {
    if (!this._drag.active) return;
    const { count } = this._drag;
    if (count >= 2) {
      const center = this.ui._tileCenters?.[4] || { x: 200, y: 228 };
      spawnFloatText(this.ui, center.x, 150, `连收 ×${count}!`, {
        color: '#FFE066', size: 24, life: 1.4, vy: -30,
      });
      this.ui.toast = { text: `一气呵成！连收 ${count} 块`, remaining: 1.6 };
    }
    this._drag.active = false;
    this._drag.visited.clear();
    this._drag.count = 0;
  }

  /**
   * 绑定 Canvas 事件（触摸 + 鼠标，鼠标便于浏览器预览调试）
   * @param {HTMLCanvasElement|Object} canvas 画布
   */
  bind(canvas) {
    const toDesign = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
      return this.renderer.screenToDesign(clientX - rect.left, clientY - rect.top);
    };

    // Ghost click 防护：触摸设备 touchend 后浏览器约 300ms 内会合成一次 mousedown。
    // 若两次都派发，会出现「关面板→合成点击落到速览卡→面板又打开」的假性失效。
    // 记录最近一次真实触摸的时间，mousedown 若紧随其后则判定为合成事件并丢弃。
    let lastTouchAt = 0;
    const GHOST_CLICK_WINDOW = 500; // ms
    this._dispatch = (clientX, clientY) => {
      const p = toDesign(clientX, clientY);
      this.handleTap(p.x, p.y);
    };
    // 按压反馈：记录当前触点设计坐标，渲染层据此给按钮按下态
    const press = (clientX, clientY) => {
      const p = toDesign(clientX, clientY);
      this.ui._pressed = { x: p.x, y: p.y };
    };
    const release = () => { this.ui._pressed = null; };
    const beginDrag = (clientX, clientY) => {
      const p = toDesign(clientX, clientY);
      return this._dragStart(p.x, p.y);
    };
    const moveDrag = (clientX, clientY) => {
      const p = toDesign(clientX, clientY);
      this._dragMove(p.x, p.y);
    };

    // ---------- 鼠标（浏览器预览）：支持按下拖拽 ----------
    if (typeof window !== 'undefined') {
      canvas.addEventListener('mousedown', (e) => {
        if (Date.now() - lastTouchAt < GHOST_CLICK_WINDOW) return; // 丢弃触摸合成的点击
        press(e.clientX, e.clientY);
        // 尝试进入拖拽；成熟地块由拖拽逻辑收获，其余情况走普通点击
        if (!beginDrag(e.clientX, e.clientY)) {
          this._dispatch(e.clientX, e.clientY);
        } else {
          this._mouseDragging = true;
        }
      });
      canvas.addEventListener('mousemove', (e) => {
        if (this._mouseDragging) moveDrag(e.clientX, e.clientY);
      });
      canvas.addEventListener('mouseup', () => {
        release();
        if (this._mouseDragging) {
          this._dragEnd();
          this._mouseDragging = false;
        }
      });
    }

    // ---------- 微信触摸：touchstart/move 拖拽 + touchend ----------
    canvas.addEventListener('touchstart', (e) => {
      const touch = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
      if (!touch) return;
      press(touch.clientX, touch.clientY);
      beginDrag(touch.clientX, touch.clientY);
    });
    canvas.addEventListener('touchmove', (e) => {
      if (!this._drag.active) return;
      const touch = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
      if (!touch) return;
      if (typeof e.preventDefault === 'function' && e.cancelable !== false) e.preventDefault();
      moveDrag(touch.clientX, touch.clientY);
    });
    canvas.addEventListener('touchend', (e) => {
      const touch = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
      if (!touch) return;
      release();
      lastTouchAt = Date.now();
      // 阻止浏览器默认行为，进一步抑制合成 mousedown（微信环境 cancelable 可能为 false，做兼容判断）
      if (typeof e.preventDefault === 'function' && e.cancelable !== false) {
        e.preventDefault();
      }
      if (this._drag.active) {
        // 拖拽进行中：只结算连击，不再派发单击（防止终点空地弹播种窗）
        this._dragEnd();
        return;
      }
      this._dispatch(touch.clientX, touch.clientY);
    });
  }
}

export default InputSystem;
