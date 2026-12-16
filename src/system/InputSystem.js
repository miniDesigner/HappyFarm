/**
 * 输入系统
 *
 * 职责：处理触摸/点击事件，将屏幕坐标交给 RenderSystem 转换为设计坐标，
 * 根据当前 UI 面板分发到对应的交互处理，调用 GameState 的玩法方法。
 */

import RenderSystem from './RenderSystem.js';
import { pointInRect } from '../utils/draw.js';
import WxProfileService from '../services/WxProfileService.js';
import OpenDataBridge from '../services/OpenDataBridge.js';
import AuthService from '../services/AuthService.js';
import { LEGAL_TABS } from '../services/ComplianceService.js';
import { TILE_STATE } from '../entity/FarmTile.js';
import { getGameConfig, getCrop, getRecipe, getShopItem, getUnlocks, getPlacementConfig, getStallItemConfig } from '../data/ConfigLoader.js';
import { isoParams, hitTile, hitTileAt } from '../utils/iso.js';
import { spawnFloatText } from '../utils/fx.js';

/**
 * 收获后弹窗抑制窗口（毫秒）。
 * 收获动作完成后的一小段时间内，吞掉「空地→播种弹窗」「速览卡→订单弹窗」
 * 这两个最容易被双击 / ghost click 连带触发的入口，避免收获后莫名弹出弹窗。
 * 450ms 覆盖常见双击间隔（100–300ms），又短到不影响玩家有意的后续操作。
 */
const HARVEST_POPUP_GUARD_MS = 450;

/** 拖动判定阈值（设计像素）：轻点不误触发平移/种植，越过才视为拖动 */
const PAN_THRESHOLD = 8;

/**
 * v0.18：长按进入「重新摆放」的时长。
 * 从 GAME.placement.longPressMs 读取（默认 2000ms），按住不动也会由定时器触发，
 * 不再依赖 touchmove —— 旧实现只在 move 回调里判断时长，静止长按永远不会拿起建筑。
 */
const LONG_PRESS_MS = getPlacementConfig().longPressMs || 2000;

/**
 * v0.36 起：进入 2 秒进度条之前的「静默预备期」。
 * 这段时间内不写 ui._longPress，渲染层没有任何抓取图标/进度环，
 * 用于把普通点击和真正的长按意图区分开。
 * v0.41：地块（deferred）此前被显式排除导致轻点就有进度环，现与建筑统一走预备期；
 * 进度一旦出现即打 progressShown，松手时不再派发点击（避免长按后弹出点击界面）。
 */
const LONG_PRESS_GUARD_MS = Math.max(0, getPlacementConfig().longPressGuardMs || 0);

/** 场景入口 → 统一解锁表中的系统功能 ID（v0.14） */
const SCENE_SYSTEM_IDS = {
  granary: 'granary',
  inventory: 'warehouse',
  orders: 'orders',
  recipe: 'processing',
  feedmill: 'feedmill', // v0.44：饲料厂入口
  ranch: 'ranch',
};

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
    this.onAgeConfirm = null; // v0.90：适龄确认回调，由 Game 注入后推进授权链路
    this._harvestGuardUntil = 0; // 收获后弹窗抑制截止时间（Date.now() 毫秒）
    // 拖拽批量收获状态（Hay Day 划过即收）；与播种一致采用 pending→commit
    this._drag = {
      pending: false,     // 起手于成熟地，等待位移确认是拖动还是轻点
      active: false,      // 是否处于拖拽收获中
      visited: new Set(), // 本次拖拽已收获的地块索引，防止同块重复收
      count: 0,           // 本次拖拽连收数量
      startX: 0, startY: 0, // 起手点（设计坐标）
      lastX: 0, lastY: 0, // 上一次采样点，用于插值补点（快速滑动不漏地块）
    };
    // 面板动作拖出状态（从种子栏卡片 / 农田处理按钮起手，Hay Day 划过即执行）
    // 起手先进入 pending，位移越过阈值才 commit，避免轻点卡片被误判为拖出
    // kind: 'plant'=播种（作用空地）；'crop'=农田处理（作用满足条件的已种地块）
    this._plantDrag = {
      pending: false, active: false,
      visited: new Set(), count: 0,
      startX: 0, startY: 0,          // 起手点（设计坐标），用于位移判定与补起点
      lastX: 0, lastY: 0,            // 上一次采样点，用于插值补点
      kind: 'plant',                 // 动作类别
      actionId: 'wheat',             // 动作ID：播种时为作物ID，处理时为 harvest/remove/...
      seedId: 'wheat',               // 兼容字段（=播种时的作物ID，即仓库种粮）
      noStockNotified: false,        // 种粮不足只提示一次，避免划过时刷屏
    };
    // 场景平移手势：左键/单指在空白区域拖动即可查看更大的农场世界
    this._pan = {
      active: false,   // 手势是否存活
      panning: false,  // 是否已越过阈值、真正移动相机
      startX: 0, startY: 0,           // 起手点（屏幕设计坐标）
      startCamX: 0, startCamY: 0,     // 起手时相机位置
    };
    // v0.7：从商店卡片拖出 → 场景放置
    this._shopDrag = {
      pending: false, active: false, shopId: null,
      startX: 0, startY: 0,
    };
    // v0.46：从养殖围栏操作栏拖出「喂养/收取」→ 划过围栏里的动物逐只执行。
    // 沿用 _plantDrag 的 pending→active 语义，但完全独立，避免与播种/农田处理抢状态。
    this._actionDrag = {
      pending: false, active: false, visited: new Set(), count: 0,
      startX: 0, startY: 0, lastX: 0, lastY: 0,
      actionId: 'feed', slot: null,
    };
    // 渲染层读取：拖拽进行中给可执行动物画高亮圈
    this.ui._dragAction = null;
  }

  /**
   * v0.46：打开围栏操作栏前把围栏抬到栏顶以上，否则建筑落在屏幕下方会被操作栏完全遮住，
   * 「从操作栏拖到具体动物」就无从下手。只在需要时平移相机，动画位置由渲染层统一处理。
   */
  _focusPenForAction(rect) {
    const r = this.renderer;
    if (!r || typeof r.worldToDesign !== 'function' || !r.setCamera) return;
    const p = r.worldToDesign(rect.x + rect.w / 2, rect.y + rect.h / 2);
    const targetY = 300; // 操作栏顶边约 392，留出 90px 拖拽空间
    if (p.y <= targetY) return;
    const z = r.zoom || 1;
    r.setCamera(r.camera.x, r.camera.y + (p.y - targetY) / z);
  }

  /** 命中养殖围栏底部栏的可拖操作卡（设计坐标）→ 操作 id */
  _habitatActionAt(x, y) {
    for (const [actionId, rect] of Object.entries(this.ui._habitatActionRects || {})) {
      if (pointInRect(x, y, rect.x, rect.y, rect.w, rect.h)) return actionId;
    }
    return null;
  }

  /** 从操作卡起手：轻点=全栏执行，拖动=逐只划过执行 */
  _habitatDragStart(actionId, x, y) {
    const d = this._actionDrag;
    d.pending = true;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    d.startX = d.lastX = x;
    d.startY = d.lastY = y;
    d.actionId = actionId;
    d.slot = this.ui.selectedHabitat;
    this.ui._dragAction = { active: false, actionId };
    return true;
  }

  /** 拖动越过阈值后关闭操作栏，露出围栏；沿轨迹插值逐只命中动物 */
  _habitatDragMove(x, y) {
    const d = this._actionDrag;
    if (!d.pending && !d.active) return;
    if (d.pending) {
      if (Math.hypot(x - d.startX, y - d.startY) <= PAN_THRESHOLD) return;
      d.pending = false;
      d.active = true;
      this.ui._dragAction.active = true;
      if (this.ui.panel === 'ranch') this._closeTopPanel();
      this._applyHabitatDragAt(d.startX, d.startY);
    }
    const dist = Math.hypot(x - d.lastX, y - d.lastY);
    const samples = Math.max(1, Math.ceil(dist / 14));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      this._applyHabitatDragAt(d.lastX + (x - d.lastX) * t, d.lastY + (y - d.lastY) * t);
    }
    d.lastX = x;
    d.lastY = y;
  }

  /** 单个采样点：命中围栏内动物且阶段可执行才执行，uid 去重防重复 */
  _applyHabitatDragAt(x, y) {
    const d = this._actionDrag;
    const w = this._worldAt(x, y);
    for (const [uidStr, rect] of Object.entries(this.ui._penAnimalRects || {})) {
      if (!pointInRect(w.x, w.y, rect.x, rect.y, rect.w, rect.h)) continue;
      const uid = Number(uidStr);
      if (d.visited.has(uid)) continue;
      d.visited.add(uid); // 失败也标记，划过时只提示一次
      const result = d.actionId === 'feed'
        ? this.state.feedAnimalByUid(uid) : this.state.collectAnimalByUid(uid);
      if (result.ok) {
        d.count++;
        spawnFloatText(this.ui, x, y, d.actionId === 'feed' ? '喂养' : '收取', {
          color: d.actionId === 'feed' ? '#9BE870' : '#FFE066', size: 15, life: 0.9, vy: -24,
        });
      }
    }
  }

  /** 拖出结束：复位状态与高亮，累计多只时给一次汇总反馈 */
  _habitatDragEnd() {
    const d = this._actionDrag;
    if (d.active && d.count > 0) {
      const word = d.actionId === 'feed' ? '喂养' : '收取';
      this.ui.toast = { text: `一气呵成！${word} ${d.count} 只`, remaining: 1.6 };
    }
    d.pending = false;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    d.actionId = 'feed';
    d.slot = null;
    this.ui._dragAction = null;
  }

  /** 当前相机（渲染层可能尚未初始化时为 0） */
  _camera() {
    return this.renderer.camera || { x: 0, y: 0 };
  }

  /**
   * 设计坐标 → 世界坐标（v0.17：统一走渲染层逆变换，兼容场景缩放）。
   * 所有地块/建筑命中都必须用这里，不能再手写「设计坐标 + camera」。
   */
  _worldAt(x, y) {
    if (typeof this.renderer.designToWorld === 'function') return this.renderer.designToWorld(x, y);
    const cam = this._camera();
    return { x: x + cam.x, y: y + cam.y };
  }

  /** 系统功能未开放时的统一提示（等级来自角色属性，理由来自统一解锁表） */
  _notifyLockedSystem(systemId) {
    const cfg = getUnlocks().systems[systemId];
    this.ui.toast = {
      text: `Lv.${cfg?.level || 1} 解锁${cfg?.name || '该功能'}`,
      remaining: 2.0,
    };
  }

  /**
   * 关闭当前顶层面板（统一收口，集中处理各面板的附带清理）
   * - build 是仓库的子面板，关闭后回到仓库（五步 Demo 建造入口）
   * - plant 需清空选中地块
   * - welcome 需清除离线报告
   */
  _closeTopPanel() {
    const ui = this.ui;
    const panel = ui.panel;
    ui.panel = null;
    // v0.83：离开面板时清除建筑锁定态，避免下次从别处打开面板误显示锁定
    ui.featureLocked = null;
    if (panel === 'build') {
      ui.panel = 'inventory';
    } else if (panel === 'shop') {
      // 从仓库/牧场跳转来的商店，关闭后回到来源面板；左下角商店按钮打开的商店直接关掉
      ui.panel = ui._shopReturnPanel || null;
      ui._shopReturnPanel = null;
    } else if (panel === 'plant' || panel === 'crop') {
      ui.selectedTile = null;
    } else if (panel === 'stallSetup') {
      // v0.56：上架配置关闭后回到摊位主界面，不直接跳出经营面板
      ui.panel = 'stall';
    } else if (panel === 'welcome') {
      this.state.offlineReport = null;
    } else if (panel === 'moruoMessage') {
      // v0.64：来信无论点按钮、✕ 还是窗外关闭，都算已读并推进 Demo STEP12
      if (typeof this.state.readMoruoMessage === 'function') this.state.readMoruoMessage();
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
    const idx = hitTileAt(x, y, this.state.tiles, p);
    if (idx === null) return { ok: false };
    const tile = this.state.tiles[idx];
    if (!tile || tile.state !== TILE_STATE.READY) return { ok: false };

    const result = this.state.harvest(idx);
    if (!result.ok) return { ok: false };

    // 收获飘字：地块中心是世界坐标，特效绘制在视口层，需逆变换回设计坐标（含缩放）
    const center = this.ui._tileCenters?.[idx] || { x, y };
    const sp = this.renderer.worldToDesign(center.x, center.y);
    const sx = sp.x, sy = sp.y;
    const amount = result.msg.match(/×(\d+)/)?.[1] || '';
    const cropName = result.msg.replace(/^收获/, '').split('×')[0].replace(/ 暴击.*$/, '');
    spawnFloatText(this.ui, sx, sy - 24, `+${amount} ${cropName}`, {
      color: result.crit ? '#FFE066' : '#FFFFFF', size: result.crit ? 20 : 16,
    });
    if (result.crit) {
      spawnFloatText(this.ui, sx, sy - 48, '暴击双倍!', { color: '#FFD23F', size: 15, vy: -30 });
    }
    return { ok: true, idx, msg: result.msg, amount, crit: result.crit, cropName };
  }

  /* ==================== v0.7 商店放置 / 长按重摆 辅助 ==================== */

  /** 命中商店分类页签 → 分类ID */
  _shopCategoryAt(x, y) {
    for (const [id, rect] of Object.entries(this.ui._shopCategoryRects || {})) {
      if (pointInRect(x, y, rect.x, rect.y, rect.w, rect.h)) return id;
    }
    return null;
  }

  /** 命中商店可购买卡片 → 商店条目ID */
  _shopItemAt(x, y) {
    for (const [id, rect] of Object.entries(this.ui._shopItemRects || {})) {
      if (pointInRect(x, y, rect.x, rect.y, rect.w, rect.h)) return id;
    }
    return null;
  }

  /** 命中已放置建筑（世界坐标）→ 建筑实例 uid（旧接口，轻点派发仍使用） */
  _placedBuildingAt(wx, wy) {
    for (const [uid, rect] of Object.entries(this.ui._placedBuildingRects || {})) {
      if (pointInRect(wx, wy, rect.x, rect.y, rect.w, rect.h)) return Number(uid);
    }
    return null;
  }

  /**
   * v0.18：命中任意可移动实体（地块 / 场景默认建筑 / 放置建筑）→ 统一 key。
   * 面积小的优先命中，避免大热区吞掉叠在上面的小对象。
   */
  _movableAt(wx, wy) {
    const entries = Object.entries(this.ui._movableRects || {})
      .filter(([, rect]) => rect.kind !== 'tile')
      .sort((a, b) => (a[1].w * a[1].h) - (b[1].w * b[1].h));
    // 建筑后画在地块之上，先判建筑；面积小的优先，避免大热区吞掉小对象
    for (const [key, rect] of entries) {
      if (pointInRect(wx, wy, rect.x, rect.y, rect.w, rect.h)) return key;
    }
    // 地块用菱形精确命中（外接矩形会互相重叠）
    const idx = hitTileAt(wx, wy, this.state.tiles, isoParams(getGameConfig().iso));
    return idx === null ? null : `t:${idx}`;
  }

  /**
   * 起手长按计时：按住不动也能拿起对象（不依赖 touchmove）。
   * v0.41：建筑与地块统一先跑静默预备期（不写 ui._longPress，没有任何长按视觉），
   * 预备期结束才写进度数据 + 启动 2 秒拿起定时器。进度出现时打 progressShown，
   * 供 end() 判定「这次手势已经表达长按意图」，松手不再派发点击弹面板。
   */
  _armLongPress(b, gesture) {
    this._clearLongPress();
    b.gesture = gesture;
    this._longPressGesture = b;
    const guardMs = LONG_PRESS_GUARD_MS; // v0.41：地块不再豁免预备期
    b.guardMs = guardMs;
    b.totalMs = guardMs + LONG_PRESS_MS;
    b.progressShown = false;

    // 进度反馈只在预备期结束时写入；渲染层只读 ui，不改定时器语义。
    const beginProgress = () => {
      if (this._longPressGesture !== b || b.picked) return;
      if (b.moved || b.gesture?.panning) return; // 手已经动了，不再补画长按反馈
      const target = (this.state.getMovables?.() || []).find(x => x.key === b.key);
      b.progressShown = true; // v0.41：进过进度条的手势，松手一律不算点击
      this.ui._longPress = {
        key: b.key,
        wx: target?.cx ?? 0,
        wy: target?.cy ?? 0,
        startAt: Date.now(),
        duration: LONG_PRESS_MS,
      };
    };

    // 2 秒进度走完 → 拿起对象进入重摆预览
    const armPick = () => {
      b.timer = setTimeout(() => {
        if (this._longPressGesture !== b || b.picked) return;
        // 地块起手先保留平移/收获语义；只有静止按住到时才切换为重摆手势
        if (b.deferred) {
          if (b.moved || b.gesture?.panning) return;
          if (b.gesture) b.gesture.mode = 'building';
        }
        this._pickMovable(b);
      }, LONG_PRESS_MS);
    };

    if (guardMs > 0) {
      // 静默预备期：普通点击在此期间松手，不会留下任何抓取图标/进度环
      b.guardTimer = setTimeout(() => {
        if (this._longPressGesture !== b || b.picked) return;
        beginProgress();
        armPick();
      }, guardMs);
    } else {
      beginProgress();
      armPick();
    }
  }

  _clearLongPress() {
    if (this._longPressGesture?.timer) clearTimeout(this._longPressGesture.timer);
    if (this._longPressGesture?.guardTimer) clearTimeout(this._longPressGesture.guardTimer);
    this._longPressGesture = null;
    this.ui._longPress = null; // v0.31：中断/抬手后进度反馈立即消失
  }

  /** 拿起一个可移动实体，进入重摆预览（幂等：定时器与 move 兜底可能同时到达） */
  _pickMovable(b) {
    if (b.picked) return;
    b.picked = true;
    this.ui._longPress = null; // 已经拿起：进度环收起，交给 _reposition 预览接管
    if (b.deferred) {
      // 地块起手可能带着收获 pending，拿起后必须清掉，避免松手又触发批量收获
      this._drag.pending = false;
      this._drag.active = false;
      this._drag.visited.clear();
    }
    const m = (this.state.getMovables?.() || []).find(x => x.key === b.key);
    this.ui.placement = null;
    this.ui._reposition = {
      key: b.key, kind: m?.kind, shopId: m?.shopId || null,
      fromPlot: !!m?.fromPlot,
      wx: m?.cx, wy: m?.cy, valid: true, snapped: false, anchor: null,
    };
    this.ui.toast = { text: `已拿起${m?.name || '对象'} · 拖到新位置松手`, remaining: 2.0 };
  }

  /**
   * 更新放置/重摆预览的世界坐标与合法性（渲染只读 ui，不改逻辑）。
   * v0.19：种植块靠近耕地时先吸附到田格，预览与最终提交都用吸附后的坐标，
   * 避免「看着对齐、松手却回到手指位置」的错位感。
   */
  _updatePlacementGhost(wx, wy) {
    const rep = this.ui._reposition;
    const ghost = rep || this.ui.placement;
    if (!ghost) return;
    // v0.21：动物商品不落在空地——落点必须命中对应养殖建筑，预览与提交共用判定。
    if (!rep && getShopItem(ghost.shopId)?.effect === 'animal') {
      const target = this.state.findAnimalTarget(ghost.shopId, wx, wy);
      ghost.wx = wx;
      ghost.wy = wy;
      ghost.snapped = false;
      ghost.anchor = null;
      ghost.targetUid = target.building?.uid ?? null;
      ghost.valid = target.ok;
      ghost.reason = target.reason || '';
      return;
    }
    // v0.38：地块重摆只有「靠近其他地块」才吸附田格，远离则按手指落点自由放置；
    // 普通建筑与粮仓/仓库仍按手指落点精确摆放，不参与田格吸附。
    const isPlot = rep
      ? rep.kind === 'tile' || !!rep.fromPlot || getShopItem(rep.shopId)?.effect === 'tiles'
      : getShopItem(ghost.shopId)?.effect === 'tiles';
    const snap = isPlot && this.state.snapPlotPosition
      ? this.state.snapPlotPosition(wx, wy, { key: rep?.key || null, uid: rep?.uid ?? null })
      : { x: wx, y: wy, snapped: false, anchor: null };
    ghost.wx = snap.x;
    ghost.wy = snap.y;
    ghost.snapped = snap.snapped;
    ghost.anchor = snap.anchor;
    ghost.valid = rep
      ? this.state.canMoveTo(rep.key, snap.x, snap.y)
      : this.state.canPlaceAt(snap.x, snap.y, null, !!isPlot);
  }

  /**
   * v0.84：记住「放置结束要重开的商店来源」。
   * 从底部抽屉拿起商品后抽屉隐藏，放置提交/取消后据此恢复到原分类与原返回面板，
   * 让「拖出→放置→再买一个」成为连续动线，不强制玩家重新点左下角商店。
   */
  _rememberShopSource() {
    const ui = this.ui;
    ui._shopReopen = {
      category: ui.shopCategory || 'breeding',
      returnPanel: ui._shopReturnPanel || null,
    };
  }

  /** v0.84：放置收尾后重开商店（仅当本次放置确实由商店发起） */
  _reopenShopAfterPlace() {
    const ui = this.ui;
    const src = ui._shopReopen;
    if (!src) return;
    ui._shopReopen = null;
    ui.shopCategory = src.category;
    ui._shopReturnPanel = src.returnPanel;
    ui.panel = 'shop';
  }

  /** 开始从商店卡片拖出：先进入放置模式，越过阈值才提交落地 */
  _shopDragStart(shopId, x, y) {
    const d = this._shopDrag;
    d.pending = true;
    d.active = false;
    d.shopId = shopId;
    d.startX = d.lastX = x;
    d.startY = d.lastY = y;
    // 拿起底部抽屉卡片即关闭抽屉露出场景；此时还未扣费，非法落点直接取消
    this._rememberShopSource();
    this.ui.panel = null;
    const w = this._worldAt(200, 360);
    this.ui.placement = { shopId, wx: w.x, wy: w.y, valid: false };
    this.ui.toast = { text: '从商店拖出 · 松手放置', remaining: 1.6 };
    return true;
  }

  /** 商店卡片拖出移动：越过阈值后跟随手指移动半透明预览 */
  _shopDragMove(x, y) {
    const d = this._shopDrag;
    if (!d.pending && !d.active) return;
    if (d.pending) {
      if (Math.hypot(x - d.startX, y - d.startY) <= PAN_THRESHOLD) return;
      d.pending = false;
      d.active = true;
    }
    const w = this._worldAt(x, y);
    this._updatePlacementGhost(w.x, w.y);
  }

  /**
   * 商店卡片拖出结束：越过阈值=在落点提交购买；仅轻点=保留放置模式等待在场景中点击落点
   * @returns {boolean} 是否已在本次拖动中提交
   */
  _shopDragEnd(x, y) {
    const d = this._shopDrag;
    if (!d.pending && !d.active) return false;
    const committed = d.active ? this._commitPlacement(x, y) : false;
    d.pending = false;
    d.active = false;
    d.shopId = null;
    return committed;
  }

  /** 在指定设计坐标提交放置（拖出松手 / 放置模式点击共用） */
  _commitPlacement(x, y) {
    const ghost = this.ui.placement;
    if (!ghost) return false;
    const w = this._worldAt(x, y);
    // 先刷新预览拿到吸附后的落点，再按同一坐标提交（预览=结果）
    this._updatePlacementGhost(w.x, w.y);
    const wx = ghost.wx, wy = ghost.wy;
    const result = this.state.placeBuilding(ghost.shopId, wx, wy);
    this.ui.toast = { text: result.msg, remaining: result.ok ? 1.6 : 2.0 };
    if (result.ok) {
      this.ui.placement = null;
      // v0.84：完成放置后自动重开商店抽屉（仅当从商店发起的放置）
      this._reopenShopAfterPlace();
    }
    return result.ok;
  }

  /** 放置模式取消（按钮 / 右键） */
  _cancelPlacement() {
    this.ui.placement = null;
    this.ui._reposition = null;
    // v0.84：取消放置视为本次「拖出」结束，同样回到原商店抽屉
    this._reopenShopAfterPlace();
  }

  /**
   * 处理点击（设计坐标）
   * @param {number} dx 设计坐标X
   * @param {number} dy 设计坐标Y
   */
  /** 合规入口：打开协议面板并记录来源面板，关闭后原路返回 */
  _openLegal(tab) {
    const ui = this.ui;
    ui._legalReturnPanel = ui.panel || null;
    ui.legalTab = LEGAL_TABS.includes(tab) ? tab : LEGAL_TABS[0];
    ui.panel = 'legal';
  }

  /** 合规入口：Tab 切换 / 关闭 / 点遮罩关闭；吞掉面板内其他点击 */
  _handleLegalTap(dx, dy) {
    const ui = this.ui;
    const close = ui._legalClose;
    if (close && pointInRect(dx, dy, close.x, close.y, close.w, close.h)) {
      ui.panel = ui._legalReturnPanel || null;
      ui._legalReturnPanel = null;
      return;
    }
    for (const [key, rect] of Object.entries(ui._legalTabRects || {})) {
      if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
        ui.legalTab = key;
        return;
      }
    }
    const r = ui._legalRect;
    if (r && !pointInRect(dx, dy, r.x, r.y, r.w, r.h)) {
      ui.panel = ui._legalReturnPanel || null;
      ui._legalReturnPanel = null;
    }
  }

  handleTap(dx, dy) {
    const ui = this.ui;
    // v0.89：Loading 阶段不注册场景热区，这里再吞掉一切点击，防止加载期误触
    if (ui.loading) return;
    // 合规入口面板为顶层模态：可从适龄弹窗进入，返回后仍停在适龄弹窗
    if (ui.panel === 'legal') { this._handleLegalTap(dx, dy); return; }
    // v0.90：适龄确认弹窗为模态，吞掉窗外点击；
    // 「实名认证引导」打开说明页，「已知悉，进入游戏」推进授权链路（规范 B-1）
    if (ui.ageConfirm) {
      const rr = ui._ageRealNameRect;
      if (rr && pointInRect(dx, dy, rr.x, rr.y, rr.w, rr.h)) {
        this._openLegal('realname');
        return;
      }
      const r = ui._ageConfirmRect;
      if (r && pointInRect(dx, dy, r.x, r.y, r.w, r.h)) {
        this.onAgeConfirm?.();
      }
      return;
    }
    const state = this.state;
    const cam = this._camera();

    // ===== 0) Toast 吞点击 =====
    // 提示条固定在顶部 HUD 下方；点击提示条本身应被消费，不穿透到底层场景入口。
    // 注意：仅在无模态面板时吞点击。面板打开时 Toast 会移到窗体上方绘制，
    // 若仍吞点击会挡住建造面板第三行（历史 bug：加工坊按钮点不到）。
    if (!ui.panel && ui.toast && ui._toastRect
        && pointInRect(dx, dy, ui._toastRect.x, ui._toastRect.y, ui._toastRect.w, ui._toastRect.h)) {
      return;
    }

    // v0.57：好友农场场景态——自己的场景热区全部不响应；场景可拖动浏览，
    // 点击好友摊位才开购买弹窗；顶部返回在任何时候都可用。
    if (state.social?.visiting) {
      const back = ui._friendSceneBackRect;
      if (back && pointInRect(dx, dy, back.x, back.y, back.w, back.h)) {
        if (state.social.visiting.source === 'wechat') {
          // v0.88：微信好友视图由开放域绘制，返回时切回好友列表而非自己农场
          OpenDataBridge.showFriendsList();
          state.social.visiting = null;
          ui.panel = 'friends';
          state.refreshFriends();
          ui.toast = { text: '已回到好友列表', remaining: 1.4 };
          return;
        }
        state.leaveFriendFarm();
        ui.panel = null;
        ui.toast = { text: '已回到自己的农场', remaining: 1.4 };
        return;
      }
      if (ui.panel === 'friendStall') {
        const mc = ui._modalClose;
        const mr = ui._modalRect;
        if ((mc && pointInRect(dx, dy, mc.x, mc.y, mc.w, mc.h))
            || (mr && !pointInRect(dx, dy, mr.x, mr.y, mr.w, mr.h))) {
          this._closeTopPanel();
          return;
        }
        for (const [goodId, rect] of Object.entries(ui._friendGoodRects || {})) {
          if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
          state.buyFriendGood(goodId).then(r => { ui.toast = { text: r.msg, remaining: 1.8 }; });
          return;
        }
        return;
      }
      const stallRect = ui._friendStallRect;
      if (stallRect) {
        const w = this._worldAt(dx, dy);
        if (pointInRect(w.x, w.y, stallRect.x, stallRect.y, stallRect.w, stallRect.h)) {
          ui.panel = 'friendStall';
          return;
        }
      }
      return;
    }

    // v0.7：放置模式的取消胶囊最优先；其次场景点击直接作为落点提交
    const cancelRect = ui._placementCancelRect;
    if ((ui.placement || ui._reposition) && cancelRect
        && pointInRect(dx, dy, cancelRect.x, cancelRect.y, cancelRect.w, cancelRect.h)) {
      this._cancelPlacement();
      return;
    }
    if (ui.placement) {
      this._commitPlacement(dx, dy);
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
        const wasShop = ui.panel === 'shop';
        this._closeTopPanel();
        // v0.84：商店是常驻抽屉——点抽屉外/建筑时先关商店，再让本次点击继续命中
        // 左下角按钮或场景建筑（弹新窗口）；✕ 关闭仍然到此为止。
        // 其余面板保持原有「关闭即吞点击」语义，避免 ghost click 穿透误触。
        if (!(wasShop && !onCloseBtn)) return;
      }
    }

    if (ui.panel === 'welcome') {
      if (ui._welcomeBtn && pointInRect(dx, dy, ui._welcomeBtn.x, ui._welcomeBtn.y, ui._welcomeBtn.w, ui._welcomeBtn.h)) {
        this._closeTopPanel();
      }
      return;
    }
    // v0.64：摩若来信——点「知道了，这就去」关闭并推进 Demo 步骤
    if (ui.panel === 'moruoMessage') {
      const read = ui._moruoMessageReadRect;
      if (read && pointInRect(dx, dy, read.x, read.y, read.w, read.h)) this._closeTopPanel();
      return;
    }
    if (ui.panel === 'plant') {
      // v0.78：作物扩到 10 种后播种面板分页，先处理左右翻页（命中优先于卡片）
      const pager = ui._plantPager;
      if (pager) {
        if (pager.prev && pointInRect(dx, dy, pager.prev.x, pager.prev.y, pager.prev.w, pager.prev.h)) {
          ui.plantPage = Math.max(0, (ui.plantPage || 0) - 1);
          return; // 游戏循环下一帧自动重绘
        }
        if (pager.next && pointInRect(dx, dy, pager.next.x, pager.next.y, pager.next.w, pager.next.h)) {
          ui.plantPage = (ui.plantPage || 0) + 1;
          return;
        }
      }
      for (const [cropId, rect] of Object.entries(ui._plantRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          // 点选种子卡片：只播种当前选中的那一块地，不进入常驻播种模式
          const result = state.plant(ui.selectedTile, cropId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          if (result.ok) this._closeTopPanel();
          return;
        }
      }
      return; // 弹窗内点击不穿透
    }
    if (ui.panel === 'crop') {
      for (const [actionId, rect] of Object.entries(ui._cropActionRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          // 点处理按钮：只处理当前选中的那一块地（灰掉的按钮不注册热区，点不到）
          const result = state.doAct(actionId, ui.selectedTile);
          ui.toast = { text: result.msg, remaining: 1.6 };
          if (result.ok) {
            if (actionId === 'harvest') {
              this._harvestGuardUntil = Date.now() + HARVEST_POPUP_GUARD_MS;
            }
            this._closeTopPanel();
          }
          return;
        }
      }
      return; // 弹窗内点击不穿透
    }
    if (ui.panel === 'shop') {
      // 分类页签切换
      const catId = this._shopCategoryAt(dx, dy);
      if (catId) {
        ui.shopCategory = catId;
        return;
      }
      // 点卡片 = 拿起建筑进入放置模式（拖出由手势层处理，落点才扣费）
      const shopId = this._shopItemAt(dx, dy);
      if (shopId) {
        this._rememberShopSource();
        ui.panel = null;
        // v0.52：清障扩建是「服务型商品」，无实体可放，点击直接执行
        if (getShopItem(shopId)?.effect === 'expand') {
          const result = state.expandLand();
          ui.toast = { text: result.msg, remaining: 2.0 };
          // 扩建是一次性服务、不进放置模式，执行即恢复商店抽屉
          this._reopenShopAfterPlace();
          return;
        }
        const w = this._worldAt(200, 360);
        ui.placement = { shopId, wx: w.x, wy: w.y, valid: false };
        ui.toast = { text: '移到场景里点击放置 · 点上方条可取消', remaining: 2.0 };
      }
      return;
    }
    // v0.54：好友列表 / 好友农场 / 自己的摊位（三者互不穿透）
    if (ui.panel === 'friends') {
      const inv = ui._friendInviteRect;
      if (inv && pointInRect(dx, dy, inv.x, inv.y, inv.w, inv.h)) {
        state.inviteFriend().then(r => { ui.toast = { text: r.msg, remaining: 2.4 }; });
        return;
      }
      // v0.88：微信好友来自开放数据域，主域拿不到 openid，只能把「第几行」命令发进去
      for (const [index, rect] of Object.entries(ui._wechatFriendRowRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        if (OpenDataBridge.showFriendFarm(Number(index))) {
          state.social.visiting = {
            friendId: 'wx_' + index,
            name: '微信好友',
            avatar: '🌾',
            level: 1,
            title: '',
            isSystem: false,
            source: 'wechat',
          };
          ui.panel = null;
          ui.toast = { text: '正在参观微信好友的农场', remaining: 1.5 };
        } else {
          ui.toast = { text: '微信好友数据暂不可用', remaining: 1.5 };
        }
        return;
      }
      for (const [friendId, rect] of Object.entries(ui._friendRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        state.visitFriend(friendId).then(r => {
          ui.toast = { text: r.msg, remaining: 1.5 };
          // v0.55：参观 = 整屏场景切换，不再开好友农场弹窗
          if (r.ok) ui.panel = null;
        });
        return;
      }
      return;
    }
    // v0.59：农场邮报——翻页 / 点条目前往对应玩家农场参观
    if (ui.panel === 'newspaper') {
      const prev = ui._newspaperPagePrevRect;
      if (prev && pointInRect(dx, dy, prev.x, prev.y, prev.w, prev.h)) {
        ui.newspaperPage = Math.max(0, (Number(ui.newspaperPage) || 0) - 1);
        return;
      }
      const next = ui._newspaperPageNextRect;
      if (next && pointInRect(dx, dy, next.x, next.y, next.w, next.h)) {
        ui.newspaperPage = (Number(ui.newspaperPage) || 0) + 1;
        return;
      }
      for (const rect of Object.values(ui._newspaperRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        state.visitNewspaperOwner(rect.ownerId).then((r) => {
          ui.toast = { text: r.msg, remaining: 1.8 };
          if (r.ok) {
            ui.panel = null;
            ui.newspaperPage = 0;
            // 参观落点对准好友摊位（-102,184），与 v0.57 世界热区一致
            this.renderer.setCamera(-302, -176);
          }
        });
        return;
      }
      return;
    }
    // v0.56：我的摊位 8 槽——取下优先，其次空槽上架，最后钻石解锁
    if (ui.panel === 'stall') {
      for (const [key, rect] of Object.entries(ui._stallTakeRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const result = state.takeStallGood(Number(key));
        ui.toast = { text: result.msg, remaining: 1.8 };
        return;
      }
      for (const [key, rect] of Object.entries(ui._stallSlotRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        ui.stallSlotIndex = Number(key);
        ui.stallSetupStep = 'goods';
        ui.stallGoodsPage = 0;
        ui.panel = 'stallSetup';
        return;
      }
      for (const [key, rect] of Object.entries(ui._stallUnlockRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const result = state.unlockStallSlot(Number(key));
        ui.toast = { text: result.msg, remaining: 2.0 };
        return;
      }
      return;
    }
    // v0.56：上架配置——选道具 → 设数量/总价 → 确认（Canvas 用加减按钮代替输入框）
    if (ui.panel === 'stallSetup') {
      const hit = (rect) => !!rect && pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h);
      if (hit(ui._stallBackRect)) {
        ui.stallSetupStep = 'goods';
        return;
      }
      if (hit(ui._stallPagePrevRect)) {
        ui.stallGoodsPage = Math.max(0, (Number(ui.stallGoodsPage) || 0) - 1);
        return;
      }
      if (hit(ui._stallPageNextRect)) {
        ui.stallGoodsPage = (Number(ui.stallGoodsPage) || 0) + 1;
        return;
      }
      if (ui.stallSetupStep === 'price') {
        const rule = getStallItemConfig(ui.stallSetupGoodId);
        const item = (state.listStallGoodsForSale() || []).find(g => g.goodId === ui.stallSetupGoodId);
        const qtyCap = Math.min(item?.count || 1, rule.maxStack);
        const qty = Math.max(1, Number(ui.stallSetupQty) || 1);
        const stepPrice = 1; // v0.58：总价每次只加减 1 金币，所有道具最低可售 1 金币
        if (hit(ui._stallQtyMinusRect)) {
          ui.stallSetupQty = Math.max(1, qty - 1);
          ui.stallSetupPrice = Math.min(Number(ui.stallSetupPrice) || 1, rule.maxPrice * ui.stallSetupQty);
          return;
        }
        if (hit(ui._stallQtyPlusRect)) {
          ui.stallSetupQty = Math.min(qtyCap, qty + 1);
          return;
        }
        if (hit(ui._stallPriceMinusRect)) {
          ui.stallSetupPrice = Math.max(1, (Number(ui.stallSetupPrice) || 1) - stepPrice);
          return;
        }
        if (hit(ui._stallPricePlusRect)) {
          ui.stallSetupPrice = Math.min(rule.maxPrice * qty, (Number(ui.stallSetupPrice) || 1) + stepPrice);
          return;
        }
        if (hit(ui._stallConfirmRect)) {
          const result = state.listStallGood(
            ui.stallSlotIndex, ui.stallSetupGoodId, ui.stallSetupQty, ui.stallSetupPrice);
          ui.toast = { text: result.msg, remaining: 2.0 };
          if (result.ok) ui.panel = 'stall';
          return;
        }
        return;
      }
      for (const [goodId, rect] of Object.entries(ui._stallGoodRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const item = (state.listStallGoodsForSale() || []).find(g => g.goodId === goodId);
        if (!item) return;
        ui.stallSetupGoodId = goodId;
        ui.stallSetupQty = 1;
        ui.stallSetupPrice = item.defaultPrice;
        ui.stallSetupStep = 'price';
        return;
      }
      return;
    }

    if (ui.panel === 'orders') {
      // v0.10：放弃优先判定（与交付热区并排、不重叠），不扣道具不给奖励
      for (const [orderId, rect] of Object.entries(ui._orderAbandonRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.abandonOrder(orderId);
          ui.toast = { text: result.msg, remaining: 2.0 };
          return;
        }
      }
      for (const [orderId, rect] of Object.entries(ui._orderRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.completeOrder(orderId);
          ui.toast = { text: result.msg, remaining: 2.0 };
          return;
        }
      }
      return;
    }
    if (ui.panel === 'granary') {
      // v0.78 P0-C：粮仓升级按钮（材料/金币校验在 GameState，缺料明确提示）
      const ur = ui._granaryUpgradeRect;
      if (ur && pointInRect(dx, dy, ur.x, ur.y, ur.w, ur.h)) {
        const r = state.upgradeStorage('granary');
        ui.toast = { text: r.msg, remaining: 2.2 };
        return;
      }
      // v0.9：粮仓只做库存展示，无出售入口；道具消耗统一走订单 / 任务 / 好友交易
      return;
    }
    if (ui.panel === 'player') {
      // 合规入口：用户协议 / 隐私政策 / 实名引导（从玩家住房面板进入）
      const legalRect = ui._playerLegalRect;
      if (legalRect && pointInRect(dx, dy, legalRect.x, legalRect.y, legalRect.w, legalRect.h)) {
        this._openLegal('agreement');
        return;
      }
      // v0.88：微信头像昵称授权按钮（wx.createUserInfoButton 只能由用户点击触发）
      const wxRect = ui._playerWxAuthRect;
      if (wxRect && pointInRect(dx, dy, wxRect.x, wxRect.y, wxRect.w, wxRect.h)) {
        const pos = this.renderer.designToScreen(wxRect.x, wxRect.y);
        WxProfileService.requestAuthButton({
          left: pos.left,
          top: pos.top,
          width: wxRect.w * pos.scale,
          height: wxRect.h * pos.scale,
        }, (profile) => {
          AuthService.syncProfile({
            nickName: profile.nickName,
            avatar: profile.avatarUrl,
            level: state.player.level,
            title: state.player.levelTitle,
          });
          ui.toast = { text: '已获取微信头像昵称', remaining: 1.8 };
        });
        return;
      }
      // v0.39：玩家信息面板的设置开关（热区由渲染层注册，与绘制同源）
      for (const [key, rect] of Object.entries(ui._playerSettingRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.setSetting(key, !state.settings[key]);
          ui.toast = { text: result.msg, remaining: 1.4 };
          return;
        }
      }
      return;
    }
    if (ui.panel === 'inventory') {
      // v0.78 P0-C：仓库升级按钮
      const ur = ui._inventoryUpgradeRect;
      if (ur && pointInRect(dx, dy, ur.x, ur.y, ur.w, ur.h)) {
        const r = state.upgradeStorage('warehouse');
        ui.toast = { text: r.msg, remaining: 2.2 };
        return;
      }
      // v0.12：仓库只展示库存，无出售、无商店跳转；道具消耗走订单 / 任务 / 好友交易
      return;
    }
    if (ui.panel === 'recipe') {
      // v0.50：解锁格 → 最左完成格取出 → 旧版单取出兼容 → 配方制作（热区互不重叠）
      const ur = ui._recipeUnlockRect;
      if (ur && pointInRect(dx, dy, ur.x, ur.y, ur.w, ur.h)) {
        const result = state.unlockProductionQueue('workshop');
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      for (const [idxStr, rect] of Object.entries(ui._recipeCollectRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const result = state.collectProcess(Number(idxStr));
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      const cc = ui._recipeCollectRect;
      if (cc && pointInRect(dx, dy, cc.x, cc.y, cc.w, cc.h)) {
        const result = state.collectProcess();
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      for (const [recipeId, rect] of Object.entries(ui._recipeRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.startProcess(recipeId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          // v0.48：制作后保持面板打开，方便连续排满多条队列
          return;
        }
      }
      return; // 栏内点击不穿透
    }
    if (ui.panel === 'feedmill') {
      const ur = ui._feedUnlockRect;
      if (ur && pointInRect(dx, dy, ur.x, ur.y, ur.w, ur.h)) {
        const result = state.unlockProductionQueue('feedmill');
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      for (const [idxStr, rect] of Object.entries(ui._feedCollectRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const result = state.collectFeedProcess(Number(idxStr));
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      const cc = ui._feedCollectRect;
      if (cc && pointInRect(dx, dy, cc.x, cc.y, cc.w, cc.h)) {
        const result = state.collectFeedProcess();
        ui.toast = { text: result.msg, remaining: 1.6 };
        return;
      }
      for (const [recipeId, rect] of Object.entries(ui._feedRecipeRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = state.startFeedProcess(recipeId);
          ui.toast = { text: result.msg, remaining: 1.6 };
          return;
        }
      }
      return; // 栏内点击不穿透
    }
    if (ui.panel === 'ranch') {
      // v0.46：轻点操作卡 = 对当前围栏内所有可执行动物执行（拖动则在 move 中逐只执行）
      for (const [action, rect] of Object.entries(ui._habitatActionRects || {})) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        const slot = Number.isInteger(rect.slot) ? rect.slot : ui.selectedHabitat;
        const h = state.habitats[slot];
        const targets = (h?.animals || []).filter(a => h.canActOn(action, a));
        let ok = 0, firstMsg = '';
        for (const a of targets) {
          const result = action === 'feed'
            ? state.feedAnimalByUid(a.uid) : state.collectAnimalByUid(a.uid);
          if (result.ok) ok++;
          else if (!firstMsg) firstMsg = result.msg;
        }
        const word = action === 'feed' ? '喂养' : '收取';
        ui.toast = {
          text: ok ? `${word}了 ${ok} 只${firstMsg ? ` · ${firstMsg}` : ''}` : (firstMsg || `没有可${word}的动物`),
          remaining: 1.8,
        };
        return;
      }
      // v0.45：底部栏只注册「当前建筑对应栏位」的一个热区，rect.slot 优先于 key
      for (const [slotStr, rect] of Object.entries(ui._habitatRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const slot = Number.isInteger(rect.slot) ? rect.slot : Number(slotStr);
          if (rect.action === 'build' || rect.action === 'buyAnimal') {
            // v0.21：养殖建筑在「养殖建筑」页，动物在「动物」页；两者都从养殖舍入口跳商店。
            ui.selectedHabitat = slot;
            ui._shopReturnPanel = 'ranch';
            ui.shopCategory = rect.action === 'build' ? 'breeding' : 'animals';
            ui.panel = 'shop';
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
      // 五步 Demo 建造：种植块 / 土地扩建 / 加工坊（灰显项不注册热区）
      for (const [buildId, rect] of Object.entries(ui._demoBuildRects || {})) {
        if (pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) {
          const result = buildId === 'plot' ? state.buildPlot()
            : buildId === 'expand' ? state.expandLand()
              : state.buildWorkshop();
          ui.toast = { text: result.msg, remaining: 2.0 };
          if (result.ok) ui.panel = 'inventory';
          return;
        }
      }
      return;
    }

    // v0.80：长线经营主面板——标签/翻页/出售入口/成就领取/图鉴/自动化
    if (ui.panel === 'business') {
      const rects = ui._businessRects || {};
      for (const [key, rect] of Object.entries(rects)) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        let result = null;
        if (key.startsWith('cat:')) {
          ui.businessAchCategory = key.slice(4) === 'all' ? null : key.slice(4);
          ui.businessAchPage = 0;
          return;
        }
        if (key === 'page:prev') { ui.businessAchPage = Math.max(0, (ui.businessAchPage || 0) - 1); return; }
        if (key === 'page:next') { ui.businessAchPage = (ui.businessAchPage || 0) + 1; return; }
        if (key === 'codexPage:prev') { ui.businessCodexPage = Math.max(0, (ui.businessCodexPage || 0) - 1); return; }
        if (key === 'codexPage:next') { ui.businessCodexPage = (ui.businessCodexPage || 0) + 1; return; }
        if (key.startsWith('codexClaim:')) result = state.claimCodexGroup(key.slice(11));
        else if (key.startsWith('codex:')) { ui.businessCodexGroup = key.slice(6); ui.businessCodexPage = 0; return; }
        else if (key.startsWith('claim:')) result = state.claimAchievement(key.slice(6));
        else if (key.startsWith('sell:')) {
          if (!rect.available) { ui.toast = { text: '该渠道暂不可用', remaining: 2 }; return; }
          ui.businessSellChannel = key.slice(5);
          ui.businessSellPage = 0;
          ui.panel = 'businessSell';
          return;
        }
        if (result) ui.toast = { text: result.msg, remaining: 2.2 };
        return;
      }
      return;
    }

    // v0.80：渠道出售二级面板——快速出售库存中的 1 件商品
    if (ui.panel === 'businessSell') {
      const rects = ui._businessSellRects || {};
      for (const [key, rect] of Object.entries(rects)) {
        if (!pointInRect(dx, dy, rect.x, rect.y, rect.w, rect.h)) continue;
        if (key === 'page:prev') { ui.businessSellPage = Math.max(0, (ui.businessSellPage || 0) - 1); return; }
        if (key === 'page:next') { ui.businessSellPage = (ui.businessSellPage || 0) + 1; return; }
        const result = state.sellToChannel(ui.businessSellChannel, key, 1);
        ui.toast = { text: result.msg, remaining: 2.2 };
        return;
      }
      return;
    }

    // 1.5) 左下角系统按钮（v0.8）：屏幕坐标、不随相机移动；优先级高于场景部件
    const shopBtn = ui._systemButtonRects?.shop;
    if (shopBtn && pointInRect(dx, dy, shopBtn.x, shopBtn.y, shopBtn.w, shopBtn.h)) {
      if (!state.isSystemUnlocked('shop')) {
        this._notifyLockedSystem('shop');
        return;
      }
      ui._shopReturnPanel = null;
      ui.shopCategory = 'breeding';
      ui.panel = 'shop';
      return;
    }
    // v0.54：好友入口——异步拉云端好友列表，渲染完成后面板自动刷新
    const friendsBtn = ui._systemButtonRects?.friends;
    if (friendsBtn && pointInRect(dx, dy, friendsBtn.x, friendsBtn.y, friendsBtn.w, friendsBtn.h)) {
      if (!state.isSystemUnlocked('friends')) {
        this._notifyLockedSystem('friends');
        return;
      }
      ui._shopReturnPanel = null;
      ui.panel = 'friends';
      state.refreshFriends();
      return;
    }
    // v0.83 功能建筑：邮报/6 渠道/繁华/成就/图鉴全部由场景建筑进入（左下角不再有对应按钮）。
    // 未解锁建筑照常打开对应面板，由面板内容区呈现锁定态 + N 级解锁（详见 RenderSystem._drawFeatureLockedPanel）。
    const wFeature = this._worldAt(dx, dy);
    for (const rect of Object.values(ui._featureBuildingRects || {})) {
      if (!pointInRect(wFeature.x, wFeature.y, rect.x, rect.y, rect.w, rect.h)) continue;
      ui.featureLocked = rect.unlocked ? null : {
        id: rect.id, kind: rect.kind, name: rect.name, icon: rect.icon,
        unlockLevel: rect.unlockLevel, reason: rect.reason || '',
      };
      ui._shopReturnPanel = null;
      if (rect.kind === 'newspaper') {
        ui.newspaperPage = 0;
        ui.panel = 'newspaper';
        if (ui.featureLocked) return; // 锁定态下不拉邮报数据
        if (!state.isSystemUnlocked('newspaper')) { this._notifyLockedSystem('newspaper'); return; }
        state.refreshNewspaper();
        return;
      }
      if (rect.kind === 'channel') {
        if (!ui.featureLocked) {
          const v = state.getBusinessViews().find(x => x.id === rect.channelId);
          if (!v || !v.available) {
            ui.toast = { text: v?.reason || '渠道暂不可用', remaining: 2 };
            return;
          }
        }
        ui.businessSellChannel = rect.channelId;
        ui.businessSellPage = 0;
        ui.panel = 'businessSell';
        return;
      }
      // 建筑 kind → 面板类型（成就馆用单数命名，面板沿用复数键）
      ui.businessTab = rect.kind === 'achievement' ? 'achievements' : rect.kind;
      ui.businessAchPage = 0;
      ui.businessCodexPage = 0;
      ui.panel = 'business';
      return;
    }

    // v0.78 P0-B：长线障碍点击 → 打开清障面板（世界坐标热区，优先于普通地块）
    const wObs = this._worldAt(dx, dy);
    for (const [obsId, rect] of Object.entries(ui._obstacleRects || {})) {
      if (pointInRect(wObs.x, wObs.y, rect.x, rect.y, rect.w, rect.h)) {
        ui._obstacleId = obsId;
        ui._obstacleView = state.getObstacleView(obsId);
        ui._obstacleSwipeProgress = 0;
        ui.panel = 'obstacle';
        return;
      }
    }

    // 2) 场景部件入口（粮仓/仓库/工坊/饲料厂/养殖舍/订单板）
    // v0.45 统一规则：点击任意普通建筑一律打开其底部操作栏，栏内再点具体操作；
    // 只有住房、订单这两类特殊建筑保留居中弹窗（住房在 2.5 节处理，订单走 orders 面板）。
    // 热区由渲染层注册到 _bottomRects，与绘制位置共用同一配置。
    for (const [btnId, rect] of Object.entries(ui._bottomRects || {})) {
      // 建筑热区是世界坐标：把设计点逆变换到世界后判定，缩放后依然准确
      const w = this._worldAt(dx, dy);
      if (pointInRect(w.x, w.y, rect.x, rect.y, rect.w, rect.h)) {
        // v0.45：养殖舍逐实例键 ranch:<uid> 归一化为 ranch 后再查等级门禁
        const systemKey = btnId.startsWith('ranch:') ? 'ranch' : btnId;
        const systemId = SCENE_SYSTEM_IDS[systemKey];
        if (systemId && !state.isSystemUnlocked(systemId)) {
          this._notifyLockedSystem(systemId);
          return;
        }
        // 订单板：收获守卫期内忽略，防止双击/ghost click 连带误开订单弹窗
        if (systemKey === 'orders' && inHarvestGuard) return;
        // 养殖舍：记住点击的具体建筑对应栏位，底部栏只显示这一栋
        if (systemKey === 'ranch') {
          ui.selectedHabitat = rect.slot ?? ui.selectedHabitat;
          if (ui.panel !== 'ranch') this._focusPenForAction(rect);
        }
        // 点击当前已激活的部件则关闭，否则打开对应底部栏
        ui._shopReturnPanel = null;
        ui.panel = (ui.panel === systemKey) ? null : systemKey;
        return;
      }
    }

    const worldPt = this._worldAt(dx, dy);

    // 2.5) 玩家住房（v0.39）：固定建筑，轻点打开玩家信息面板；不参与长按重摆
    const houseProp = getGameConfig().layout?.sceneProps?.house;
    if (houseProp) {
      const hw = houseProp.w || 150, hh = houseProp.h || 130;
      if (pointInRect(worldPt.x, worldPt.y,
        houseProp.cx - hw / 2, houseProp.cy - hh / 2, hw, hh)) {
        ui.panel = ui.panel === 'player' ? null : 'player';
        return;
      }
    }

    // 3) 玩家放置的装饰/种植块（加工坊与动物舍已在 bottomRects 中处理）
    const placedUid = this._placedBuildingAt(worldPt.x, worldPt.y);
    if (placedUid !== null) {
      const placed = state.placedBuildings.find(b => b.uid === placedUid);
      const name = placed ? (getShopItem(placed.shopId)?.name || '建筑') : '建筑';
      ui.toast = { text: placed?.shopId === 'plot'
        ? '种植块：长按可拖动重新摆放' : `${name}：长按可拖动重新摆放`, remaining: 1.8 };
      return;
    }

    // 4) 农场地块 —— 2.5D 等距菱形命中，投影参数与绘制共用（GDD 9.1 斜俯视）
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const p = isoParams(cfg.iso);
    const idx = hitTileAt(worldPt.x, worldPt.y, state.tiles, p);
    if (idx !== null) {
      const tile = state.tiles[idx];
      if (!tile) return;
      // v0.22：锁地块设定已删除，任何地块点击都正常弹播种/处理面板
      if (tile.state === TILE_STATE.EMPTY) {
        // 收获守卫期内不弹「继续播种」弹窗，双击/ghost click 落回刚收获的空地时不再连带弹出
        if (inHarvestGuard) return;
        ui.selectedTile = idx;
        ui.panel = 'plant';
      } else {
        // 已种植地块（生长中/成熟）：统一弹「农田处理面板」，由面板按钮决定收割/铲除/照料
        ui.selectedTile = idx;
        ui.panel = 'crop';
      }
    }
  }

  /**
   * 拖拽收获开始：起手于成熟地块且无弹窗时进入 pending，越过阈值才真正批量收。
   * 轻点不在此处收获，交给 end 派发为「农田处理面板」。
   * @returns {boolean} 是否进入拖拽待定
   */
  _dragStart(x, y) {
    if (this.ui.panel) return false;
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const w = this._worldAt(x, y);
    const idx = hitTileAt(w.x, w.y, this.state.tiles, isoParams(cfg.iso));
    if (idx === null || this.state.tiles[idx]?.state !== TILE_STATE.READY) return false;

    const d = this._drag;
    d.pending = true;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    d.startX = d.lastX = x;
    d.startY = d.lastY = y;
    return true;
  }

  /**
   * 拖拽移动：先越过阈值确认是拖动，再沿线段插值采样批量收获，避免快速滑动漏掉地块
   */
  _dragMove(x, y) {
    const d = this._drag;
    if (!d.pending && !d.active) return;
    if (d.pending) {
      if (Math.hypot(x - d.startX, y - d.startY) <= PAN_THRESHOLD) return;
      d.pending = false;
      d.active = true;
      this._applyDragHarvest(d.startX, d.startY); // 越过阈值，起点也收掉
    }
    const { lastX, lastY } = d;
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
    const w = this._worldAt(x, y);
    const wx = w.x, wy = w.y;
    const idx = hitTileAt(wx, wy, this.state.tiles, isoParams(cfg.iso));
    if (idx === null || this._drag.visited.has(idx)) return;
    // 先标记再尝试：即便收获失败也不重复尝试该块
    this._drag.visited.add(idx);
    const result = this._harvestAt(wx, wy);
    if (result.ok) {
      this._drag.count++;
      this._harvestGuardUntil = Date.now() + HARVEST_POPUP_GUARD_MS;
    }
  }

  /**
   * 拖拽结束：连收 ≥2 给连击反馈；重置拖拽状态
   */
  _dragEnd() {
    const d = this._drag;
    if (!d.pending && !d.active) return false;
    const committed = d.active;
    if (d.active) {
      const { count } = d;
      if (count >= 2) {
        const center = this.ui._tileCenters?.[4] || { x: 200, y: 228 };
        const sp = this.renderer.worldToDesign(center.x, center.y);
        spawnFloatText(this.ui, sp.x, sp.y, `连收 ×${count}!`, {
          color: '#FFE066', size: 24, life: 1.4, vy: -30,
        });
        this.ui.toast = { text: `一气呵成！连收 ${count} 块`, remaining: 1.6 };
      }
    }
    d.pending = false;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    return committed;
  }

  /* ==================== 拖拽批量种植（空地起手划过即种）==================== */

  /** 设计坐标 → 地块索引（渲染与命中共用相机、缩放与等距参数） */
  _tileIndexAt(x, y) {
    const cfg = getGameConfig();
    const { cols, rows } = cfg.farm;
    const w = this._worldAt(x, y);
    return hitTileAt(w.x, w.y, this.state.tiles, isoParams(cfg.iso));
  }

  /** 命中种子栏中的种子卡片（设计坐标）→ 作物 id，未命中返回 null */
  _plantCardAt(x, y) {
    for (const [cropId, rect] of Object.entries(this.ui._plantRects || {})) {
      if (pointInRect(x, y, rect.x, rect.y, rect.w, rect.h)) return cropId;
    }
    return null;
  }

  /** 命中农田处理面板中的动作按钮（设计坐标）→ 动作 id，未命中返回 null */
  _cropActionAt(x, y) {
    for (const [actionId, rect] of Object.entries(this.ui._cropActionRects || {})) {
      if (pointInRect(x, y, rect.x, rect.y, rect.w, rect.h)) return actionId;
    }
    return null;
  }

  /**
   * 面板动作拖出起手（种子卡片 / 农田处理按钮共用）→ 进入待定。
   * 轻点由 end 派发为「只处理选中地块」；拖动越过阈值后关闭面板并批量执行。
   * @param {string} kind 'plant' 播种 | 'crop' 农田处理
   * @param {string} actionId 作物ID（播种）或动作ID（处理）
   * @param {number} x 起手设计坐标 X
   * @param {number} y 起手设计坐标 Y
   */
  _panelActionStart(kind, actionId, x, y) {
    const d = this._plantDrag;
    d.pending = true;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    d.startX = d.lastX = x;
    d.startY = d.lastY = y;
    d.kind = kind;
    d.actionId = actionId;
    d.seedId = kind === 'plant' ? actionId : null;
    d.noStockNotified = false;
    return true;
  }

  /** 兼容旧调用：从种子卡片起手 */
  _seedDragStart(seedId, x, y) {
    return this._panelActionStart('plant', seedId, x, y);
  }

  /**
   * 拖动移动：先越过阈值确认是「拖动种植」而非轻点，再沿线段插值种过每一块空地
   */
  _plantDragMove(x, y) {
    const d = this._plantDrag;
    if (!d.pending && !d.active) return;
    if (d.pending) {
      if (Math.hypot(x - d.startX, y - d.startY) <= PAN_THRESHOLD) return;
      d.pending = false;
      d.active = true;
      // 确认拖动 = 图标被「拖出来」：关掉面板，露出地块供批量操作
      if (this.ui.panel === 'plant' || this.ui.panel === 'crop') this._closeTopPanel();
      this._applyDragPlant(d.startX, d.startY); // 起点也尝试执行（按钮处通常不在地里）
    }
    const dist = Math.hypot(x - d.lastX, y - d.lastY);
    const step = 14; // 采样间距（设计像素），小于菱形最小尺寸，避免快速滑动漏地块
    const samples = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      this._applyDragPlant(d.lastX + (x - d.lastX) * t, d.lastY + (y - d.lastY) * t);
    }
    d.lastX = x;
    d.lastY = y;
  }

  /** 在单个采样点执行拖出动作（播种 / 农田处理，按 kind 分发） */
  _applyDragPlant(x, y) {
    const d = this._plantDrag;
    const idx = this._tileIndexAt(x, y);
    if (idx === null || d.visited.has(idx)) return;
    d.visited.add(idx); // 先标记，失败也不重复尝试

    if (d.kind === 'crop') {
      // 农田处理：仅对满足条件的地块执行（灰显条件与逻辑同源 canAct）
      if (!this.state.canAct(d.actionId, idx)) return;
      const result = this.state.doAct(d.actionId, idx);
      if (result.ok) {
        d.count++;
        if (d.actionId === 'harvest') this._harvestGuardUntil = Date.now() + HARVEST_POPUP_GUARD_MS;
      }
      return;
    }

    // 播种：仅作用于空地
    const tile = this.state.tiles[idx];
    if (!tile || tile.state !== TILE_STATE.EMPTY) return;
    const result = this.state.plant(idx, d.seedId);
    if (result.ok) {
      d.count++;
    } else if (result.msg.includes('粮仓没有') && !d.noStockNotified) {
      d.noStockNotified = true;
      this.ui.toast = { text: '粮仓没有种粮了，先收获作物再种', remaining: 1.6 };
    }
  }

  /** 拖出结束：批量 ≥2 给反馈；复位状态 */
  _plantDragEnd() {
    const d = this._plantDrag;
    if (d.active && d.count >= 2) {
      const center = this.ui._tileCenters?.[4] || { x: 200, y: 228 };
      const sp = this.renderer.worldToDesign(center.x, center.y);
      const LABEL = {
        harvest: '连收', remove: '连铲', water: '连浇',
        fertilize: '连施', deworm: '连除虫',
      };
      const word = d.kind === 'crop' ? (LABEL[d.actionId] || '连处理') : '连种';
      const color = d.kind === 'crop' ? '#FFE066' : '#9BE870';
      spawnFloatText(this.ui, sp.x, sp.y, `${word} ×${d.count}!`, {
        color, size: 24, life: 1.4, vy: -30,
      });
      this.ui.toast = { text: `一气呵成！${word} ${d.count} 块`, remaining: 1.6 };
    }
    d.pending = false;
    d.active = false;
    d.visited.clear();
    d.count = 0;
    d.kind = 'plant';
    d.actionId = 'wheat';
    d.seedId = 'wheat';
    d.noStockNotified = false;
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
    // 若两次都派发，会出现「关面板→合成点击落到建筑→面板又打开」的假性失效。
    let lastTouchAt = 0;
    let lastEndAt = 0; // v0.37：抑制重复 touchend 被「无起手状态」兜底分支误判为点击
    const GHOST_CLICK_WINDOW = 500; // ms

    // v0.89 真机修复：wx.createCanvas() 返回的对象没有 addEventListener，
    // 而小游戏环境又注入了 window——用 typeof window 判断会误入 DOM 分支直接抛
    // "canvas.addEventListener is not a function"。能力检测必须落在 canvas 本身。
    const hasDomEvents = typeof canvas.addEventListener === 'function';
    this._dispatch = (clientX, clientY) => {
      const p = toDesign(clientX, clientY);
      this.handleTap(p.x, p.y);
    };

    let gesture = null; // { mode:'ui'|'harvest'|'pan', panning, startX, startY, startCamX, startCamY }

    const begin = (clientX, clientY, immediateTap = false) => {
      const p = toDesign(clientX, clientY);
      const cam = this._camera();
      const w = this._worldAt(p.x, p.y);
      // 按压反馈在游戏世界层绘制，因此使用世界坐标
      this.ui._pressed = { x: w.x, y: w.y };

      gesture = {
        mode: 'ui', panning: false, dispatched: false, seedId: null,
        startX: p.x, startY: p.y,
        startCamX: cam.x, startCamY: cam.y,
      };

      // v0.57：好友农场与自己的农场一样可拖动平移浏览；只是自己的长按重摆/拖放/建造仍禁用。
      // 摊位购买弹窗打开时退回普通 UI 点击语义，不在弹窗上拖场景。
      if (this.state.social?.visiting) {
        if (this.ui.panel) {
          if (immediateTap) { this._dispatch(clientX, clientY); gesture.dispatched = true; }
          return;
        }
        gesture.mode = 'pan';
        return;
      }

      // v0.7 优先级 0：放置模式的「取消」胶囊
      const cancelRect = this.ui._placementCancelRect;
      if ((this.ui.placement || this.ui._reposition) && cancelRect
          && pointInRect(p.x, p.y, cancelRect.x, cancelRect.y, cancelRect.w, cancelRect.h)) {
        this._cancelPlacement();
        gesture.dispatched = true;
        return;
      }
      // v0.7 优先级 1：已在放置模式 → 本次按下就是落点（松手提交）
      if (this.ui.placement) {
        gesture.mode = 'place';
        this._updatePlacementGhost(w.x, w.y);
        return;
      }
      // v0.7 优先级 2：商店面板（页签切换 / 卡片拖出）
      // v0.84：商店是「非模态抽屉」——抽屉外的场景照常可拖动浏览；
      // 只有落在抽屉内的起手才走页签/卡片/服务型商品逻辑。
      if (this.ui.panel === 'shop') {
        const mr = this.ui._modalRect;
        const inDrawer = mr && pointInRect(p.x, p.y, mr.x, mr.y, mr.w, mr.h);
        if (!inDrawer) {
          // 抽屉外起手：允许平移背景；轻点由 handleTap 的 outsideModal 关闭商店
          gesture.mode = 'pan';
          return;
        }
        const catId = this._shopCategoryAt(p.x, p.y);
        if (catId) {
          this.ui.shopCategory = catId;
          gesture.dispatched = true;
          return;
        }
        const shopId = this._shopItemAt(p.x, p.y);
        if (shopId) {
          // v0.52：扩建卡片不进拖出模式，抬手仍派发一次点击由 tap 分支执行
          if (getShopItem(shopId)?.effect === 'expand') {
            gesture.mode = 'shopService';
            return;
          }
          gesture.mode = 'shopDrag';
          this._shopDragStart(shopId, p.x, p.y);
          return;
        }
        // 抽屉内空白（标题/边角）：吞掉，避免穿透到场景
        gesture.dispatched = true;
        return;
      }
      if (this.ui.panel) {
        // v0.78 P0-B：清障面板内起手 → 进入滑动清理模式（累计横向距离）
        if (this.ui.panel === 'obstacle') {
          const mr = ui._modalRect;
          if (mr && pointInRect(p.x, p.y, mr.x, mr.y, mr.w, mr.h)) {
            gesture.mode = 'obstacleClear';
            gesture.clearStartX = p.x;
            gesture.clearLastX = p.x;
            gesture.clearTotal = 0;
            return;
          }
        }
        // 种子栏：从种子卡片起手 → 拖出播种（点=单种，拖=连种）
        if (this.ui.panel === 'plant') {
          const seedId = this._plantCardAt(p.x, p.y);
          if (seedId) {
            gesture.mode = 'seedDrag';
            this._panelActionStart('plant', seedId, p.x, p.y);
            return;
          }
        }
        // 农田处理栏：从处理按钮起手 → 拖出批量处理（点=单块，拖=批量）
        if (this.ui.panel === 'crop') {
          const actionId = this._cropActionAt(p.x, p.y);
          if (actionId) {
            gesture.mode = 'seedDrag'; // 复用同一拖出机制
            this._panelActionStart('crop', actionId, p.x, p.y);
            return;
          }
        }
        // v0.46：养殖围栏操作栏 → 从「喂养/收取」卡片拖出到围栏里的动物
        if (this.ui.panel === 'ranch') {
          const actionId = this._habitatActionAt(p.x, p.y);
          if (actionId) {
            gesture.mode = 'habitatDrag';
            this._habitatDragStart(actionId, p.x, p.y);
            return;
          }
        }
        // 其余弹窗期间不拖场景；鼠标沿用「按下即点击」语义（触摸在抬手时派发）
        if (immediateTap) {
          this._dispatch(clientX, clientY);
          gesture.dispatched = true;
        }
        return;
      }
      // v0.8：左下角商店按钮 → 不平移场景、不触发建筑长按；抬手按普通点击派发
      const shopBtn = this.ui._systemButtonRects?.shop;
      if (shopBtn && pointInRect(p.x, p.y, shopBtn.x, shopBtn.y, shopBtn.w, shopBtn.h)) {
        gesture.mode = 'ui';
        return;
      }
      // v0.18 优先级 3：长按任意可移动实体（地块/默认建筑/放置建筑）→ 拖动重新摆放
      const mKey = this._movableAt(w.x, w.y);
      if (mKey !== null) {
        const b = {
          key: mKey,
          uid: mKey.startsWith('p:') ? Number(mKey.slice(2)) : null,
          picked: false, moved: false, startAt: Date.now(),
          // 地块起手仍是「平移/收获」，静止按住 2 秒才切换为重摆；
          // 建筑起手本就不平移，直接进入 building 模式。
          deferred: mKey.startsWith('t:'),
        };
        gesture.building = b;
        this._armLongPress(b, gesture);
        if (!b.deferred) gesture.mode = 'building';
        if (b.deferred && this._dragStart(p.x, p.y)) gesture.mode = 'harvest';
        else if (b.deferred) gesture.mode = 'pan';
        return;
      }
      // 两种互斥手势：成熟地起手=批量收获，其余=平移场景
      // （播种已改为「从种子卡片拖出」，不再有空地起手拖种）
      if (this._dragStart(p.x, p.y)) gesture.mode = 'harvest';
      else gesture.mode = 'pan';
    };

      const move = (clientX, clientY) => {
        const p = toDesign(clientX, clientY);
        if (!gesture) {
          // 放置模式下即使没有按下（鼠标悬停/触摸间歇）也跟随预览
          if (this.ui.placement || this.ui._reposition) {
            const w = this._worldAt(p.x, p.y);
            this._updatePlacementGhost(w.x, w.y);
          }
          return;
        }
        // v0.31：手指一旦移动就不再是「静止长按」，立即收起进度环（定时器语义不变）
        if (gesture.building && !gesture.building.picked
            && Math.hypot(p.x - gesture.startX, p.y - gesture.startY) > PAN_THRESHOLD) {
          this.ui._longPress = null;
        }
        // v0.18：地块起手保留平移/收获语义，静止按住到门槛后切换成重摆。
        // 真机由定时器完成；这里的时间兜底兼容只派发 move 的自动化环境。
        // v0.41：地块也走预备期，门槛用 totalMs（预备期 + 2 秒），与定时器同源。
        const deferred = gesture.building;
        if (deferred?.deferred && !deferred.picked && !gesture.panning
            && Date.now() - deferred.startAt >= (deferred.totalMs ?? LONG_PRESS_MS)) {
          gesture.mode = 'building';
          this._pickMovable(deferred);
        }
      if (gesture.mode === 'harvest') {
        this._dragMove(p.x, p.y);
        return;
      }
      if (gesture.mode === 'seedDrag') {
        this._plantDragMove(p.x, p.y);
        return;
      }
      if (gesture.mode === 'shopDrag') {
        this._shopDragMove(p.x, p.y);
        return;
      }
      if (gesture.mode === 'habitatDrag') {
        this._habitatDragMove(p.x, p.y);
        return;
      }
      // v0.78 P0-B：滑动清理——累计横向位移，达阈值自动扣工具清障
      if (gesture.mode === 'obstacleClear') {
        const view = ui._obstacleView;
        if (!view || !view.canClear) return;
        const dxStep = Math.abs(p.x - gesture.clearLastX);
        gesture.clearLastX = p.x;
        gesture.clearTotal += dxStep;
        // 所需总滑动距离 = 单次阈值 × swipes（大树/大石块需要更多次）
        const needPx = 90 * (view.swipes || 2);
        ui._obstacleSwipeProgress = Math.min(1, gesture.clearTotal / needPx);
        if (gesture.clearTotal >= needPx) {
          const r = state.clearLongTermObstacle(ui._obstacleId);
          ui.toast = { text: r.msg, remaining: 1.8 };
          ui.panel = null;
          ui._obstacleId = null;
          ui._obstacleView = null;
          ui._obstacleSwipeProgress = 0;
          gesture.mode = 'ui';
        }
        return;
      }
      if (gesture.mode === 'place') {
        const w = this._worldAt(p.x, p.y);
        this._updatePlacementGhost(w.x, w.y);
        return;
      }
      if (gesture.mode === 'building') {
        const b = gesture.building;
        const dist = Math.hypot(p.x - gesture.startX, p.y - gesture.startY);
        if (dist > PAN_THRESHOLD) b.moved = true;
        // 定时器负责「按住不动」的拿起；这里保留时间兜底，兼容只派发 move 的自动化环境。
        // v0.41：建筑与地块都按「预备期 + 2 秒进度」门槛。
        const holdMs = b.totalMs ?? LONG_PRESS_MS;
        if (!b.picked && Date.now() - b.startAt >= holdMs) this._pickMovable(b);
        if (b.picked) {
          const w = this._worldAt(p.x, p.y);
          this._updatePlacementGhost(w.x, w.y);
        }
        return;
      }
      if (gesture.mode !== 'pan') return;
      const ddx = p.x - gesture.startX, ddy = p.y - gesture.startY;
      if (!gesture.panning && Math.hypot(ddx, ddy) > PAN_THRESHOLD) gesture.panning = true;
      if (gesture.panning) {
        // 手指向右拖 → 相机左移 → 场景跟着手走（边界由 renderer.setCamera 夹紧）
        // 设计像素位移换算成世界位移（zoom 越大，同样手感的位移越小）
        const z = this.renderer.zoom || 1;
        this.renderer.setCamera(gesture.startCamX - ddx / z, gesture.startCamY - ddy / z);
      }
    };

    const end = (clientX, clientY) => {
      this.ui._pressed = null;
      const now = Date.now();
      if (!gesture) {
        // v0.37：wx + DOM 双源会重复派发 touchend。第二次到达时 gesture 已清空，
        // 原「只有 end 也算点击」的兜底会把它当新点击，长按松手后弹出建筑操作菜单。
        // 正常点击都带 touchstart、走下面的 gesture 分支，不受此抑制窗口影响。
        if (now - lastEndAt < GHOST_CLICK_WINDOW) return;
        lastEndAt = now;
        if (clientX !== null && clientY !== null) this._dispatch(clientX, clientY);
        return;
      }
      const g = gesture;
      gesture = null;
      lastEndAt = now;
      // v0.52：服务型商品（清障扩建）轻点由 tap 分支执行，不走拖出逻辑
      if (g.mode === 'shopService') {
        if (clientX !== null && clientY !== null) this._dispatch(clientX, clientY);
        return;
      }
      // v0.41：进度条一旦出现过，就不算点击——否则长按松手仍会弹出农田/建筑面板。
      // 标记写在 b 上（不是 ui），所以这里先于 _clearLongPress() 读取不受清场影响。
      const suppressTap = g.building?.progressShown === true;
      this._clearLongPress(); // v0.18：任何抬手都取消未到时的长按计时器
      // 地块起手可能是 pan/harvest，静止长按到时后由定时器切成 building
      if (g.building?.picked && g.mode !== 'building') g.mode = 'building';
      if (g.mode === 'shopDrag') {
        // 越过阈值=在落点提交购买；轻点=保留放置模式，等待在场景中点落点
        const p = (clientX !== null && clientY !== null)
          ? toDesign(clientX, clientY) : { x: g.startX, y: g.startY };
        this._shopDragEnd(p.x, p.y);
        return;
      }
      if (g.mode === 'place') {
        // clientX/Y 是屏幕像素；落点必须与渲染共用设计坐标换算，缩放屏上不能直接用原始值
        if (clientX !== null && clientY !== null) {
          const p = toDesign(clientX, clientY);
          this._commitPlacement(p.x, p.y);
        }
        return;
      }
      if (g.mode === 'building') {
        const b = g.building;
        this._clearLongPress();
        if (b.picked) {
          const ghost = this.ui._reposition;
          this.ui._reposition = null;
          if (b.moved && clientX !== null && clientY !== null) {
            const p = toDesign(clientX, clientY);
            const w = this._worldAt(p.x, p.y);
            // 松手点重新吸附一次：touchmove 与 touchend 坐标可能不完全重合。
            // v0.38：地块重摆靠近其他地块才吸附（预览=松手同一落点）；其它建筑按手指落点精确摆放。
            const isPlot = ghost?.kind === 'tile' || !!ghost?.fromPlot
              || getShopItem(ghost?.shopId)?.effect === 'tiles';
            const snap = isPlot && this.state.snapPlotPosition
              ? this.state.snapPlotPosition(w.x, w.y, { key: b.key })
              : { x: w.x, y: w.y, snapped: false };
            const result = this.state.moveByKey(b.key, snap.x, snap.y);
            const snappedPlot = snap.snapped && isPlot;
            this.ui.toast = {
              text: result.ok && snappedPlot ? '耕地已对齐田格' : result.msg,
              remaining: 1.6,
            };
          }
        } else if (!suppressTap && clientX !== null && clientY !== null) {
          this._dispatch(clientX, clientY); // 轻点可移动对象：按类型打开面板/提示
        }
        return;
      }
      if (g.mode === 'harvest') {
        const committed = this._dragEnd();
        // v0.41：未越过阈值且没进过长按进度 → 轻点成熟地，派发点击弹「农田处理面板」
        // 进度条出现过说明是长按意图，松手不再弹面板。
        if (!committed && !suppressTap && clientX !== null && clientY !== null) {
          this._dispatch(clientX, clientY);
        }
        return;
      }
      if (g.mode === 'seedDrag') {
        const committed = this._plantDrag.active;
        this._plantDragEnd();
        // 未越过阈值 → 视作点击种子卡片：只种选中地块并关面板
        // 已连种 → 越过阈值时已关面板，松手直接结束（无常驻播种模式）
        if (!committed && clientX !== null && clientY !== null) this._dispatch(clientX, clientY);
        return;
      }
      if (g.mode === 'habitatDrag') {
        const committed = this._actionDrag.active;
        this._habitatDragEnd();
        // 轻点操作卡 = 对当前围栏全部可执行动物执行；拖出则已在移动中逐只执行
        if (!committed && clientX !== null && clientY !== null) this._dispatch(clientX, clientY);
        return;
      }
      // 平移已发生 / 进过长按进度：抬手只结算位置，绝不派发点击（防止误开面板/弹窗）
      if (g.panning || g.dispatched || suppressTap) return;
      if (clientX !== null && clientY !== null) this._dispatch(clientX, clientY);
    };

    // ---------- 鼠标：成熟地起手=拖拽收获，种子卡片起手=拖出播种，其余拖动=平移 ----------
    if (hasDomEvents && typeof window !== 'undefined') {
      canvas.addEventListener('mousedown', (e) => {
        if (Date.now() - lastTouchAt < GHOST_CLICK_WINDOW) return; // 丢弃触摸合成的点击
        if (e.button === 2) { this._cancelPlacement(); return; }   // 右键取消放置
        if (e.button !== undefined && e.button !== 0) return;      // 仅左键
        begin(e.clientX, e.clientY, true);
      });
      canvas.addEventListener('contextmenu', (e) => {
        if (typeof e.preventDefault === 'function') e.preventDefault();
      });
      canvas.addEventListener('mousemove', (e) => move(e.clientX, e.clientY));
      canvas.addEventListener('mouseup', (e) => end(e.clientX, e.clientY));
      canvas.addEventListener('mouseleave', () => end(null, null)); // 离开画布时收尾，避免手势卡住
    }

    // ---------- 微信触摸：单指=收获/播种/平移；双指=缩放场景（v0.17，v0.49 真机序列加固）----------
    /** 双指缩放状态：{active, startDist, startZoom, prevMid} */
    let pinch = null;
    /** 双指结束后的尾指锁：所有触点抬起前不再派发点击（防幽灵点击） */
    let pinchTailLocked = false;

    /** 取当前两指的设计坐标中点与距离（只用前两指，多余触点忽略） */
    const twoFingerMetrics = (touches) => {
      const a = toDesign(touches[0].clientX, touches[0].clientY);
      const b = toDesign(touches[1].clientX, touches[1].clientY);
      return {
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        dist: Math.hypot(a.x - b.x, a.y - b.y),
      };
    };

    /** 进入双指缩放：中断所有单指手势，避免双指过程中误提交放置/收获/逐只操作 */
    const beginPinch = (touches) => {
      const m = twoFingerMetrics(touches);
      gesture = null;
      pinchTailLocked = false;
      this._clearLongPress(); // v0.18：双指起手取消未到时的长按拿起
      this.ui._pressed = null;
      // v0.49：播种/农田、商店拖出、v0.46 围栏逐只操作三套拖拽状态一起复位。
      // 只关 pending/active 不够——残留的 visited/count 会让下一次拖出直接带旧进度。
      const pd = this._plantDrag;
      pd.pending = false; pd.active = false; pd.visited.clear(); pd.count = 0;
      const sd = this._shopDrag;
      sd.pending = false; sd.active = false; sd.shopId = null;
      const ad = this._actionDrag;
      ad.pending = false; ad.active = false; ad.visited.clear(); ad.count = 0;
      ad.actionId = 'feed'; ad.slot = null;
      this.ui._dragAction = null;
      if (this.ui.placement || this.ui._reposition) this._cancelPlacement();
      pinch = {
        active: true,
        startDist: Math.max(1, m.dist),
        startZoom: this.renderer.zoom || 1,
        prevMid: m.mid,
      };
      this.ui._zoomBadge = {
        text: `${Math.round((this.renderer.zoom || 1) * 100)}%`,
        until: (this.ui.time || 0) + 1.4,
      };
      this.ui.toast = { text: '双指缩放场景', remaining: 0.9 };
    };

    /** 双指移动：先按中点位移平移，再围绕当前中点缩放 */
    const movePinch = (touches) => {
      const m = twoFingerMetrics(touches);
      const cam = this._camera();
      const wPrev = this._worldAt(pinch.prevMid.x, pinch.prevMid.y);
      const wNow = this._worldAt(m.mid.x, m.mid.y);
      this.renderer.setCamera(cam.x + (wPrev.x - wNow.x), cam.y + (wPrev.y - wNow.y));
      this.renderer.setZoom(pinch.startZoom * (m.dist / pinch.startDist), m.mid);
      pinch.prevMid = m.mid;
      this.ui._zoomBadge = {
        text: `${Math.round((this.renderer.zoom || 1) * 100)}%`,
        until: (this.ui.time || 0) + 1.4,
      };
    };

    // 真机用 touches 表示全部触点；部分测试/自动化只给 changedTouches，这里做兼容
    const currentTouches = (e) => Array.from(
      (e.touches && e.touches.length ? e.touches : e.changedTouches) || []
    );

    /**
     * v0.24：触摸事件处理提取为具名函数，供两套绑定源共用。
     * 微信小游戏真机上 wx.createCanvas() 返回的 canvas 对 DOM 触摸事件支持不一致，
     * 官方路径是全局 wx.onTouchStart/Move/End；浏览器预览与自动化仍走 canvas DOM 事件。
     */
    const blockDefault = (e) => {
      if (typeof e.preventDefault === 'function' && e.cancelable !== false) e.preventDefault();
    };

    const onTouchStart = (e) => {
      // 关键修复：所有 touchstart 都阻止默认行为。真机长按 2 秒若不阻止，
      // 系统会弹出「长按菜单/放大镜/文本选择」并派发 touchcancel，
      // finishTouch → end() 会清掉长按定时器，导致「长按后无法挪动建筑」。
      blockDefault(e);
      const touches = currentTouches(e);
      if (touches.length === 1 && pinchTailLocked) pinchTailLocked = false; // 新的一指 = 新手势
      if (touches.length >= 2) {
        beginPinch(touches);
        return;
      }
      const touch = touches[0];
      if (!touch) return;
      begin(touch.clientX, touch.clientY);
    };

    const onTouchMove = (e) => {
      blockDefault(e);
      const touches = currentTouches(e);
      if (touches.length >= 2) {
        if (!pinch?.active) beginPinch(touches);
        movePinch(touches);
        return;
      }
      if (pinch?.active) return; // 抬起一指后不再回落单指手势，避免误点
      if (!gesture) return;
      const touch = touches[0];
      if (!touch) return;
      move(touch.clientX, touch.clientY);
    };

    const finishTouch = (e) => {
      const touches = Array.from(e.touches || []); // 仅统计剩余触点，不用 changedTouches
      lastTouchAt = Date.now();
      blockDefault(e);
      if (pinch?.active) {
        if (touches.length >= 2) {
          beginPinch(touches); // 重新锚定剩余两指，避免跳变
          return;
        }
        pinch = null;
        gesture = null; // 双指结束绝不派发点击
        // v0.49：真机逐指抬起时，最后一根手指的 touchend 会带 changedTouches，
        // 若此时 lock 已清空就会走 end() 兜底派发一次点击（误开面板）。
        pinchTailLocked = true;
        lastEndAt = Date.now();
        return;
      }
      if (pinchTailLocked) {
        lastEndAt = Date.now();
        if (touches.length > 0) return; // 仍有一指按着，继续吞掉移动/抬手
        pinchTailLocked = false;        // 最后一指抬起，锁解除但不派发点击
        return;
      }
      const touch = (e.changedTouches && e.changedTouches[0]) || touches[0];
      if (!touch) return;
      end(touch.clientX, touch.clientY);
    };

    /**
     * v0.28：双绑定 + 手势内锁定单一事件源。
     *
     * 历史问题：v0.24 采用「wx 全局 API 与 canvas DOM 事件二选一」。真机/开发者工具
     * 环境差异大——有的环境注册了 wx.onTouch* 却实际派发 DOM 事件（长按完全收不到
     * 起手），有的两套同时派发（begin/move/end 重复，长按定时器被反复重置）。
     * 现在两套都绑定，并在一次手势内锁定先到的源：
     *   - touchstart：150ms 内的第二次 start 视为另一套源的重复派发，忽略；
     *   - move/end：只接受与本次 start 同源的事件，直到抬手为止。
     * 这样无论环境走哪条路径，每个手势都只被处理一次，长按 2 秒稳定生效。
     */
    let activeTouchSource = null;
    let lastTouchStartAt = 0;
    let lastTouchEndAt = 0;
    const routeTouch = (source, type, e) => {
      if (type === 'touchstart') {
        // v0.49：真机第二根手指是**单独一次** touchstart（e.touches 含 2 指）。
        // 旧逻辑把 150ms 内的所有 start 都当重复源丢弃，导致双指起手丢失、
        // 必须先用单指拖动才触发缩放。这里只对「另一事件源的重复派发」和
        // 「单指重复 start」去重，同一次真实的多指 start 必须放行。
        const multi = !!(e.touches && e.touches.length >= 2);
        const crossSourceDup = activeTouchSource && activeTouchSource !== source
          && Date.now() - lastTouchStartAt < 150;
        const singleDup = activeTouchSource && !multi && Date.now() - lastTouchStartAt < 150;
        if (crossSourceDup || singleDup) return;
        activeTouchSource = source;
        lastTouchStartAt = Date.now();
        onTouchStart(e);
        return;
      }
      if (type === 'touchend' || type === 'touchcancel') {
        // 另一套源紧随其后的重复 end 直接忽略，避免 end() 二次派发点击
        if (activeTouchSource === null && Date.now() - lastTouchEndAt < 150) return;
        lastTouchEndAt = Date.now();
      }
      // 无 activeSource 时仍放行 end/cancel：兼容只派发 touchend 的测试与特殊机型
      if (activeTouchSource && activeTouchSource !== source) return;
      if (type === 'touchmove') { onTouchMove(e); return; }
      activeTouchSource = null;
      finishTouch(e);
    };

    const wxTouch = (typeof wx !== 'undefined' && wx && typeof wx.onTouchStart === 'function')
      ? wx : null;
    if (wxTouch) {
      wxTouch.onTouchStart((e) => routeTouch('wx', 'touchstart', e));
      wxTouch.onTouchMove((e) => routeTouch('wx', 'touchmove', e));
      wxTouch.onTouchEnd((e) => routeTouch('wx', 'touchend', e));
      wxTouch.onTouchCancel((e) => routeTouch('wx', 'touchcancel', e));
    }
    // canvas DOM 事件：浏览器预览、自动化测试、以及 wx API 不派发的环境兜底。
    // 真机/开发者工具的 wx.createCanvas() 无此方法，必须跳过，触摸已由上面的 wx API 接管。
    if (hasDomEvents) {
      canvas.addEventListener('touchstart', (e) => routeTouch('dom', 'touchstart', e));
      canvas.addEventListener('touchmove', (e) => routeTouch('dom', 'touchmove', e));
      canvas.addEventListener('touchend', (e) => routeTouch('dom', 'touchend', e));
      canvas.addEventListener('touchcancel', (e) => routeTouch('dom', 'touchcancel', e));
    }
  }
}

export default InputSystem;
