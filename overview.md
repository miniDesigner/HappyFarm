# 任务总览：云函数骨架落地（v0.79）

## 完成内容

按用户「执行云函数骨架」的指令，把微信云对接的服务端部分全部写入项目。账号未注册不影响这一步，云开关默认仍关闭，本地玩法零变化。

### 新增两个云函数

- `cloudfunctions/hfSocial/`：实现 `list / visit / purchase / invite / newspaper` 五个动作，OPENID 从服务端上下文取，邮报 `price` 按总价口径输出；新玩家首次调用写入 Demo 种子档案。
- `cloudfunctions/hfAnalytics/`：实现 `action=track`，服务端二次过滤 9 类事件白名单与隐私键，单批上限 50，写入 `hf_events`。
- 两者均含 `package.json`（依赖 `wx-server-sdk`）与 `exports.main` 入口。

### 配置与修复

- `project.config.json` 新增 `"cloudfunctionRoot": "cloudfunctions/"`。
- `AnalyticsService` 新增幂等 `ensureCloud()`：修复「埋点先于好友调用导致 cloud 未 init、上报静默丢数」的缺口；初始化失败时保留队列；`getStatus()` 增加 `initialized` 诊断字段。
- `tests/p1-analytics.test.js` 的 cloud mock 补 `wx.cloud.init`，适配新路径。

### 验证

- 新增 `tests/cloud-functions-contract.test.js`：7/7（目录结构、依赖、五动作、白名单、init 幂等、失败不丢队列）。
- 全量 **411/411 通过**，零回归。

## 关键决策

- **骨架不等于上线**：云函数只守协议层，真机行为必须等账号与云环境就绪后验证；证据等级停在 L1。
- **降级路径不变**：未填环境 ID 时 `FriendService` 全走本地摩若/邮报，`AnalyticsService` 走本地队列，玩法完全不受影响。
- **风险显式化**：`purchase` 只扣卖家库存、买家金币仍由客户端扣，正式上线必须改双向事务结算，已在代码头与报告里标红。

## 产物

- 落地报告：`docs/archive/云函数骨架落地报告_2026-12-01.md`
- 备份：`.backup/cloud-skeleton-before-20261201-163753/`
- README 阶段四/六更新为「骨架就绪」

## 下一步（外部动作）

1. 微信账号注册/认证完成 → 开通云开发 → 复制环境 ID。
2. 建 5 个集合：`hf_users` `hf_visits` `hf_purchases` `hf_invites` `hf_events`，权限设「仅管理端可读写」。
3. 右键两个云函数目录 → 「上传并部署：云端安装依赖」。
4. 改 `src/data/configs.js:329-331`：`enabled:true`、`env:'你的环境ID'`。
5. 真机验收：`getCloudStatus().ready=true`、`getStatus().mode='cloud'`、`hf_events` 有新记录。

## 待补

- 🟠 玩家真实资料无上传通道（`syncProfile`），当前 `hf_users` 靠种子档案填充。
- 🔴 购买结算的服务端双向事务，上线前必须做。
