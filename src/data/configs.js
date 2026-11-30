/**
 * 全局配置表（集中式）
 *
 * 所有数值配置在此维护，策划修改本文件的对象字面量即可生效，无需改动逻辑代码。
 * 采用 ES 模块导出，微信小游戏与浏览器预览环境均原生支持，无需 fetch/fs。
 *
 * 数值来源：《欢乐农场》GDD v0.2 第 5 章数值设计框架（Demo 基线，待调优）。
 */

/** 游戏全局配置（颜色、农场尺寸、经济初值、动画时长） */
export const GAME = {
  name: '欢乐农场',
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
      // v0.59：邮报入口排在好友右侧，沿用同一套屏幕坐标热区
      newspaper: { id: 'newspaper', x: 164, y: 608, w: 68, h: 72 },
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
   * v0.54 社交系统：好友 + 摊位（参考卡通农场 / QQ 农场）
   * cloud.enabled=false 或未填 env 时自动降级为本地模式，只保留系统好友摩若；
   * 真机接入只需：填 env → 部署 hfSocial 云函数 → enabled=true。
   * 云函数统一入口约定 data.action：list | visit | purchase | invite
   */
  social: {
    cloud: {
      enabled: false,
      env: '',            // 微信云开发环境 ID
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
};

/**
 * 订单配置
 * require: 需求商品 { 商品ID: 数量 }；奖励金币与经验
 */
export const ORDERS = [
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
];

/** 等级配置（累计经验门槛） */
export const LEVELS = [
  { level: 1, expNeeded: 0, title: '新农夫' },
  { level: 2, expNeeded: 30, title: '见习农场主' },
  { level: 3, expNeeded: 90, title: '熟练农场主' },
  { level: 4, expNeeded: 200, title: '农场达人' },
  { level: 5, expNeeded: 400, title: '田园大师' },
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
