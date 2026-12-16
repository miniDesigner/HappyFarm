/**
 * 全局配置表（集中式）
 *
 * 所有数值配置在此维护，策划修改本文件的对象字面量即可生效，无需改动逻辑代码。
 * 采用 ES 模块导出，微信小游戏与浏览器预览环境均原生支持，无需 fetch/fs。
 *
 * 数值来源：《真心农场》GDD v0.2 第 5 章数值设计框架（Demo 基线，待调优）。
 * 命名口径：申报名与运行时名称统一为「真心农场」；HappyFarm / 欢乐农场仅为历史内部代号。
 */

/** 游戏全局配置（颜色、农场尺寸、经济初值、动画时长） */
export const GAME = {
  name: '真心农场',
  version: '0.1.0-demo',
  colors: {
    grass: '#8FD14F',
    grassDark: '#6BA838',
    soil: '#8B5A2B',
    soilWet: '#6E4420',
    sky: '#87CEEB',
    panel: '#FFF8E7',
    panelBorder: '#D9A441',
    gold: '#FFC93C',
    text: '#4A3B2A',
    textLight: '#6B5B49',     // 加深：原 #8C7A65 仅 3.90:1，现 6.16:1（WCAG AA 正文达标）
    ready: '#5BD06A',
    // 语义色 token（白字按钮底 / 状态文字，均已实测达 WCAG AA 4.5:1）
    rewardText: '#8A6408',    // 奖励金文字 5.08:1
    successText: '#276B35',   // 达标/满足状态文字 5.66:1
    btnSuccess: '#2E7A3B',    // 成功按钮（交付/继续）白字 5.30:1
    btnWarning: '#A85F00',    // 警告/强调按钮白字 4.88:1
    btnInfo: '#2E6FA8',       // 信息按钮（制作/等级）白字 5.31:1
    btnDisabled: '#7A6A50',   // 禁用态按钮白字 5.24:1
  },
  farm: {
    cols: 3,
    rows: 3,
    initialUnlocked: 4, // v0.27：开局 4 块田字形真实耕地（预置成熟小麦），其余位置留空；新耕地靠商店购买种植块拖入放置
    tileSize: 88,   // 保留：面板/测试基准尺寸（2.5D 下由 iso 参数接管绘制）
    tileGap: 10,
  },
  /**
   * 十一步 Demo 流程配置（GDD v0.60 §12.1）
   * 收割麦子 → 种麦升级(解锁鸡舍/奖励玉米) → 鸡舍 → 小鸡×2 → 饲料厂
   * → 田地(原种植块) → 种玉米 → 玉米制鸡饲料 → 喂鸡 → 收鸡蛋 → 交付 2 鸡蛋订单。
   * buildTime 为 0 表示 Demo 即时落成（只播特效不等待），正式版可配置秒数。
   */
  demo: {
    buildings: {
      plot: {
        id: 'plot', name: '田地', cost: 120, buildTime: 0,
        unlockTiles: 1, desc: '新增 1 块可耕地', color: '#8B5A2B',
      },
      workshop: {
        id: 'workshop', name: '加工坊', cost: 250, buildTime: 0,
        desc: '解锁加工配方与加工订单', color: '#D9A441',
      },
    },
    expandCost: 180,          // v0.22：土地扩建 = 清理农场的树/石障碍，扩大可建造区域（不再解锁耕地）
    maxTiles: 24,             // 田地动态新增耕地的上限（开局 4 + 最多再购买 20 块）
    /**
     * v0.60：十一步 Demo 的唯一数值来源。
     * goal = 累计计数门槛（由 GameState.demo.counters 统计，旧档从 flags 推导）；
     * reward = 该步首次完成时发放的一次性奖励（金币/经验/钻石/道具）。
     * STEP2 的 30 经验把 4 次收割的 4 经验抬到 34，跨过 2 级门槛解锁鸡舍/小鸡；
     * 同一步奖励玉米 ×4，供 STEP7 播种 1 份 + STEP8 制饲料 2 份。
     * 建造支出 40(鸡舍)+40(小鸡×2)+180(饲料厂)+120(田地)=380，开局 500 足够覆盖。
     */
    steps: [
      {
        id: 1, title: '收割麦子',
        text: 'STEP 1 收割麦子：收 4 块成熟麦田',
        goal: { harvestedWheat: 4 },
        reward: { gold: 0, exp: 0, diamonds: 0 },
      },
      {
        id: 2, title: '种植麦子',
        text: 'STEP 2 种麦升级：播种 → 2 级解锁鸡舍 + 玉米',
        goal: { plantedWheat: 1 },
        reward: { gold: 60, exp: 30, diamonds: 0, goods: { corn: 4 } },
      },
      {
        id: 3, title: '购买鸡舍',
        text: 'STEP 3 购买鸡舍：商店养殖建筑页',
        goal: { builtCoop: 1 },
        reward: { gold: 20, exp: 10, diamonds: 1 },
      },
      {
        id: 4, title: '购买小鸡 ×2',
        text: 'STEP 4 购买小鸡 ×2：拖入鸡舍入住',
        goal: { animalHoused: 2 },
        reward: { gold: 20, exp: 10, diamonds: 1 },
      },
      {
        id: 5, title: '购买饲料厂',
        text: 'STEP 5 购买饲料厂：商店生产设施页',
        goal: { builtFeedmill: 1 },
        reward: { gold: 40, exp: 15, diamonds: 1 },
      },
      {
        id: 6, title: '购买田地',
        text: 'STEP 6 购买田地：新增 1 块耕地',
        goal: { builtPlot: 1 },
        reward: { gold: 30, exp: 15, diamonds: 1 },
      },
      {
        id: 7, title: '种植玉米',
        text: 'STEP 7 种植玉米：用奖励玉米播种',
        goal: { plantedCorn: 1 },
        reward: { gold: 20, exp: 20, diamonds: 1 },
      },
      {
        id: 8, title: '制作鸡饲料',
        text: 'STEP 8 玉米制鸡饲料：饲料厂用玉米 ×2',
        goal: { processedCornFeed: 1 },
        reward: { gold: 20, exp: 20, diamonds: 1 },
      },
      {
        id: 9, title: '喂养鸡',
        text: 'STEP 9 喂养鸡：给小鸡喂饲料',
        goal: { fedAnimal: 1 },
        reward: { gold: 20, exp: 20, diamonds: 1 },
      },
      {
        id: 10, title: '收获鸡蛋',
        text: 'STEP 10 收获鸡蛋：收取小鸡产物',
        goal: { collectedAnimal: 1 },
        reward: { gold: 40, exp: 25, diamonds: 1 },
      },
      {
        id: 11, title: '完成订单',
        text: 'STEP 11 完成订单：交付鸡蛋 ×2',
        goal: { eggOrderDone: 1 },
        reward: { gold: 80, exp: 30, diamonds: 2 },
      },
      // v0.64：Demo 向社交方向拓展三步（摩若来信 → 参观摩若 → 摊位买作物）
      // v0.67：种子道具整体移除，STEP14 改为买小麦 + 玉米（买入即可直接当种粮）
      {
        id: 12, title: '摩若来信',
        text: 'STEP 12 查收摩若来信：点「知道了」',
        goal: { moruoMessageRead: 1 },
        reward: { gold: 20, exp: 10, diamonds: 1 },
      },
      {
        id: 13, title: '参观摩若农场',
        text: 'STEP 13 好友 → 摩若 → 参观她的农场',
        goal: { visitedMoruo: 1 },
        reward: { gold: 30, exp: 15, diamonds: 1 },
      },
      {
        id: 14, title: '购买农作物',
        text: 'STEP 14 摩若摊位：买小麦 + 玉米',
        goal: { boughtWheat: 1, boughtCorn: 1 },
        reward: { gold: 50, exp: 25, diamonds: 2 },
      },
    ],
  },
  /**
   * 农场世界尺寸（设计像素），对齐定稿《全场景美术表现图》2000×1200 世界。
   * 坐标系定义：以「初始视口左上角」为原点。定稿图坐标减去 viewOrigin 即为世界坐标，
   * 初始相机 (0,0) 正好框住定稿图 x=667..1067 / y=384..1104 的标注视口（主屋区）。
   * 相机范围：x ∈ [minX, minX+width-400]，y ∈ [minY, minY+height-720]。
   * minX/minY 为负，允许向左/向上探索定稿图的主屋区之外的果园、牧场与湖区。
   */
  world: {
    width: 2000,
    height: 1200,
    viewOriginX: 667,
    viewOriginY: 384,
    minX: -667,
    minY: -384,
    // v0.33：开局视野与玩家当前布局一致。建筑坐标已按同一次截图标定，
    // 相机/缩放必须配套，否则新开局这些建筑会落在屏幕外。
    initialView: { camera: { x: -134, y: -191 }, zoom: 0.96 },
  },
  /**
   * 2.5D 等距投影参数（GDD 9.1「45° 俯视斜角」）
   * 原点已迁至定稿图「核心农田」区（定稿 770,670 → 世界 103,286），
   * 3×3 可交互地块落在初始视口左中部，主屋在其右上方。
   * 渲染与点击命中共用（utils/iso.js），修改此处即可整体缩放/平移场景。
   */
  iso: {
    originX: 110,
    originY: 220,
    halfW: 54,
    halfH: 28,
    depth: 13,
  },
  /**
   * 界面布局坐标（设计分辨率 400×720 基准）
   * 渲染系统（RenderSystem）与命中判定（InputSystem）共用此配置，
   * 避免两处硬编码坐标不同步导致的点击错位/区块重叠问题（D-01 根因）。
   * 垂直分配：顶部栏 10~62 / 农场 70~382 / 工坊 390~482 / 订单 490~642 / 底栏 650~710。
   */
  layout: {
    topBar: { y: 10, h: 52 },
    farm: { startY: 82, padTop: 12, padBottom: 16 },
    workshop: { y: 390, h: 92 },
    orderPreview: { y: 490, h: 152 },
    bottomBar: { y: 650, h: 60 },
    // v0.13：Toast 固定在顶部 HUD 下方（y=104）。原 y=386 会盖住商店拖出落点
    // （常见落点 y≈420），玩家看不到刚放下的建筑；顶部空档不遮挡场景交互。
    toast: { y: 104, w: 240, h: 44 },
    /**
     * 场景化部件（Hay Day 风格）：界面入口散布在农场场景中。
     * cx/cy = 部件视觉中心；w/h = 命中热区（≥44px 触摸友好，D-10）。
     * 渲染与输入共用此配置，避免坐标不同步（D-01 教训）。
     * 注：bottomBar 的命中区由这些部件 id 继续提供（_bottomRects 兼容别名），
     * 底部硬边栏不再绘制。
     */
    // 五步 Demo（GDD v0.4）：预置「仓库 + 订单板」两个入口；
    // v0.77：加工坊不再有固定入口，只能从商店购买拖入场景（placedBuildings）；
    // 牲畜棚同样属阶段三养殖，Demo 不显示。
    // cx/cy 为世界坐标（定稿图坐标 - viewOrigin）；建筑底边锚点 = cy + 16。
    sceneProps: {
      // v0.33：开局默认位置按玩家当前布局标定（截图反推世界坐标）；
      // 旧存档的 propPositions 覆盖优先，不会被这里改写。
      granary: { id: 'granary', cx: 80, cy: 9, w: 88, h: 110 },
      barn: { id: 'inventory', cx: -11, cy: 79, w: 88, h: 110 },
      orderBoard: { id: 'orders', cx: -80, cy: 351, w: 88, h: 110 },
      // v0.54：玩家庄园默认摊位（社交商品出口），固定不可重摆
      // v0.77：按微信开发者工具实机存档坐标设为固定默认位置（189.55, 492.75）；
      // v0.76 曾开放长按重摆，本版已关闭，旧档 propPositions.stall 变为惰性数据。
      stall: { id: 'stall', cx: 189.55, cy: 492.75, w: 88, h: 110 },
      // v0.32 可重摆住房；v0.33 默认锚点随玩家布局调整，w/h 为触摸热区。
      house: { id: 'house', cx: 196, cy: 122, w: 150, h: 130 },
    },
    /**
     * 左下角系统按钮（v0.8）：固定在视口，不随相机移动、不占用场景空间。
     * 商店是建筑/动物的唯一购买入口；热区为设计坐标（屏幕坐标），与渲染共用。
     */
    systemButtons: {
      shop: { id: 'shop', x: 12, y: 608, w: 68, h: 72 },
      // v0.54：好友入口固定在商店右侧，同为屏幕坐标热区
      friends: { id: 'friends', x: 88, y: 608, w: 68, h: 72 },
      // v0.82：邮报/经营已实体化为场景功能建筑，系统按钮只保留商店与好友
    },
  },
  /**
   * 放置规则（v0.7 建造系统重定义）
   * noBuild: 场景硬禁放区（世界坐标；与主屋/道路/水面/核心农田保持距离）
   * longPressMs: 长按已放置建筑进入重新摆放的判定时长
   */
  placement: {
    // v0.18：长按门槛 350ms → 2000ms；防止场景拖动时误拿起建筑。
    // 按住不动到时也会触发（输入层用定时器，不依赖 touchmove）。
    longPressMs: 2000,
    // v0.36：建筑长按前的「静默预备期」。按下后的这 500ms 不显示抓取图标/进度环，
    // 普通点击在预备期内松手就没有长按反馈；撑过预备期才进入 2 秒进度条表现。
    // 仅作用于建筑；种植地块维持起手即进度的原时序（吸附逻辑不变）。
    longPressGuardMs: 500,
    minGap: 64,          // 建筑之间的最小中心距
    roadBand: 20,        // T 字横路禁放带半宽（v0.34 世界坐标 y ≈ 0.5x + 433.5）
    // v0.19：种植地块靠近「其他地块」时的吸附半径（世界像素）。
    // v0.38：以手指落点到候选格中心的距离判定；候选格只在其他地块邻近生成，
    // 远离其他地块时不吸附，按落点自由放置。相邻田格中心距约 61px，72 = 摸到田边就吸。
    tileSnapRadius: 72,
    // 允许吸附的最大格数（严格相对「其他地块」锚点）。
    // v0.38 从 3 收紧到 2：2 覆盖紧邻的 8 个格子（含对角），
    // 3 会吸到约 180px 外，手感像「随便一拖都吸」。超出范围则自由落点。
    tileSnapMaxSteps: 2,
    // v0.18：场景默认建筑中可移动的白名单。
    // v0.32 曾临时开放 orderBoard（订单板）与 house（住房）抓取重摆；
    // v0.35 按用户要求关闭这两项，绘制与热区自动退回固定形态；
    // 若需再次临时开放，把两项加回数组即可。
    // v0.76 曾临时开放 stall（摊位）长按重摆；v0.77 按用户要求关闭，
    // 位置改由 layout.sceneProps.stall 统一标定。若需再次开放，把 stall 加回数组即可。
    // v0.77 同批清理：workshop 固定入口已移除，白名单与禁放占位一并撤销。
    movableSceneProps: ['granary', 'barn'],
    /**
     * v0.22：可清理障碍物。未清理时在 canPlaceAt/canMoveTo 中形成禁放圈；
     * 「土地扩建」付费清理全部障碍后，这些位置即可自由建造。
     * cx/cy 为世界坐标（与地块/建筑同一坐标系），r 为禁放半径，scale 仅影响美术大小。
     */
    // 三处都放在初始视口内（相机 0,0 时世界坐标≈屏幕坐标），避开田块/建筑/道路，
    // 让玩家一眼看到「清理前挡地方、清理后可建造」的对比。
    clearableObstacles: [
      { id: 'obs-tree-1', kind: 'tree', cx: 240, cy: 160, r: 38, scale: 0.85 },
      { id: 'obs-rock-1', kind: 'rock', cx: 160, cy: 120, r: 32, scale: 1.0 },
      { id: 'obs-tree-2', kind: 'tree', cx: 150, cy: 450, r: 38, scale: 0.9 },
    ],
    noBuild: [
      // v0.32：owner 曾用于「移动主屋自身」时豁免自己的禁放圈；v0.35 起住房固定，
      // 该字段保持惰性（禁放圈锁定在初始位置），再次开放抓取时自动恢复随行。
      { x: 196, y: 122, rx: 96, ry: 66, owner: 'house' },   // 主屋（v0.33 随默认布局更新）
      { x: 953, y: -54, rx: 105, ry: 55 },                  // 湖区
    ],
  },
  economy: {
    // 十一步 Demo 启动资金：鸡舍40 + 小鸡×2=40 + 饲料厂180 + 田地120 = 380，开局 500 足够覆盖；
    // 扩建/加工坊属于长线玩法，不再计入 Demo 主线（v0.60 起无出售）。
    initialGold: 500,
    initialDiamonds: 10,
    starterCrops: {}, // v0.27：粮仓开局为空；第一轮种粮来自收割开局田字形的成熟小麦
    granaryCapacity: 60,   // 粮仓上限：只存农作物（按件计，不按品类）
    warehouseCapacity: 40, // 仓库上限：副产品/工具/饲料/材料/加工品合计
    offlineCapHours: 8,
    // v0.10：订单池全部完成/放弃后，隔多少秒整批刷新（真实时间，离线也照常走）
    orderRefreshSeconds: 30,
  },
  // v0.48：加工坊 / 饲料厂共用生产队列配置。初始 3 条，钻石解锁第 4/5 条，最多 5 条。
  production: {
    baseQueueSlots: 3,
    maxQueueSlots: 5,
    queueUnlockDiamonds: [10, 20], // 依次解锁第 4、第 5 条
  },
  /**
   * v0.78 P1：后台统计（轻量埋点）
   * 设计原则：统计永远不能影响游戏——无 wx 云只写内存不联网；enabled=false 完全不记录；
   * 云函数 hfAnalytics 未部署时静默失败，不弹窗、不阻塞、不进存档。
   * 云函数统一入口约定 data.action='track'，data.events=[{event,ts,payload}]。
   */
  analytics: {
    enabled: true,
    useCloud: true,        // 仅 wx 云可用时上传，浏览器预览永远本地模式
    functionName: 'hfAnalytics',
    batchSize: 20,         // 满 20 条立即上传
    flushIntervalMs: 15000, // 未满批次的兜底上报间隔
    maxQueue: 200,         // 队列上限，超出丢最旧，避免长会话无限增长
  },
  /**
   * v0.86 社交 + 云端接入：好友 / 摊位 / 邮报 / 登录 / 埋点统一走云开发。
   * env 留空 = 使用 wx.cloud.DYNAMIC_CURRENT_ENV（微信官方"当前环境"常量，
   * 与 IDE 选中的环境一致，换机器后不会串到硬编码的旧环境）；
   * 正式发布时把云环境 ID 填入此处，客户端 / 云函数 / 申报文档三处保持一致。
   * cloud.enabled=false 时全部降级本地（摩若 + 模拟邮报），游戏照常可玩。
   * 云函数：hfLogin（登录身份） / hfSocial（好友邮报） / hfAnalytics（埋点）。
   */
  social: {
    cloud: {
      enabled: true,
      env: '',            // 留空 = wx.cloud.DYNAMIC_CURRENT_ENV；发布时填正式云环境 ID
      functionName: 'hfSocial',
    },
    dailyBuyLimit: 5,     // 每日从好友摊位购买次数上限（次日重置）
    restockSeconds: 300,  // 本地模拟摊位的补货间隔（秒）
    // v0.59：农场邮报——从云端全服摊位随机整理在售情报，客户端再按玩家等级过滤
    newspaper: {
      count: 40,          // 每次整理条数
      pageSize: 8,        // 弹窗每页展示条数
      action: 'newspaper',
    },
    stall: {
      capacity: 12, // v0.54 旧字段，保留兼容；v0.56 起槽位口径以 slots 为准
      // v0.56：玩家摊位 8 槽，默认解锁 6 槽，第 7/8 槽按下列价格用钻石解锁
      slots: {
        total: 8,
        free: 6,
        unlockDiamonds: [15, 30],
      },
      // v0.54：摩若（系统好友）农场的默认摊位商品，与玩家自己上架的槽位数据分离
      goods: [
        { goodId: 'wheat', price: 5, stock: 6 },
        { goodId: 'egg', price: 10, stock: 4 },
        { goodId: 'bread', price: 24, stock: 3 },
        // v0.67：STEP14 指定在摩若摊位买这两种产出作物（买入即可直接播种）
        { goodId: 'corn', price: 15, stock: 6 },
      ],
    },
    // 固定系统好友：所有玩家都有，云端不可用时仍可完整演示访问与购买
    moruo: {
      id: 'moruo', name: '摩若', avatar: '🌻', level: 3, title: '熟练农场主',
      desc: '系统好友 · 她的摊位每天上新',
      gold: 880,
      farm: { crops: 6, animals: 3, workshops: 1 },
      // v0.64：Demo STEP12 的私信弹窗文案（单一来源，UI 只读不改）
      message: {
        title: '🌻 摩若的来信',
        lines: [
          '欢迎来到我的农场参观～',
          '我的摊位上有你急需要的东西：',
          '新鲜的小麦和玉米都给你留着啦，',
          '点开好友就能来找我，别忘了逛逛摊位！',
        ],
        button: '知道了，这就去',
      },
    },
  },
  animalHabitatSlots: 3,   // 初始动物舍槽位数（阶段三养殖系统）
  animation: {
    harvestPopDuration: 350,
    growWobblePeriod: 1200,
  },
};

/**
 * 作物配置
 * growTime 单位：秒（Demo 为快速验证手感，远短于 GDD 正式数值）
 * stageColors: [幼苗, 成长, 成熟] 三阶段颜色
 */
export const CROPS = {
  wheat: {
    id: 'wheat', name: '小麦', unlockLevel: 1,
    growTime: 12, yield: 2, sellPrice: 3, exp: 1,
    stageColors: ['#A8D06A', '#C9D94F', '#F5C542'],
  },
  carrot: {
    id: 'carrot', name: '胡萝卜', unlockLevel: 1,
    growTime: 25, yield: 2, sellPrice: 8, exp: 2,
    stageColors: ['#A8D06A', '#8FC94A', '#F2862B'],
  },
  // v0.60：STEP2 奖励玉米并解锁鸡舍（2 级），玉米同步下调到 2 级可种，Demo 无需卡到 3 级
  corn: {
    id: 'corn', name: '玉米', unlockLevel: 2,
    growTime: 50, yield: 2, sellPrice: 15, exp: 3,
    stageColors: ['#A8D06A', '#B7D43A', '#FFD84D'],
  },
  // v0.78 P0-A：v0.72 半年内容蓝图落地。基础作物 3→10，每种对应一条加工链，
  // 无孤立作物。growTime 沿用 Demo 快速验证口径（越高级相对越快，避免长线等待）。
  tomato: {
    id: 'tomato', name: '番茄', unlockLevel: 6,
    growTime: 70, yield: 2, sellPrice: 25, exp: 5,
    stageColors: ['#A8D06A', '#7FBF4A', '#E8452B'],
  },
  sugarcane: {
    id: 'sugarcane', name: '甘蔗', unlockLevel: 10,
    growTime: 90, yield: 2, sellPrice: 20, exp: 6,
    stageColors: ['#A8D06A', '#9BC44A', '#C9A24B'],
  },
  cotton: {
    id: 'cotton', name: '棉花', unlockLevel: 14,
    growTime: 110, yield: 2, sellPrice: 30, exp: 7,
    stageColors: ['#A8D06A', '#8FC98A', '#F2F0E6'],
  },
  strawberry: {
    id: 'strawberry', name: '草莓', unlockLevel: 20,
    growTime: 130, yield: 2, sellPrice: 60, exp: 10,
    stageColors: ['#A8D06A', '#7FC25A', '#E23B52'],
  },
  coffee: {
    id: 'coffee', name: '咖啡豆', unlockLevel: 30,
    growTime: 150, yield: 2, sellPrice: 120, exp: 12,
    stageColors: ['#A8D06A', '#7F9F4A', '#6B3F24'],
  },
  grape: {
    id: 'grape', name: '葡萄', unlockLevel: 36,
    growTime: 170, yield: 2, sellPrice: 60, exp: 12,
    stageColors: ['#A8D06A', '#8FC44A', '#8E4FA8'],
  },
  mulberry: {
    id: 'mulberry', name: '桑叶', unlockLevel: 26,
    growTime: 120, yield: 3, sellPrice: 35, exp: 9,
    stageColors: ['#A8D06A', '#6FA83A', '#3F7C32'],
  },
};

/**
 * 工坊配方配置
 * inputs: 原料 { 商品ID: 数量 }；processTime 单位秒
 */
export const RECIPES = {
  bread: {
    id: 'bread', name: '面包', unlockLevel: 2,
    inputs: { wheat: 3 }, output: 'bread', outputAmount: 1,
    processTime: 15, sellPrice: 20, exp: 4, color: '#D9A05B',
  },
  carrotcake: {
    id: 'carrotcake', name: '胡萝卜蛋糕', unlockLevel: 4,
    inputs: { carrot: 2, wheat: 1 }, output: 'carrotcake', outputAmount: 1,
    processTime: 30, sellPrice: 45, exp: 7, color: '#E8923A',
  },
  // ===== v0.78 P0-A：v0.72 十一链加工品（新增 33 个，含现有 2 个共 35 配方）=====
  // 铁律：配方 key = id = output（collectProcess 用产物 ID 反查经验）；每级 2 份下级→1 份本级；
  // 商店固定价，sellPrice 为参考价不参与定价；交叉依赖（婚礼蛋糕/拿铁）强制多链经营。
  // —— 谷物链（教学链，现有 bread 保留原配方，旁路不删）——
  flour: {
    id: 'flour', name: '面粉', unlockLevel: 1,
    inputs: { wheat: 2 }, output: 'flour', outputAmount: 1,
    processTime: 12, sellPrice: 8, exp: 2, color: '#E8D9A8',
  },
  dough: {
    id: 'dough', name: '面团', unlockLevel: 2,
    inputs: { flour: 2 }, output: 'dough', outputAmount: 1,
    processTime: 15, sellPrice: 18, exp: 3, color: '#EBD8B0',
  },
  cake: {
    id: 'cake', name: '蛋糕', unlockLevel: 8,
    inputs: { bread: 2, sugar: 1 }, output: 'cake', outputAmount: 1,
    processTime: 30, sellPrice: 95, exp: 12, color: '#F2B8C6',
  },
  weddingCake: {
    id: 'weddingCake', name: '婚礼蛋糕', unlockLevel: 20,
    inputs: { cake: 2, cream: 1 }, output: 'weddingCake', outputAmount: 1,
    processTime: 45, sellPrice: 240, exp: 25, color: '#F7E6F0',
  },
  // —— 胡萝卜链（现有 carrotcake 保留原配方）——
  carrotJuice: {
    id: 'carrotJuice', name: '胡萝卜汁', unlockLevel: 2,
    inputs: { carrot: 2 }, output: 'carrotJuice', outputAmount: 1,
    processTime: 15, sellPrice: 22, exp: 4, color: '#F2903A',
  },
  carrotPie: {
    id: 'carrotPie', name: '胡萝卜派', unlockLevel: 24,
    inputs: { carrotcake: 2 }, output: 'carrotPie', outputAmount: 1,
    processTime: 30, sellPrice: 130, exp: 15, color: '#D97A24',
  },
  // —— 玉米链 ——
  cornFlour: {
    id: 'cornFlour', name: '玉米粉', unlockLevel: 2,
    inputs: { corn: 2 }, output: 'cornFlour', outputAmount: 1,
    processTime: 15, sellPrice: 38, exp: 5, color: '#EBC75B',
  },
  cornFlakes: {
    id: 'cornFlakes', name: '玉米片', unlockLevel: 8,
    inputs: { cornFlour: 2 }, output: 'cornFlakes', outputAmount: 1,
    processTime: 20, sellPrice: 90, exp: 10, color: '#F0D06A',
  },
  mixedFeed: {
    id: 'mixedFeed', name: '混合饲料', unlockLevel: 18,
    inputs: { cornFlakes: 2 }, output: 'mixedFeed', outputAmount: 1,
    processTime: 25, sellPrice: 200, exp: 16, color: '#C9A84A',
  },
  // —— 番茄链 ——
  tomatoSauce: {
    id: 'tomatoSauce', name: '番茄酱', unlockLevel: 6,
    inputs: { tomato: 2 }, output: 'tomatoSauce', outputAmount: 1,
    processTime: 15, sellPrice: 60, exp: 7, color: '#D8402A',
  },
  pastaSauce: {
    id: 'pastaSauce', name: '意面酱', unlockLevel: 12,
    inputs: { tomatoSauce: 2 }, output: 'pastaSauce', outputAmount: 1,
    processTime: 20, sellPrice: 140, exp: 14, color: '#C0362A',
  },
  pizza: {
    id: 'pizza', name: '披萨', unlockLevel: 30,
    inputs: { pastaSauce: 2 }, output: 'pizza', outputAmount: 1,
    processTime: 30, sellPrice: 330, exp: 22, color: '#E8A83A',
  },
  // —— 甘蔗链 ——
  sugar: {
    id: 'sugar', name: '糖', unlockLevel: 10,
    inputs: { sugarcane: 2 }, output: 'sugar', outputAmount: 1,
    processTime: 15, sellPrice: 48, exp: 6, color: '#F5F0E4',
  },
  syrup: {
    id: 'syrup', name: '糖浆', unlockLevel: 16,
    inputs: { sugar: 2 }, output: 'syrup', outputAmount: 1,
    processTime: 20, sellPrice: 115, exp: 11, color: '#C68A38',
  },
  candy: {
    id: 'candy', name: '糖果', unlockLevel: 28,
    inputs: { syrup: 2 }, output: 'candy', outputAmount: 1,
    processTime: 25, sellPrice: 270, exp: 18, color: '#F28AB0',
  },
  // —— 棉花链 ——
  cottonThread: {
    id: 'cottonThread', name: '棉线', unlockLevel: 14,
    inputs: { cotton: 2 }, output: 'cottonThread', outputAmount: 1,
    processTime: 15, sellPrice: 72, exp: 8, color: '#EDE9DC',
  },
  fabric: {
    id: 'fabric', name: '布料', unlockLevel: 20,
    inputs: { cottonThread: 2 }, output: 'fabric', outputAmount: 1,
    processTime: 20, sellPrice: 170, exp: 14, color: '#DCD8C8',
  },
  clothing: {
    id: 'clothing', name: '服饰', unlockLevel: 34,
    inputs: { fabric: 2 }, output: 'clothing', outputAmount: 1,
    processTime: 30, sellPrice: 400, exp: 24, color: '#7C9BC4',
  },
  // —— 草莓链 ——
  strawberryJam: {
    id: 'strawberryJam', name: '草莓酱', unlockLevel: 20,
    inputs: { strawberry: 2 }, output: 'strawberryJam', outputAmount: 1,
    processTime: 15, sellPrice: 145, exp: 13, color: '#D8324E',
  },
  strawberryCake: {
    id: 'strawberryCake', name: '草莓蛋糕', unlockLevel: 28,
    inputs: { strawberryJam: 2 }, output: 'strawberryCake', outputAmount: 1,
    processTime: 25, sellPrice: 350, exp: 20, color: '#EE8FA8',
  },
  strawberryGift: {
    id: 'strawberryGift', name: '草莓礼盒', unlockLevel: 38,
    inputs: { strawberryCake: 2 }, output: 'strawberryGift', outputAmount: 1,
    processTime: 30, sellPrice: 820, exp: 32, color: '#F4C2D0',
  },
  // —— 咖啡链 ——
  coffeePowder: {
    id: 'coffeePowder', name: '咖啡粉', unlockLevel: 30,
    inputs: { coffee: 2 }, output: 'coffeePowder', outputAmount: 1,
    processTime: 18, sellPrice: 290, exp: 20, color: '#7A4B2A',
  },
  coffeeDrink: {
    id: 'coffeeDrink', name: '咖啡', unlockLevel: 36,
    inputs: { coffeePowder: 2 }, output: 'coffeeDrink', outputAmount: 1,
    processTime: 22, sellPrice: 700, exp: 26, color: '#52301C',
  },
  latte: {
    id: 'latte', name: '拿铁', unlockLevel: 44,
    inputs: { coffeeDrink: 2, cream: 1 }, output: 'latte', outputAmount: 1,
    processTime: 30, sellPrice: 1680, exp: 40, color: '#C8A06A',
  },
  // —— 葡萄链 ——
  grapeJuice: {
    id: 'grapeJuice', name: '葡萄汁', unlockLevel: 36,
    inputs: { grape: 2 }, output: 'grapeJuice', outputAmount: 1,
    processTime: 15, sellPrice: 145, exp: 13, color: '#9B5AB5',
  },
  wine: {
    id: 'wine', name: '葡萄酒', unlockLevel: 42,
    inputs: { grapeJuice: 2 }, output: 'wine', outputAmount: 1,
    processTime: 25, sellPrice: 350, exp: 20, color: '#7A2E42',
  },
  agedWine: {
    id: 'agedWine', name: '陈年酒', unlockLevel: 50,
    inputs: { wine: 2 }, output: 'agedWine', outputAmount: 1,
    processTime: 40, sellPrice: 840, exp: 32, color: '#5A2030',
  },
  // —— 牛奶链（牛奶为现有动物产物）——
  cream: {
    id: 'cream', name: '奶油', unlockLevel: 4,
    inputs: { milk: 2 }, output: 'cream', outputAmount: 1,
    processTime: 15, sellPrice: 36, exp: 6, color: '#F5F0DC',
  },
  cheese: {
    id: 'cheese', name: '奶酪', unlockLevel: 12,
    inputs: { cream: 2 }, output: 'cheese', outputAmount: 1,
    processTime: 25, sellPrice: 90, exp: 11, color: '#F0D060',
  },
  butter: {
    id: 'butter', name: '黄油', unlockLevel: 26,
    inputs: { cheese: 2 }, output: 'butter', outputAmount: 1,
    processTime: 30, sellPrice: 220, exp: 17, color: '#F2D878',
  },
  // —— 羊毛链（羊毛为现有动物产物）——
  yarn: {
    id: 'yarn', name: '毛线', unlockLevel: 5,
    inputs: { wool: 2 }, output: 'yarn', outputAmount: 1,
    processTime: 15, sellPrice: 55, exp: 7, color: '#E8DCC8',
  },
  scarf: {
    id: 'scarf', name: '围巾', unlockLevel: 16,
    inputs: { yarn: 2 }, output: 'scarf', outputAmount: 1,
    processTime: 25, sellPrice: 135, exp: 13, color: '#C46A7A',
  },
  fineFabric: {
    id: 'fineFabric', name: '高级织物', unlockLevel: 32,
    inputs: { scarf: 2 }, output: 'fineFabric', outputAmount: 1,
    processTime: 35, sellPrice: 330, exp: 22, color: '#A0526A',
  },
};

/**
 * 饲料厂配方（与工坊配方分开，饲料厂有独立生产槽）
 * v0.61：废除「基础饲料 / 混合饲料」通用 feed，改为鸡 / 牛 / 羊各自专属饲料；
 * 输入只取农作物（粮仓），产出对应动物饲料（仓库）；动物只吃自己那一种，按 ANIMALS.feedAmount 消耗。
 * 解锁等级与对应动物舍一致（鸡 2 / 牛 4 / 羊 5），ChickenFeed 同时承担 Demo STEP8。
 */
export const FEED_RECIPES = {
  chickenFeed: {
    id: 'chickenFeed', name: '鸡饲料', unlockLevel: 2,
    inputs: { corn: 2 }, output: 'chickenFeed', outputAmount: 4,
    processTime: 12, sellPrice: 5, exp: 5, color: '#D9B44A',
  },
  cowFeed: {
    id: 'cowFeed', name: '牛饲料', unlockLevel: 4,
    inputs: { carrot: 2, corn: 1 }, output: 'cowFeed', outputAmount: 4,
    processTime: 18, sellPrice: 14, exp: 6, color: '#7CA65A',
  },
  sheepFeed: {
    id: 'sheepFeed', name: '羊饲料', unlockLevel: 5,
    inputs: { wheat: 2, carrot: 2 }, output: 'sheepFeed', outputAmount: 4,
    processTime: 20, sellPrice: 22, exp: 8, color: '#A8B86A',
  },
  // v0.80：蜜蜂吃糖浆、蚕吃桑叶（设计 §3.1 桑叶→养蚕），均为可生产原料，不新增通用饲料。
  beeFeed: {
    id: 'beeFeed', name: "蜜蜂饲料", unlockLevel: 18,
    inputs: { syrup: 2, wheat: 1 }, output: 'beeFeed', outputAmount: 4,
    processTime: 24, sellPrice: 48, exp: 12, color: '#E8B84B',
  },
  silkwormFeed: {
    id: 'silkwormFeed', name: '蚕饲料', unlockLevel: 26,
    inputs: { mulberry: 3 }, output: 'silkwormFeed', outputAmount: 4,
    processTime: 28, sellPrice: 42, exp: 14, color: '#8FBF5A',
  },
};

/**
 * 动物舍配置（阶段三养殖系统，GDD 4.3）
 * v0.61：喂养改为消耗饲料厂产出的对应动物饲料（feedGood）；feedAmount = 每次喂养消耗的份数。
 * v0.46：capacity = 单栋围栏可容纳的同类动物数（鸡舍 7）；restTime = 收蛋后趴窝秒数。
 * feedCost 保留为旧档/外部兼容字段（已不再扣金币）；product: 产物商品ID；produceTime: 生产时长（秒）。
 * 动物按 GDD 表缩放为 Demo 时长（便于快速验证闭环）。
 */
export const ANIMALS = {
  chicken: {
    id: 'chicken', name: '鸡舍', animal: '小鸡', shopId: 'chick', unlockLevel: 2,
    buildCost: 40, feedCost: 2, feedAmount: 1, feedGood: 'chickenFeed', product: 'egg', productName: '鸡蛋',
    produceTime: 18, yield: 2, sellPrice: 6, exp: 3, capacity: 7, restTime: 6,
    color: '#FFF3D6', accent: '#F4A93B',
  },
  cow: {
    id: 'cow', name: '牛棚', animal: '奶牛', shopId: 'calf', unlockLevel: 4,
    buildCost: 90, feedCost: 5, feedAmount: 2, feedGood: 'cowFeed', product: 'milk', productName: '牛奶',
    produceTime: 35, yield: 2, sellPrice: 14, exp: 6, capacity: 4, restTime: 8,
    color: '#F5F5F0', accent: '#8C7A65',
  },
  sheep: {
    id: 'sheep', name: '羊圈', animal: '绵羊', shopId: 'lamb', unlockLevel: 5,
    buildCost: 150, feedCost: 8, feedAmount: 3, feedGood: 'sheepFeed', product: 'wool', productName: '羊毛',
    produceTime: 50, yield: 2, sellPrice: 22, exp: 9, capacity: 4, restTime: 10,
    color: '#FFFDF5', accent: '#D9C9A8',
  },
  // v0.80：v0.72 §3.2 动物原料补齐。蜜蜂 Lv18 产蜂蜜、蚕 Lv26 产蚕丝，
  // 两者分别进入高级食品订单与织物订单，避免「解锁了却无变现出口」。
  bee: {
    id: 'bee', name: '蜂箱', animal: '蜜蜂', shopId: 'bee', unlockLevel: 18,
    buildCost: 300, feedCost: 12, feedAmount: 2, feedGood: 'beeFeed', product: 'honey', productName: '蜂蜜',
    produceTime: 65, yield: 2, sellPrice: 95, exp: 15, capacity: 4, restTime: 12,
    color: '#F5D06A', accent: '#C98A28',
  },
  silkworm: {
    id: 'silkworm', name: '蚕房', animal: '蚕', shopId: 'silkworm', unlockLevel: 26,
    buildCost: 500, feedCost: 18, feedAmount: 2, feedGood: 'silkwormFeed', product: 'silk', productName: '蚕丝',
    produceTime: 80, yield: 2, sellPrice: 160, exp: 20, capacity: 4, restTime: 14,
    color: '#F2F0E2', accent: '#9B8A5A',
  },
};

/**
 * 道具类型（GDD v0.6 §4.10）
 * store: 'granary' 农作物进粮仓，其余全部进仓库；两类存储各自独立计算容量上限。
 */
export const ITEM_TYPES = {
  crop: { id: 'crop', name: '农作物', store: 'granary', desc: '种植生产出来的道具' },
  byproduct: { id: 'byproduct', name: '副产品', store: 'warehouse', desc: '畜牧业可重复生产出来的道具' },
  tool: { id: 'tool', name: '工具', store: 'warehouse', desc: '可以用来扩充地块等道具' },
  feed: { id: 'feed', name: '饲料', store: 'warehouse', desc: '专门用来喂养动物的专属饲料（v0.61 起分为鸡/牛/羊三种）' },
  material: { id: 'material', name: '材料', store: 'warehouse', desc: '用来升级建筑的道具' },
  product: { id: 'product', name: '加工品', store: 'warehouse', desc: '建筑使用其他道具生产出来没有其他特殊作用的产品' },
};

// v0.67：种子道具类型与 SEEDS 映射已整体移除。所有作物种植只消耗粮仓里的同名收获物。

/**
 * 商店分页（v0.13 GDD §4.3）：四类，顺序即底部抽屉的页签顺序。
 * 养殖建筑=耕地类；动物=鸡舍/牛棚/羊圈，从养殖建筑中独立出来；
 * 系统默认建筑（粮仓/仓库/订单板）由游戏预置，不进入分类与商店。
 */
export const BUILDING_CATEGORIES = {
  breeding: { id: 'breeding', name: '养殖建筑', icon: '🌱', desc: '田地、鸡舍、牛棚、羊圈等养殖设施', color: '#5BA838' },
  production: { id: 'production', name: '生产设施', icon: '🏭', desc: '加工坊等把原料变成产品的设施', color: '#C0563F' },
  animals: { id: 'animals', name: '动物', icon: '🐔', desc: '小鸡、奶牛、绵羊，需拖到对应养殖建筑入住', color: '#D98A3D' },
  decoration: { id: 'decoration', name: '装饰', icon: '🌸', desc: '花坛、景观树等纯外观装点', color: '#E0809A' },
};

/**
 * 商店条目（v0.7 GDD §4.3 / §4.11，v0.21 拆分养殖建筑与动物）
 * 所有玩家可获得的建筑与动物都必须经由此表购买，购买后拖入场景放置才真正落地扣费。
 * effect: tiles=新增耕地 | workshop=解锁加工 | shelter=养殖建筑(占空栏位) | animal=直接动物(拖到对应建筑入住) | none=纯装饰
 * art: 场景绘制变体，与 sceneArt 的 drawArt* 函数一一对应。
 */
export const SHOP_ITEMS = {
  plot: {
    // v0.60：显示名由「种植块」改为「田地」，内部 id 保留以兼容旧存档
    id: 'plot', name: '田地', category: 'breeding', cost: 120, unlockLevel: 1,
    art: 'plot', effect: 'tiles', unlockTiles: 1,
    desc: '新增 1 块可耕地 · 养殖建筑',
  },
  chicken: {
    id: 'chicken', name: '鸡舍', category: 'breeding', cost: 40, unlockLevel: 2,
    art: 'livestock', effect: 'shelter', shelterFor: 'chicken',
    desc: '围栏可容纳 7 只小鸡 · 养殖建筑',
  },
  cow: {
    id: 'cow', name: '牛棚', category: 'breeding', cost: 90, unlockLevel: 4,
    art: 'livestock', effect: 'shelter', shelterFor: 'cow',
    desc: '围栏可容纳 4 头奶牛 · 养殖建筑',
  },
  sheep: {
    id: 'sheep', name: '羊圈', category: 'breeding', cost: 150, unlockLevel: 5,
    art: 'livestock', effect: 'shelter', shelterFor: 'sheep',
    desc: '围栏可容纳 4 只绵羊 · 养殖建筑',
  },
  // v0.21：动物分页卖「直接动物」，必须拖到对应养殖建筑上才成交入住
  chick: {
    id: 'chick', name: '小鸡', category: 'animals', cost: 20, unlockLevel: 2,
    art: 'animal', icon: '🐤', effect: 'animal', animalId: 'chicken',
    desc: '拖到鸡舍围栏入住（最多 7 只） · 动物',
  },
  calf: {
    id: 'calf', name: '奶牛', category: 'animals', cost: 50, unlockLevel: 4,
    art: 'animal', icon: '🐄', effect: 'animal', animalId: 'cow',
    desc: '拖到牛棚入住 · 动物',
  },
  lamb: {
    id: 'lamb', name: '绵羊', category: 'animals', cost: 70, unlockLevel: 5,
    art: 'animal', icon: '🐑', effect: 'animal', animalId: 'sheep',
    desc: '拖到羊圈入住 · 动物',
  },
  workshop: {
    id: 'workshop', name: '加工坊', category: 'production', cost: 250, unlockLevel: 1,
    art: 'workshop', effect: 'workshop',
    desc: '解锁加工配方与加工订单 · 生产设施',
  },
  // v0.52：清障扩建的可达入口（此前只有死面板能触发，Demo STEP3 实机不可完成）。
  // effect='expand' 不落地实体：点击后直接执行 expandLand()，扣款清障。
  expand: {
    id: 'expand', name: '清障扩建', category: 'production', cost: 180, unlockLevel: 1,
    art: 'none', icon: '🪵', effect: 'expand',
    desc: '清理 3 处树石解锁建造 · 生产设施',
  },
  // 饲料厂用农作物制对应动物饲料，喂养动物消耗专属饲料，闭合「种植→加工→养殖→订单」循环
  feedmill: {
    id: 'feedmill', name: '饲料厂', category: 'production', cost: 180, unlockLevel: 1,
    art: 'feedmill', icon: '🌾', effect: 'feedmill',
    desc: '农作物加工成饲料 · 生产设施',
  },
  flowerbed: {
    id: 'flowerbed', name: '花坛', category: 'decoration', cost: 30, unlockLevel: 1,
    art: 'flowerbed', effect: 'none', desc: '装点农场 · 装饰',
  },
  tree: {
    id: 'tree', name: '景观树', category: 'decoration', cost: 45, unlockLevel: 1,
    art: 'tree', effect: 'none', desc: '绿树成荫 · 装饰',
  },
  bush: {
    id: 'bush', name: '灌木丛', category: 'decoration', cost: 20, unlockLevel: 1,
    art: 'bush', effect: 'none', desc: '点缀角落 · 装饰',
  },
  // ===== v0.80：v0.72 §4.2 固定价表剩余条目 =====
  // 铁律：单价一经写入永不随等级/持有量变化；高级设施只解锁出售渠道，不产出新配方。
  apiary: {
    id: 'apiary', name: '蜂箱', category: 'breeding', cost: 300, unlockLevel: 18,
    art: 'livestock', effect: 'shelter', shelterFor: 'bee',
    desc: '围栏可容纳 4 只蜜蜂 · 养殖建筑',
  },
  silkwormHouse: {
    id: 'silkwormHouse', name: '蚕房', category: 'breeding', cost: 500, unlockLevel: 26,
    art: 'livestock', effect: 'shelter', shelterFor: 'silkworm',
    desc: '围栏可容纳 4 只蚕 · 养殖建筑',
  },
  bee: {
    id: 'bee', name: '蜜蜂', category: 'animals', cost: 300, unlockLevel: 18,
    art: 'animal', icon: '🐝', effect: 'animal', animalId: 'bee',
    desc: '拖到蜂箱入住 · 动物',
  },
  silkworm: {
    id: 'silkworm', name: '蚕', category: 'animals', cost: 500, unlockLevel: 26,
    art: 'animal', icon: '🐛', effect: 'animal', animalId: 'silkworm',
    desc: '拖到蚕房入住 · 动物',
  },
  wineWorkshop: {
    id: 'wineWorkshop', name: '酒坊', category: 'production', cost: 500, unlockLevel: 18,
    art: 'workshop', effect: 'none', desc: '葡萄/水果加工 · 生产设施',
  },
  weaveWorkshop: {
    id: 'weaveWorkshop', name: '织坊', category: 'production', cost: 700, unlockLevel: 26,
    art: 'workshop', effect: 'none', desc: '棉花/羊毛纺织 · 生产设施',
  },
  woodWorkshop: {
    id: 'woodWorkshop', name: '木坊', category: 'production', cost: 900, unlockLevel: 34,
    art: 'workshop', effect: 'none', desc: '高级品包装与家具 · 生产设施',
  },
  tradeStation: {
    id: 'tradeStation', name: '商贸站', category: 'production', cost: 1200, unlockLevel: 12,
    art: 'workshop', effect: 'none', desc: '解锁商贩上门渠道 · 生产设施',
  },
  auctionHouse: {
    id: 'auctionHouse', name: '拍卖行', category: 'production', cost: 2000, unlockLevel: 35,
    art: 'workshop', effect: 'none', desc: '解锁拍卖渠道 · 生产设施',
  },
  autoShelf: {
    id: 'autoShelf', name: '自动货架', category: 'production', cost: 800, unlockLevel: 18,
    art: 'workshop', effect: 'none', desc: '游客自动购买，被动收入 · 生产设施',
  },
  fountain: {
    id: 'fountain', name: '喷泉', category: 'decoration', cost: 300, unlockLevel: 10,
    art: 'fountain', effect: 'none', desc: '繁华度装饰 · 装饰',
  },
  statue: {
    id: 'statue', name: '雕像', category: 'decoration', cost: 800, unlockLevel: 20,
    art: 'statue', effect: 'none', desc: '繁华度装饰 · 装饰',
  },
  landmark: {
    id: 'landmark', name: '地标建筑', category: 'decoration', cost: 2000, unlockLevel: 35,
    art: 'landmark', effect: 'none', desc: '传奇田园的象征 · 装饰',
  },
};

/**
 * 商品元信息（名称 + 图标 + 颜色 + 类型 + 价值参考），用于仓储、订单与生产队列展示；
 * 道具不可出售，sellPrice 仅作订单奖励定价参考。
 * v0.50：统一补 icon，仓库/粮仓列表、订单需求与生产队列格共用同一套图标口径。
 */
/**
 * v0.56 玩家摊位商品规则：默认单价 / 单价上限 / 单槽最高堆叠数量。
 * v0.58：默认价仅作为面板初始值，总价每次 ±1 金币、所有道具最低均可售 1 金币。
 * 上架时校验：1 ≤ qty ≤ maxStack，1 ≤ 总价 ≤ maxPrice × qty；
 * 未在表内登记的道具按 sellPrice 推导（默认=sellPrice，上限=2×sellPrice，堆叠=10），
 * 保证后续新增道具不需要改状态机即可上架。
 */
export const STALL_ITEMS = {
  wheat: { defaultPrice: 3, maxPrice: 6, maxStack: 20 },
  carrot: { defaultPrice: 8, maxPrice: 16, maxStack: 20 },
  corn: { defaultPrice: 15, maxPrice: 30, maxStack: 15 },
  bread: { defaultPrice: 20, maxPrice: 40, maxStack: 10 },
  carrotcake: { defaultPrice: 45, maxPrice: 90, maxStack: 8 },
  egg: { defaultPrice: 6, maxPrice: 12, maxStack: 20 },
  milk: { defaultPrice: 14, maxPrice: 28, maxStack: 12 },
  wool: { defaultPrice: 22, maxPrice: 44, maxStack: 10 },
  // v0.61：通用饲料拆成三种动物专属饲料，各自定价与堆叠
  chickenFeed: { defaultPrice: 5, maxPrice: 10, maxStack: 20 },
  cowFeed: { defaultPrice: 14, maxPrice: 28, maxStack: 15 },
  sheepFeed: { defaultPrice: 22, maxPrice: 44, maxStack: 10 },
  wood: { defaultPrice: 8, maxPrice: 16, maxStack: 20 },
  land_deed: { defaultPrice: 20, maxPrice: 40, maxStack: 5 },
  // v0.78：新道具按 sellPrice 推导即可上架（getStallItemConfig 有兜底），
  // 这里显式登记高价加工品与工具，避免默认 maxStack=10 对顶级品过小。
  flour: { defaultPrice: 8, maxPrice: 16, maxStack: 20 },
  dough: { defaultPrice: 18, maxPrice: 36, maxStack: 15 },
  cake: { defaultPrice: 95, maxPrice: 190, maxStack: 8 },
  weddingCake: { defaultPrice: 240, maxPrice: 480, maxStack: 5 },
  coffeePowder: { defaultPrice: 290, maxPrice: 580, maxStack: 6 },
  coffeeDrink: { defaultPrice: 700, maxPrice: 1400, maxStack: 5 },
  latte: { defaultPrice: 1680, maxPrice: 3360, maxStack: 3 },
  agedWine: { defaultPrice: 840, maxPrice: 1680, maxStack: 4 },
  strawberryGift: { defaultPrice: 820, maxPrice: 1640, maxStack: 4 },
  clothing: { defaultPrice: 400, maxPrice: 800, maxStack: 6 },
  pizza: { defaultPrice: 330, maxPrice: 660, maxStack: 8 },
  axe: { defaultPrice: 12, maxPrice: 24, maxStack: 10 },
  pickaxe: { defaultPrice: 12, maxPrice: 24, maxStack: 10 },
  shovel: { defaultPrice: 18, maxPrice: 36, maxStack: 10 },
  saw: { defaultPrice: 25, maxPrice: 50, maxStack: 10 },
  dynamite: { defaultPrice: 40, maxPrice: 80, maxStack: 10 },
};

export const GOODS = {
  wheat: { name: '小麦', icon: '🌾', color: '#F5C542', type: 'crop', sellPrice: 3 },
  carrot: { name: '胡萝卜', icon: '🥕', color: '#F2862B', type: 'crop', sellPrice: 8 },
  corn: { name: '玉米', icon: '🌽', color: '#FFD84D', type: 'crop', sellPrice: 15 },
  bread: { name: '面包', icon: '🍞', color: '#D9A05B', type: 'product', sellPrice: 20 },
  carrotcake: { name: '胡萝卜蛋糕', icon: '🍰', color: '#E8923A', type: 'product', sellPrice: 45 },
  egg: { name: '鸡蛋', icon: '🥚', color: '#FFF3D6', type: 'byproduct', sellPrice: 6 },
  milk: { name: '牛奶', icon: '🥛', color: '#EAF2FA', type: 'byproduct', sellPrice: 14 },
  wool: { name: '羊毛', icon: '🧶', color: '#F5EFE2', type: 'byproduct', sellPrice: 22 },
  // v0.61：饲料厂按动物分别产出，type=feed → warehouse（仓库），与副产品/加工品同库
  land_deed: { name: '地契', icon: '📜', color: '#8B5A2B', type: 'tool', sellPrice: 20 },
  chickenFeed: { name: '鸡饲料', icon: '🥣', color: '#D9B44A', type: 'feed', sellPrice: 5 },
  cowFeed: { name: '牛饲料', icon: '🌿', color: '#7CA65A', type: 'feed', sellPrice: 14 },
  sheepFeed: { name: '羊饲料', icon: '🍃', color: '#A8B86A', type: 'feed', sellPrice: 22 },
  wood: { name: '木板', icon: '🪵', color: '#A87842', type: 'material', sellPrice: 8 },
  // ===== v0.78 P0-A/B：10 作物 + 11 链加工品 + 清障工具/升级材料 =====
  // 作物（type=crop → 粮仓）
  tomato: { name: '番茄', icon: '🍅', color: '#E8452B', type: 'crop', sellPrice: 25 },
  sugarcane: { name: '甘蔗', icon: '🎋', color: '#C9A24B', type: 'crop', sellPrice: 20 },
  cotton: { name: '棉花', icon: '☁️', color: '#F2F0E6', type: 'crop', sellPrice: 30 },
  strawberry: { name: '草莓', icon: '🍓', color: '#E23B52', type: 'crop', sellPrice: 60 },
  coffee: { name: '咖啡豆', icon: '☕', color: '#6B3F24', type: 'crop', sellPrice: 120 },
  grape: { name: '葡萄', icon: '🍇', color: '#8E4FA8', type: 'crop', sellPrice: 60 },
  mulberry: { name: '桑叶', icon: '🌿', color: '#3F7C32', type: 'crop', sellPrice: 35 },
  // 加工品（type=product → 仓库）
  flour: { name: '面粉', icon: '🌾', color: '#E8D9A8', type: 'product', sellPrice: 8 },
  dough: { name: '面团', icon: '🥣', color: '#EBD8B0', type: 'product', sellPrice: 18 },
  cake: { name: '蛋糕', icon: '🍰', color: '#F2B8C6', type: 'product', sellPrice: 95 },
  weddingCake: { name: '婚礼蛋糕', icon: '🎂', color: '#F7E6F0', type: 'product', sellPrice: 240 },
  carrotJuice: { name: '胡萝卜汁', icon: '🥤', color: '#F2903A', type: 'product', sellPrice: 22 },
  carrotPie: { name: '胡萝卜派', icon: '🥧', color: '#D97A24', type: 'product', sellPrice: 130 },
  cornFlour: { name: '玉米粉', icon: '🌽', color: '#EBC75B', type: 'product', sellPrice: 38 },
  cornFlakes: { name: '玉米片', icon: '🥣', color: '#F0D06A', type: 'product', sellPrice: 90 },
  mixedFeed: { name: '混合饲料', icon: '🌾', color: '#C9A84A', type: 'product', sellPrice: 200 },
  tomatoSauce: { name: '番茄酱', icon: '🍅', color: '#D8402A', type: 'product', sellPrice: 60 },
  pastaSauce: { name: '意面酱', icon: '🍝', color: '#C0362A', type: 'product', sellPrice: 140 },
  pizza: { name: '披萨', icon: '🍕', color: '#E8A83A', type: 'product', sellPrice: 330 },
  sugar: { name: '糖', icon: '🍬', color: '#F5F0E4', type: 'product', sellPrice: 48 },
  syrup: { name: '糖浆', icon: '🍯', color: '#C68A38', type: 'product', sellPrice: 115 },
  candy: { name: '糖果', icon: '🍭', color: '#F28AB0', type: 'product', sellPrice: 270 },
  cottonThread: { name: '棉线', icon: '🧵', color: '#EDE9DC', type: 'product', sellPrice: 72 },
  fabric: { name: '布料', icon: '🪡', color: '#DCD8C8', type: 'product', sellPrice: 170 },
  clothing: { name: '服饰', icon: '👕', color: '#7C9BC4', type: 'product', sellPrice: 400 },
  strawberryJam: { name: '草莓酱', icon: '🍓', color: '#D8324E', type: 'product', sellPrice: 145 },
  strawberryCake: { name: '草莓蛋糕', icon: '🍰', color: '#EE8FA8', type: 'product', sellPrice: 350 },
  strawberryGift: { name: '草莓礼盒', icon: '🎁', color: '#F4C2D0', type: 'product', sellPrice: 820 },
  coffeePowder: { name: '咖啡粉', icon: '☕', color: '#7A4B2A', type: 'product', sellPrice: 290 },
  coffeeDrink: { name: '咖啡', icon: '☕', color: '#52301C', type: 'product', sellPrice: 700 },
  latte: { name: '拿铁', icon: '🥛', color: '#C8A06A', type: 'product', sellPrice: 1680 },
  grapeJuice: { name: '葡萄汁', icon: '🍇', color: '#9B5AB5', type: 'product', sellPrice: 145 },
  wine: { name: '葡萄酒', icon: '🍷', color: '#7A2E42', type: 'product', sellPrice: 350 },
  agedWine: { name: '陈年酒', icon: '🍾', color: '#5A2030', type: 'product', sellPrice: 840 },
  cream: { name: '奶油', icon: '🥛', color: '#F5F0DC', type: 'product', sellPrice: 36 },
  cheese: { name: '奶酪', icon: '🧀', color: '#F0D060', type: 'product', sellPrice: 90 },
  butter: { name: '黄油', icon: '🧈', color: '#F2D878', type: 'product', sellPrice: 220 },
  yarn: { name: '毛线', icon: '🧶', color: '#E8DCC8', type: 'product', sellPrice: 55 },
  scarf: { name: '围巾', icon: '🧣', color: '#C46A7A', type: 'product', sellPrice: 135 },
  fineFabric: { name: '高级织物', icon: '🪢', color: '#A0526A', type: 'product', sellPrice: 330 },
  // 清障工具（type=tool → 仓库，不可生产，仅高级订单/成就/交易获得）
  axe: { name: '斧头', icon: '🪓', color: '#A87842', type: 'tool', sellPrice: 12 },
  pickaxe: { name: '镐子', icon: '⛏️', color: '#888780', type: 'tool', sellPrice: 12 },
  shovel: { name: '铲子', icon: '🪣', color: '#9B7653', type: 'tool', sellPrice: 18 },
  saw: { name: '锯子', icon: '🪚', color: '#B4B2A9', type: 'tool', sellPrice: 25 },
  dynamite: { name: '炸药', icon: '💥', color: '#D85A30', type: 'tool', sellPrice: 40 },
  // 仓储升级材料（type=material → 仓库）
  sack: { name: '麻袋', icon: '🧺', color: '#C9B478', type: 'material', sellPrice: 10 },
  barrel: { name: '木桶', icon: '🛢️', color: '#A87842', type: 'material', sellPrice: 15 },
  hoop: { name: '铜箍', icon: '⚙️', color: '#BA7517', type: 'material', sellPrice: 20 },
  nail: { name: '铁钉', icon: '📌', color: '#888780', type: 'material', sellPrice: 9 },
  sheet: { name: '铁皮', icon: '🪟', color: '#B4B2A9', type: 'material', sellPrice: 14 },
  canvas: { name: '帆布', icon: '🧵', color: '#C9B478', type: 'material', sellPrice: 18 },
  leather: { name: '皮绳', icon: '🪢', color: '#8B5A2B', type: 'material', sellPrice: 22 },
  // v0.80：蜜蜂/蚕产物与专属饲料（type=byproduct → 仓库，可直接交高级订单/上架）
  honey: { name: '蜂蜜', icon: '🍯', color: '#D9A441', type: 'byproduct', sellPrice: 95 },
  silk: { name: '蚕丝', icon: '🪢', color: '#E8E0C8', type: 'byproduct', sellPrice: 160 },
  beeFeed: { name: '蜜蜂饲料', icon: '🍯', color: '#E8B84B', type: 'feed', sellPrice: 48 },
  silkwormFeed: { name: '蚕饲料', icon: '🌿', color: '#8FBF5A', type: 'feed', sellPrice: 42 },
};

/**
 * 订单配置
 * require: 需求商品 { 商品ID: 数量 }；奖励金币与经验
 */
const BASE_ORDERS = [
  // v0.60：Demo 初始订单固定为鸡蛋 ×2，不参与常规轮转；STEP11 交付后回到普通订单池。
  { id: 'o0', name: '农场蛋品', require: { egg: 2 }, rewardGold: 100, rewardExp: 20, unlockLevel: 1, demoInitial: true },
  { id: 'o1', name: '早餐订单', require: { wheat: 4 }, rewardGold: 30, rewardExp: 8, unlockLevel: 1 },
  // v0.9：一阶订单必须可用玩家已持有的作物完成（去种子化后无 carrot 首种来源）；
  // 移除出售后金币只能来自订单，o2 改为小麦订单以保证 STEP3 加工坊 250 金可负担。
  { id: 'o2', name: '谷物补给', require: { wheat: 6 }, rewardGold: 60, rewardExp: 12, unlockLevel: 1 },
  { id: 'o3', name: '面包房补货', require: { bread: 2 }, rewardGold: 70, rewardExp: 15, unlockLevel: 2 },
  { id: 'o4', name: '丰收拼盘', require: { wheat: 3, corn: 2 }, rewardGold: 90, rewardExp: 20, unlockLevel: 3 },
  { id: 'o5', name: '甜点订单', require: { carrotcake: 2 }, rewardGold: 150, rewardExp: 30, unlockLevel: 4 },
  // v0.44：动物产物进入订单池，喂养消耗饲料后才有金币回流，养殖循环闭合
  { id: 'o6', name: '蛋品批发', require: { egg: 4 }, rewardGold: 80, rewardExp: 16, unlockLevel: 2 },
  // ===== v0.78 P0-A/B：长线高级订单（覆盖 11 链 + 工具/材料投放）=====
  // 高级订单是清障工具与升级材料的主要来源（v0.75 §4.3：约每 1.2 单给 1 件）。
  // reward.goods 由 completeOrder 发放；工具/材料不可生产，只能靠这些订单+交易。
  { id: 'o7', name: '面粉铺货', require: { flour: 4 }, rewardGold: 95, rewardExp: 18, unlockLevel: 3 },
  { id: 'o8', name: '胡萝卜汁', require: { carrotJuice: 4 }, rewardGold: 120, rewardExp: 22, unlockLevel: 4, reward: { goods: { axe: 1 } } },
  { id: 'o9', name: '玉米粉订单', require: { cornFlour: 4 }, rewardGold: 150, rewardExp: 25, unlockLevel: 4, reward: { goods: { pickaxe: 1 } } },
  { id: 'o10', name: '番茄酱批发', require: { tomatoSauce: 4 }, rewardGold: 210, rewardExp: 30, unlockLevel: 6 },
  { id: 'o11', name: '糖厂直供', require: { sugar: 5 }, rewardGold: 240, rewardExp: 32, unlockLevel: 10, reward: { goods: { shovel: 1 } } },
  { id: 'o12', name: '棉线织造', require: { cottonThread: 5 }, rewardGold: 320, rewardExp: 38, unlockLevel: 14 },
  { id: 'o13', name: '奶油订单', require: { cream: 4 }, rewardGold: 180, rewardExp: 28, unlockLevel: 5, reward: { goods: { wood: 2 } } },
  { id: 'o14', name: '毛线收购', require: { yarn: 4 }, rewardGold: 260, rewardExp: 34, unlockLevel: 6, reward: { goods: { nail: 3 } } },
  { id: 'o15', name: '面团备货', require: { dough: 4 }, rewardGold: 160, rewardExp: 26, unlockLevel: 5 },
  { id: 'o16', name: '蛋糕订单', require: { cake: 3 }, rewardGold: 380, rewardExp: 45, unlockLevel: 8, reward: { goods: { axe: 2, sack: 1 } } },
  { id: 'o17', name: '玉米片批发', require: { cornFlakes: 4 }, rewardGold: 420, rewardExp: 48, unlockLevel: 8 },
  { id: 'o18', name: '意面酱订单', require: { pastaSauce: 4 }, rewardGold: 520, rewardExp: 55, unlockLevel: 12, reward: { goods: { saw: 1 } } },
  { id: 'o19', name: '糖浆供应', require: { syrup: 4 }, rewardGold: 560, rewardExp: 58, unlockLevel: 16 },
  { id: 'o20', name: '布料织造', require: { fabric: 4 }, rewardGold: 680, rewardExp: 65, unlockLevel: 20, reward: { goods: { barrel: 2 } } },
  { id: 'o21', name: '奶酪订单', require: { cheese: 4 }, rewardGold: 420, rewardExp: 48, unlockLevel: 12 },
  { id: 'o22', name: '围巾收购', require: { scarf: 4 }, rewardGold: 620, rewardExp: 60, unlockLevel: 16, reward: { goods: { hoop: 1, sheet: 2 } } },
  { id: 'o23', name: '婚礼蛋糕', require: { weddingCake: 2 }, rewardGold: 1400, rewardExp: 110, unlockLevel: 20, reward: { goods: { dynamite: 1 } } },
  { id: 'o24', name: '胡萝卜派', require: { carrotPie: 3 }, rewardGold: 900, rewardExp: 80, unlockLevel: 24, reward: { goods: { canvas: 2 } } },
  { id: 'o25', name: '混合饲料大宗', require: { mixedFeed: 3 }, rewardGold: 1100, rewardExp: 90, unlockLevel: 18 },
  { id: 'o26', name: '披萨订单', require: { pizza: 2 }, rewardGold: 1800, rewardExp: 130, unlockLevel: 30, reward: { goods: { dynamite: 2 } } },
  { id: 'o27', name: '糖果批发', require: { candy: 3 }, rewardGold: 1500, rewardExp: 115, unlockLevel: 28 },
  { id: 'o28', name: '服饰订单', require: { clothing: 2 }, rewardGold: 2200, rewardExp: 150, unlockLevel: 34, reward: { goods: { leather: 2 } } },
  { id: 'o29', name: '草莓礼盒', require: { strawberryGift: 2 }, rewardGold: 3600, rewardExp: 200, unlockLevel: 38 },
  { id: 'o30', name: '拿铁订单', require: { latte: 2 }, rewardGold: 6800, rewardExp: 300, unlockLevel: 44 },
  { id: 'o31', name: '陈年酒大宗', require: { agedWine: 2 }, rewardGold: 3200, rewardExp: 180, unlockLevel: 42, reward: { goods: { land_deed: 1 } } },
  { id: 'o32', name: '黄油批发', require: { butter: 3 }, rewardGold: 1300, rewardExp: 100, unlockLevel: 26 },
  { id: 'o33', name: '高级织物', require: { fineFabric: 2 }, rewardGold: 2000, rewardExp: 140, unlockLevel: 32 },
  { id: 'o34', name: '咖啡粉订单', require: { coffeePowder: 4 }, rewardGold: 2800, rewardExp: 170, unlockLevel: 30 },
  { id: 'o35', name: '葡萄汁批发', require: { grapeJuice: 5 }, rewardGold: 900, rewardExp: 80, unlockLevel: 36 },
];

/**
 * v0.80：订单模板补齐到 120 条（v0.72 §10.2「120 模板轮转 15 次」）。
 * 每行 = [需求道具, 数量, 解锁等级, 奖励道具?, 奖励数量?]；金币/经验由道具参考价与等级推导，
 * 公式集中在此处声明，逻辑代码不写数值。工具/材料奖励继续作为不可生产道具的投放口。
 * 新订单全部 ≥6 级，保证 Demo 与 STEP11 的订单池口径不受影响。
 */
const LONG_ORDER_PLAN = [
  ['tomato', 6, 6], ['carrotJuice', 6, 6, 'axe', 1], ['cornFlour', 6, 6], ['pastaSauce', 4, 6],
  ['sugar', 6, 7], ['cream', 6, 7, 'wood', 2], ['cheese', 5, 7], ['carrotPie', 3, 8],
  ['dough', 8, 8], ['cornFlakes', 6, 8, 'pickaxe', 1], ['tomatoSauce', 8, 9], ['yarn', 6, 9],
  ['syrup', 5, 10], ['candy', 4, 10, 'shovel', 1], ['flour', 10, 11], ['fabric', 3, 11],
  ['fabric', 5, 12], ['butter', 4, 12, 'barrel', 2], ['bread', 12, 13], ['coffeePowder', 5, 14],
  ['cottonThread', 8, 14, 'saw', 1], ['scarf', 5, 15], ['mixedFeed', 4, 15], ['honey', 4, 18],
  ['cake', 4, 18, 'hoop', 1], ['grapeJuice', 8, 18], ['silk', 4, 19], ['wine', 4, 19],
  ['weddingCake', 2, 20, 'dynamite', 1], ['strawberryJam', 6, 20], ['butter', 5, 21, 'sheet', 2],
  ['pizza', 3, 22], ['candy', 6, 22], ['agedWine', 2, 22, 'leather', 2], ['strawberryJam', 6, 23],
  ['strawberryCake', 4, 23], ['fineFabric', 3, 23], ['latte', 1, 24, 'land_deed', 1],
  ['carrotPie', 4, 24], ['clothing', 3, 25], ['coffeeDrink', 4, 26, 'nail', 4],
  ['honey', 6, 26], ['silk', 6, 27], ['strawberryGift', 2, 28], ['agedWine', 3, 28, 'canvas', 2],
  ['wine', 6, 29], ['latte', 2, 29], ['pizza', 4, 30], ['grapeJuice', 10, 31, 'dynamite', 2],
  ['strawberryGift', 3, 32], ['clothing', 4, 32], ['coffeePowder', 8, 33], ['fineFabric', 4, 34],
  ['latte', 2, 35, 'leather', 3], ['honey', 8, 35], ['silk', 8, 36], ['agedWine', 4, 37],
  ['strawberryGift', 4, 38, 'land_deed', 1], ['coffeeDrink', 6, 39], ['weddingCake', 3, 40],
  ['latte', 3, 41, 'dynamite', 3], ['fineFabric', 5, 42], ['strawberryGift', 5, 43],
  ['agedWine', 5, 44], ['coffeeDrink', 8, 45, 'leather', 4], ['latte', 4, 46],
  ['strawberryGift', 6, 47], ['wine', 10, 48, 'land_deed', 2], ['latte', 5, 49],
  ['fineFabric', 6, 50], ['agedWine', 6, 51, 'dynamite', 4], ['strawberryGift', 7, 52],
  ['coffeeDrink', 10, 53], ['latte', 6, 54, 'leather', 5], ['strawberryGift', 8, 55],
  ['agedWine', 8, 56], ['latte', 7, 57, 'land_deed', 2], ['strawberryGift', 9, 58],
  ['weddingCake', 6, 59], ['latte', 8, 60, 'land_deed', 3],
  ['honey', 10, 58], ['silk', 10, 59], ['strawberryGift', 10, 60], ['fineFabric', 8, 60, 'leather', 5],
];
const LONG_ORDERS = LONG_ORDER_PLAN.map(([goodId, qty, unlockLevel, rewardGood, rewardQty], i) => {
  const meta = GOODS[goodId];
  const gold = Math.round((meta?.sellPrice || 10) * qty * 1.6 + unlockLevel * 20);
  const exp = Math.round(10 + unlockLevel * 4);
  const suffix = ['订单', '批发', '精选', '大宗', '特供', '直供'][i % 6];
  return {
    id: `o${BASE_ORDERS.length + i}`, name: `${meta?.name || goodId}${suffix}`,
    require: { [goodId]: qty }, rewardGold: gold, rewardExp: exp, unlockLevel,
    ...(rewardGood ? { reward: { goods: { [rewardGood]: rewardQty || 1 } } } : {}),
  };
});
export const ORDERS = [...BASE_ORDERS, ...LONG_ORDERS];

/**
 * 等级配置（累计经验门槛）
 * v0.78 P0-A：5→60 级，按 v0.72 q=0.991 曲线（docs/calc_refactor_v72c.mjs 验证），
 * 前 5 级门槛原值保留（守卫不破），满级累计 71701 exp / D180。
 */
export const LEVELS = [
  { level: 1, expNeeded: 0, title: '新农夫' },
  { level: 2, expNeeded: 30, title: '见习农场主' },
  { level: 3, expNeeded: 90, title: '熟练农场主' },
  { level: 4, expNeeded: 200, title: '农场达人' },
  { level: 5, expNeeded: 400, title: '田园大师' },
  { level: 6, expNeeded: 640, title: '耕耘者' },
  { level: 7, expNeeded: 919, title: '耕耘者' },
  { level: 8, expNeeded: 1238, title: '耕耘者' },
  { level: 9, expNeeded: 1596, title: '耕耘者' },
  { level: 10, expNeeded: 1994, title: '耕耘者' },
  { level: 11, expNeeded: 2431, title: '耕耘者' },
  { level: 12, expNeeded: 2907, title: '丰收能手' },
  { level: 13, expNeeded: 3423, title: '丰收能手' },
  { level: 14, expNeeded: 3978, title: '丰收能手' },
  { level: 15, expNeeded: 4572, title: '丰收能手' },
  { level: 16, expNeeded: 5205, title: '丰收能手' },
  { level: 17, expNeeded: 5878, title: '丰收能手' },
  { level: 18, expNeeded: 6590, title: '田园匠人' },
  { level: 19, expNeeded: 7341, title: '田园匠人' },
  { level: 20, expNeeded: 8131, title: '田园匠人' },
  { level: 21, expNeeded: 8960, title: '田园匠人' },
  { level: 22, expNeeded: 9828, title: '田园匠人' },
  { level: 23, expNeeded: 10735, title: '田园匠人' },
  { level: 24, expNeeded: 11682, title: '种植行家' },
  { level: 25, expNeeded: 12668, title: '种植行家' },
  { level: 26, expNeeded: 13693, title: '种植行家' },
  { level: 27, expNeeded: 14757, title: '种植行家' },
  { level: 28, expNeeded: 15860, title: '种植行家' },
  { level: 29, expNeeded: 17002, title: '种植行家' },
  { level: 30, expNeeded: 18183, title: '农场管家' },
  { level: 31, expNeeded: 19403, title: '农场管家' },
  { level: 32, expNeeded: 20662, title: '农场管家' },
  { level: 33, expNeeded: 21960, title: '农场管家' },
  { level: 34, expNeeded: 23297, title: '农场管家' },
  { level: 35, expNeeded: 24673, title: '农场管家' },
  { level: 36, expNeeded: 26088, title: '庄园主' },
  { level: 37, expNeeded: 27542, title: '庄园主' },
  { level: 38, expNeeded: 29035, title: '庄园主' },
  { level: 39, expNeeded: 30566, title: '庄园主' },
  { level: 40, expNeeded: 32136, title: '庄园主' },
  { level: 41, expNeeded: 33745, title: '庄园主' },
  { level: 42, expNeeded: 35393, title: '农业专家' },
  { level: 43, expNeeded: 37080, title: '农业专家' },
  { level: 44, expNeeded: 38806, title: '农业专家' },
  { level: 45, expNeeded: 40571, title: '农业专家' },
  { level: 46, expNeeded: 42375, title: '农业专家' },
  { level: 47, expNeeded: 44217, title: '农业专家' },
  { level: 48, expNeeded: 46098, title: '田园领主' },
  { level: 49, expNeeded: 48018, title: '田园领主' },
  { level: 50, expNeeded: 49977, title: '田园领主' },
  { level: 51, expNeeded: 51975, title: '田园领主' },
  { level: 52, expNeeded: 54012, title: '田园领主' },
  { level: 53, expNeeded: 56087, title: '田园领主' },
  { level: 54, expNeeded: 58201, title: '农场大亨' },
  { level: 55, expNeeded: 60354, title: '农场大亨' },
  { level: 56, expNeeded: 62546, title: '农场大亨' },
  { level: 57, expNeeded: 64777, title: '农场大亨' },
  { level: 58, expNeeded: 67046, title: '农场大亨' },
  { level: 59, expNeeded: 69354, title: '农场大亨' },
  { level: 60, expNeeded: 71701, title: '传奇农匠' },
];

/**
 * 统一解锁表（v0.14）：所有「等级开放」只在此声明口径，避免 UI 与逻辑各写一套。
 * - 系统功能：本表声明；未接入的系统先占位，避免后续再改判定口径。
 * - 可购买道具 / 功能建筑：沿用 SHOP_ITEMS.unlockLevel。
 * - 可生产道具：沿用 CROPS / RECIPES / ANIMALS 的 unlockLevel。
 * - 订单：沿用 ORDERS.unlockLevel。
 */
export const UNLOCKS = {
  systems: {
    granary: { id: 'granary', name: '粮仓', level: 1, desc: '查看与存放农作物' },
    warehouse: { id: 'warehouse', name: '仓库', level: 1, desc: '查看与存放道具' },
    orders: { id: 'orders', name: '订单板', level: 1, desc: '交付订单获取金币与经验' },
    shop: { id: 'shop', name: '农场商店', level: 1, desc: '购买建筑与动物' },
    processing: { id: 'processing', name: '加工系统', level: 1, desc: '加工坊产出配方品', requireBuilding: 'workshop' },
    feedmill: { id: 'feedmill', name: '饲料加工', level: 1, desc: '饲料厂把农作物做成饲料', requireBuilding: 'feedmill' },
    ranch: { id: 'ranch', name: '养殖系统', level: 2, desc: '建造动物舍并产出副产品' },
    tasks: { id: 'tasks', name: '任务系统', level: 3, desc: '阶段三开放' },
    friends: { id: 'friends', name: '好友与摊位', level: 1, desc: '访问好友农场、逛摊位买东西' },
    newspaper: { id: 'newspaper', name: '农场邮报', level: 1, desc: '浏览全服摊位情报并前往参观' },
    upgrade: { id: 'upgrade', name: '建筑升级', level: 4, desc: '阶段三开放' },
  },
  labels: {
    system: '系统功能',
    shopItem: '购买道具',
    building: '功能建筑',
    crop: '种植道具',
    recipe: '生产配方',
    feedRecipe: '饲料配方',
    animal: '动物',
    order: '订单',
  },
};
