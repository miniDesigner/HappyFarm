/**
 * 视觉特效数据层（Hay Day 风格反馈）
 *
 * 设计原则：特效状态放在 ui 上（渲染读、循环推进），逻辑层只负责「生成」，
 * 不碰 Canvas。这样 Node 测试可以直接断言粒子数据，无需真实渲染。
 *
 * 粒子类型：
 *   - floatText：上浮淡出的文字（收获 +N、连击 ×N、金币 +N）
 */

/**
 * 生成一个上浮淡出的飘字
 * @param {Object} ui UI 状态（含 fx 数组）
 * @param {number} x 起始设计坐标X
 * @param {number} y 起始设计坐标Y
 * @param {string} text 文本
 * @param {Object} opts { color, size, life, vy, weight, outline }
 */
export function spawnFloatText(ui, x, y, text, opts = {}) {
  if (!ui) return;
  if (!Array.isArray(ui.fx)) ui.fx = [];
  ui.fx.push({
    type: 'text',
    x, y,
    text: String(text),
    color: opts.color || '#FFFFFF',
    size: opts.size || 18,
    weight: opts.weight || 'bold',
    outline: opts.outline !== false, // 深色描边，保证任何背景上可读
    life: opts.life ?? 1.0,          // 剩余秒数
    maxLife: opts.life ?? 1.0,
    vy: opts.vy ?? -42,              // 每秒上升像素（负数向上）
    drift: opts.drift ?? (Math.random() - 0.5) * 12, // 轻微横向漂移
  });
  // 粒子上限，防止长时间游玩堆积
  if (ui.fx.length > 60) ui.fx.splice(0, ui.fx.length - 60);
}

/**
 * 推进所有特效（由主循环每帧调用）
 * @param {Object} ui UI 状态
 * @param {number} dt 距上一帧的秒数
 */
export function updateFx(ui, dt) {
  if (!ui || !Array.isArray(ui.fx)) return;
  for (let i = ui.fx.length - 1; i >= 0; i--) {
    const p = ui.fx[i];
    p.life -= dt;
    p.y += p.vy * dt;
    p.x += (p.drift || 0) * dt;
    if (p.life <= 0) ui.fx.splice(i, 1);
  }
}

/** 清空特效（切场景/重开时用） */
export function clearFx(ui) {
  if (ui) ui.fx = [];
}
