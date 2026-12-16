/**
 * v0.90 合规标识服务 —— 《健康游戏忠告》全文 + CADPA 官方适龄提示图标
 *
 * 依据：项目资产《新项目启动流程-总览》B-1 强制预埋：
 * - 进入主界面前必须有独立 Loading 界面，界面内常驻《健康游戏忠告》全文与官方适龄提示图标；
 * - 图标一律取自项目资产《适龄提示官方标识》目录的 CADPA 官方原件，不手绘、不自行绘制替代；
 * - 适龄确认弹窗复用同一资源。
 *
 * 本项目适龄等级 8+（休闲模拟经营、非写实、无陌生人社交），对应绿色原件。
 * 包内路径 assets/age-rating/CADPA_8plus.png 由 docs/申报/.../适龄提示官方标识/
 * 的同名原件逐字节复制而来（未裁剪、未调色），packOptions 未排除 assets 目录。
 */

/** 《健康游戏忠告》官方全文（文化部通告，逐字，不得改写） */
export const HEALTH_ADMONITION =
  '健康游戏忠告：抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';

/** 拆行版本，供窄卡片排版（每行一条完整句，语义与全文一致） */
export const HEALTH_ADMONITION_LINES = [
  '抵制不良游戏，拒绝盗版游戏。',
  '注意自我保护，谨防受骗上当。',
  '适度游戏益脑，沉迷游戏伤身。',
  '合理安排时间，享受健康生活。',
];

/** 包内官方图标路径（微信小游戏相对包根，浏览器预览走同源相对路径） */
export const AGE_ICON_SRC = 'assets/age-rating/CADPA_8plus.png';

/** 适龄等级（与 08/11 填报稿、MP 后台 8+ 配置一致） */
export const AGE_RATING = '8+';

/**
 * 游戏内合规入口文案。与 docs/申报/03_微信小程序/03_用户协议.md、
 * 04_隐私政策.md、05_未成年人保护说明.md 同口径，只写当前代码实际做到的事。
 * 长文本按行拆好，渲染层直接逐行绘制，避免窄屏裁切。
 */
export const LEGAL_DOCS = {
  agreement: {
    title: '用户协议',
    lines: [
      '《真心农场》由摩若游戏（广州）有限公司开发运营。',
      '一、账号：首次进入为游客账号；授权微信头像昵称后，',
      '按 OPENID 升级为微信账号，旧游客 uid 保留为 legacyUid。',
      '二、玩法：种植、养殖、加工、订单、好友互访与摊位交易，',
      '所有道具与金币仅限游戏内使用，不存在真实货币交易。',
      '三、付费与广告：当前未接入支付 SDK 与广告 SDK。',
      '四、知识产权：游戏程序、美术与文字内容归运营方所有。',
      '五、未成年人：实名认证与防沉迷由微信平台统一执行，',
      '本游戏不自行收集身份证号等实名信息。',
      '六、联系方式：13826441783 / 277802194@qq.com',
      '完整条款见提审版本的用户协议全文。',
    ],
  },
  privacy: {
    title: '隐私政策',
    lines: [
      '一、OPENID：由 hfLogin 云函数在服务端获取，',
      '客户端不上传、不自行存储实名身份信息。',
      '二、头像昵称：仅在你同意隐私授权后读取，',
      '用于玩家信息展示与微信账号升级；拒绝则保留游客身份。',
      '三、游戏进度：本地存档 + 微信云开发备份，',
      '用于跨设备恢复，按 savedAt 新者胜。',
      '四、好友关系链：仅在开放数据域绘制展示，',
      '主域不读取、不存储好友头像昵称。',
      '五、行为统计：hfAnalytics 仅上报白名单事件，',
      '服务端用 OPENID 覆盖客户端身份，不收集敏感字段。',
      '六、我们未接入第三方 SDK，不收集手机号、位置、',
      '身份证号；查阅、更正、删除请联系 277802194@qq.com。',
    ],
  },
  realname: {
    title: '实名认证与防沉迷',
    lines: [
      '微信小游戏已全量接入腾讯健康系统，实名认证、',
      '未成年人识别与防沉迷时长限制由微信平台统一执行。',
      '本游戏不自行收集姓名、身份证号等实名信息，',
      '也不会在游戏内二次要求填写身份资料。',
      '',
      '如何查询实名状态：',
      '在微信中搜索小程序「腾讯健康系统」→ 实名认证查询；',
      '或在小游戏右上角「…」→ 反馈与投诉 → 实名认证查询。',
      '',
      '未实名账号按平台规则处理；认证为未成年人的账号，',
      '仅可在周五、周六、周日及法定节假日 20:00–21:00 游玩。',
      '游戏内所有道具与订单不涉及真实货币支付。',
    ],
  },
};

/** 三页协议 Tab 顺序（渲染与输入共用） */
export const LEGAL_TABS = ['agreement', 'privacy', 'realname'];

let _icon = null;
let _iconReady = false;
let _iconFailed = false;

function hasWx() {
  return typeof wx !== 'undefined';
}

/**
 * 取得可 drawImage 的官方图标；未加载完成返回 null，主循环下一帧再取。
 * 微信用 wx.createImage（包内路径），浏览器用全局 Image。
 */
export function getAgeIcon() {
  if (_iconReady && _icon) return _icon;
  if (_iconFailed) return null;
  try {
    const img = hasWx() && typeof wx.createImage === 'function'
      ? wx.createImage()
      : (typeof Image !== 'undefined' ? new Image() : null);
    if (!img) { _iconFailed = true; return null; }
    img.onload = () => { _icon = img; _iconReady = true; };
    img.onerror = () => { _iconFailed = true; };
    // 微信小游戏相对包根；浏览器 HTTP 预览（含 wx-shim 注入的 wx）位于 /preview/，
    // 须用站点绝对路径，否则相对路径会被解析成 /preview/assets/… 而 404。
    const inBrowserHttp = typeof location !== 'undefined'
      && typeof location.pathname === 'string'
      && /^https?:$/.test(location.protocol || '');
    img.src = inBrowserHttp ? ('/' + AGE_ICON_SRC) : AGE_ICON_SRC;
    return null; // 首帧尚未就绪，下一帧再取
  } catch (err) {
    _iconFailed = true;
    return null;
  }
}

/** 测试 / 切换等级时重置图标缓存 */
export function reset() {
  _icon = null;
  _iconReady = false;
  _iconFailed = false;
}

export default {
  HEALTH_ADMONITION, HEALTH_ADMONITION_LINES, AGE_ICON_SRC, AGE_RATING,
  LEGAL_DOCS, LEGAL_TABS, getAgeIcon, reset,
};
