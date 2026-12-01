/**
 * v0.82 功能建筑配置（「功能归建筑」铁律的数据源）
 *
 * 背景：用户立规——游戏的功能型内容尽量由场景内建筑承担，左下角系统按钮只保留商店与好友。
 * 因此邮报、6 个非预置出售渠道、繁华、成就、图鉴全部实体化为场景建筑。
 * 已在场景中的「订单板」(orders) 与「玩家摊位」(stall) 继续承担各自渠道，不重复建楼。
 *
 * 纯数据模块：解锁口径由 GameState 派生（渠道复用 getBusinessViews），本表只放坐标与外观。
 * cx/cy 为世界坐标（与 layout.sceneProps 同口径），w/h 为点击热区。
 */

/** 两排各 5 栋，位于初始视野上部空区，避开粮仓/仓库/住房/农田/订单板的既有热区 */
export const FEATURE_BUILDINGS = [
  // ---- 第一排：邮报 + 四个出售渠道 ----
  { id: 'fbPost', short: '邮报', name: '邮报亭', icon: '🗞️', kind: 'newspaper', art: 'kiosk',
    cx: -120, cy: -70, w: 52, h: 58, color: '#B97832', roof: '#8A5223', unlockLevel: 1,
    desc: '农场邮报 · 邻里行情' },
  { id: 'fbPeddler', short: '商贩', name: '商贩车', icon: '🚚', kind: 'channel', channelId: 'peddler', art: 'cart',
    cx: -60, cy: -70, w: 52, h: 58, color: '#C98A3C', roof: '#8B5A2B', unlockLevel: 6,
    desc: '商贩上门 · 高价收购' },
  { id: 'fbMarket', short: '集市', name: '集市棚', icon: '🎪', kind: 'channel', channelId: 'market', art: 'tent',
    cx: 0, cy: -70, w: 52, h: 58, color: '#D08A5A', roof: '#A8514A', unlockLevel: 12,
    desc: '集市日 · 每周溢价展销' },
  { id: 'fbContract', short: '合同', name: '合同台', icon: '📄', kind: 'channel', channelId: 'contract', art: 'desk',
    cx: 60, cy: -70, w: 52, h: 58, color: '#A9B86A', roof: '#6E8B4A', unlockLevel: 26,
    desc: '供货合同 · 每日稳定结算' },
  { id: 'fbAuction', short: '拍卖', name: '拍卖行', icon: '🔨', kind: 'channel', channelId: 'auction', art: 'auction',
    cx: 120, cy: -70, w: 52, h: 58, color: '#B9905C', roof: '#7C5A38', unlockLevel: 35,
    desc: '拍卖行 · 顶级品竞价' },

  // ---- 第二排：两个出售渠道 + 三个成就建筑 ----
  { id: 'fbShelf', short: '货架', name: '自动货架', icon: '🛒', kind: 'channel', channelId: 'autoShelf', art: 'shelf',
    cx: -120, cy: 0, w: 52, h: 58, color: '#8FA9BC', roof: '#5F7C90', unlockLevel: 18,
    desc: '自动货架 · 游客顺手购买' },
  { id: 'fbIndustrial', short: '产业', name: '产业园', icon: '🏭', kind: 'channel', channelId: 'industrialPark', art: 'factory',
    cx: -60, cy: 0, w: 52, h: 58, color: '#A9A69C', roof: '#6F726E', unlockLevel: 48,
    desc: '产业园直通车 · 大宗清仓' },
  { id: 'fbProsperity', short: '繁华', name: '繁华钟楼', icon: '🏆', kind: 'prosperity', art: 'tower',
    cx: 20, cy: 0, w: 52, h: 58, color: '#E0B96A', roof: '#A8781E', unlockLevel: 1,
    desc: '农场繁华度 · 建筑与渠道的总成' },
  { id: 'fbAchievement', short: '成就', name: '成就馆', icon: '🎖️', kind: 'achievement', art: 'hall',
    cx: 150, cy: 0, w: 52, h: 58, color: '#C9A86A', roof: '#8B6B34', unlockLevel: 1,
    desc: '成就殿堂 · 120 项里程碑' },
  { id: 'fbCodex', short: '图鉴', name: '图鉴馆', icon: '📖', kind: 'codex', art: 'library',
    cx: 210, cy: 0, w: 52, h: 58, color: '#9CB58C', roof: '#5F8052', unlockLevel: 1,
    desc: '田间图鉴 · 作物与加工品收集' },
];

export function getFeatureBuildings() { return FEATURE_BUILDINGS; }

export function getFeatureBuilding(id) {
  return FEATURE_BUILDINGS.find(b => b.id === id) || null;
}

/** 某出售渠道对应的场景建筑（订单板/摊位不在本表，返回 null） */
export function getChannelBuilding(channelId) {
  return FEATURE_BUILDINGS.find(b => b.kind === 'channel' && b.channelId === channelId) || null;
}
