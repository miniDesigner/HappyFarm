/**
 * v0.88 主域 ↔ 开放数据域桥接
 *
 * 平台硬约束（官方文档《开放数据域基础能力》）：
 * - 开放数据域**不能**向主域发送消息；真机上 wx.postMessage 反向调用不存在；
 * - 主域可单向 postMessage 进开放域；
 * - 好友头像 / 昵称 / 关系链数据只能由开放域绘制到 sharedCanvas，主域贴图呈现。
 *
 * 因此本模块只负责：建域、设 sharedCanvas 尺寸、发命令、暴露 canvas 给渲染层。
 * 任何「从开放域拿好友 openid / 昵称回主域」的写法都不要再加回来。
 */

import { DESIGN_W, DESIGN_H } from '../utils/viewport.js';

let _context = null;
let _canvas = null;
let _ready = false;

/** 当前环境是否具备开放数据域能力 */
export function isAvailable() {
  return typeof wx !== 'undefined'
    && typeof wx.getOpenDataContext === 'function';
}

/** 初始化开放域；sharedCanvas 宽高只能在主域设置 */
export function init() {
  if (_ready) return true;
  if (!isAvailable()) return false;
  try {
    _context = wx.getOpenDataContext();
    _canvas = _context?.canvas || null;
    if (_canvas) {
      _canvas.width = DESIGN_W;
      _canvas.height = DESIGN_H;
    }
    _ready = true;
    return true;
  } catch (err) {
    console.warn('[OpenDataBridge] 开放域初始化失败', err);
    _context = null;
    _canvas = null;
    return false;
  }
}

/** 主域 → 开放域单向消息 */
export function send(message) {
  if (!_ready || !_context || typeof _context.postMessage !== 'function') return false;
  try {
    _context.postMessage(message || {});
    return true;
  } catch (err) {
    return false;
  }
}

/** 展示微信好友列表（开放域取关系链数据并绘制） */
export function showFriendsList() {
  return send({ type: 'view', view: 'list' });
}

/** 展示某个微信好友的农场快照 */
export function showFriendFarm(index) {
  return send({ type: 'view', view: 'farm', index: Math.max(0, Number(index) || 0) });
}

/** 重新拉取关系链数据 */
export function refreshFriends() {
  return send({ type: 'refresh' });
}

/** 关闭时让开放域停止绘制，省电 */
export function hide() {
  return send({ type: 'view', view: 'hidden' });
}

/** 渲染层使用的 sharedCanvas（无开放域时 null） */
export function getCanvas() {
  return _canvas;
}

export function isReady() {
  return _ready && !!_canvas;
}

export function reset() {
  _context = null;
  _canvas = null;
  _ready = false;
}

export default {
  isAvailable, init, send, showFriendsList, showFriendFarm,
  refreshFriends, hide, getCanvas, isReady, reset,
};
