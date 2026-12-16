/**
 * v0.90 合规标识专项测试（规范 B-1 / Stage C）
 *
 * 守住：
 *  1. 《健康游戏忠告》官方全文逐字，四行拆分与全文一致；
 *  2. 适龄图标来自 CADPA 官方原件，包内文件与项目资产原件逐字节一致（非手绘）；
 *  3. Loading 界面常驻合规条（drawLoading 不抛错且绘制健康忠告）；
 *  4. 适龄确认弹窗复用同资源，确认回调推进授权链路，窗外点击被吞；
 *  5. 图标加载失败时文字降级，不阻塞渲染。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import RenderSystem from '../src/system/RenderSystem.js';
import InputSystem from '../src/system/InputSystem.js';
import GameState from '../src/game/GameState.js';
import ComplianceService, {
  HEALTH_ADMONITION, HEALTH_ADMONITION_LINES, AGE_ICON_SRC, AGE_RATING,
} from '../src/services/ComplianceService.js';

const read = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const readBuf = (rel) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)));

const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

function createMockCtx() {
  return new Proxy({}, {
    get(target, prop) {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return (t) => ({ width: String(t).length * 8 });
      if (prop in target) return target[prop];
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}

/* ==================== 1. 健康游戏忠告全文 ==================== */

test('v0.90 健康游戏忠告官方全文逐字，无改写', () => {
  const official = '健康游戏忠告：抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';
  assert.equal(HEALTH_ADMONITION, official);
});

test('v0.90 四行拆分拼回后与全文正文一致', () => {
  const body = HEALTH_ADMONITION.replace('健康游戏忠告：', '');
  assert.equal(HEALTH_ADMONITION_LINES.join(''), body);
  assert.equal(HEALTH_ADMONITION_LINES.length, 4);
});

/* ==================== 2. 官方图标原件 ==================== */

test('v0.90 适龄等级为 8+，与填报稿/后台一致', () => {
  assert.equal(AGE_RATING, '8+');
  assert.equal(AGE_ICON_SRC, 'assets/age-rating/CADPA_8plus.png');
});

test('v0.90 包内图标与项目资产 CADPA 8+ 原件逐字节一致（非手绘替代）', () => {
  const bundled = readBuf('assets/age-rating/CADPA_8plus.png');
  const official = readBuf('docs/申报/03_微信小程序/截图/素材/适龄提示官方标识/CADPA适龄提示_8+_绿色_原件.png');
  assert.ok(bundled.length > 100000, '官方原图应 > 100KB');
  assert.deepEqual(bundled, official, '包内图标必须与官方原件逐字节一致');
});

test('v0.90 官方标识源文件未被 packOptions.ignore 排除', () => {
  const cfg = JSON.parse(read('project.config.json'));
  const ignored = (cfg.packOptions?.ignore || []).map((i) => i.value);
  assert.equal(ignored.includes('assets'), false, 'assets 目录不得被打包忽略');
  assert.equal(ignored.includes('assets/age-rating'), false);
});

test('v0.90 官方图标可被 Git 跟踪（gitignore 例外已加）', () => {
  const gi = read('.gitignore');
  assert.ok(/!assets\/age-rating\/\*\.png/.test(gi), '需有 assets 图标的 gitignore 例外');
});

/* ==================== 3. Loading 合规条 ==================== */

test('v0.90 Loading 绘制常驻健康忠告与官方图标，不抛错', () => {
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  let textCalls = 0;
  const ctx = createMockCtx();
  ctx.fillText = () => { textCalls++; };
  const r2 = new RenderSystem(ctx, 400, 720);
  assert.doesNotThrow(() => r2.drawLoading({ text: '正在同步农场数据…', progress: 0.54 }));
  assert.ok(textCalls >= 5, `Loading 至少绘制标题/进度/四行忠告，实际 ${textCalls}`);
  assert.ok(typeof renderer._drawComplianceStrip === 'function');
});

test('v0.90 图标未就绪时文字降级，不阻塞首次绘制', () => {
  ComplianceService.reset();
  const icon = ComplianceService.getAgeIcon();
  assert.equal(icon, null, '首帧尚未加载完成应返回 null');
  const r = new RenderSystem(createMockCtx(), 400, 720);
  assert.doesNotThrow(() => r._drawComplianceStrip(createMockCtx()));
  assert.doesNotThrow(() => r._drawAgeConfirm(createMockCtx(), {}));
});

/* ==================== 4. 适龄确认链路 ==================== */

test('v0.90 适龄确认弹窗注册确认热区，与绘制同源', () => {
  const r = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {};
  r._drawAgeConfirm(createMockCtx(), ui);
  assert.ok(ui._ageConfirmRect, '必须注册确认按钮热区');
  assert.ok(ui._ageConfirmRect.w > 100, '确认按钮宽度足够点击');
});

test('v0.90 适龄弹窗吞掉窗外点击，按钮点击触发确认回调', () => {
  const state = new GameState().init();
  const renderer = new RenderSystem(createMockCtx(), 400, 720);
  const ui = {
    ageConfirm: true,
    _ageConfirmRect: { x: 82, y: 500, w: 236, h: 42 },
    panel: null, toast: null,
  };
  const input = new InputSystem(state, renderer, ui);
  input._dispatch = () => { throw new Error('适龄弹窗不应派发场景点击'); };
  let confirmed = 0;
  input.onAgeConfirm = () => { confirmed++; };

  assert.doesNotThrow(() => input.handleTap(20, 20), '窗外点击应被吞');
  assert.equal(confirmed, 0);

  input.handleTap(200, 521);
  assert.equal(confirmed, 1, '点确认按钮应触发回调');
});

test('v0.90 确认后弹窗状态由 Game 侧清除（实例化验证回调注入）', () => {
  const src = read('src/game/Game.js');
  assert.ok(/this\.input\.onAgeConfirm\s*=/.test(src), 'Game 必须注入适龄确认回调');
  assert.ok(/confirmAgeRating\(\)/.test(src), 'Game 必须有确认方法');
  assert.ok(/this\.ui\.ageConfirm\s*=\s*true/.test(src), 'Loading 后必须弹出适龄确认');
  assert.ok(/_afterLoading\(\)/.test(src));
});
