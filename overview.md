# 任务总览：摊位固定位置与遗留入口清理（v0.77）

## 完成内容

按用户要求完成三件事，并顺带清理审查中发现的遗留固定入口：

1. **核对微信开发者工具登录账号**：朱斯别林（openid `o6zAJs-uhDAu7JbMMmQLYHsESWM4`），非游客登录，项目 AppID `wx8785139846ff13f7`。凭据字段未写盘。
2. **取实机摊位位置作为默认**：从开发者工具存档 `demo.propPositions.stall` 读到 `(189.5476, 492.7539)`，写入 `layout.sceneProps.stall` 默认 `(189.55, 492.75)`。
3. **关闭摊位移动**：撤销 v0.76 的 3 处改动，摊位回归固定建筑；短按开八槽面板不变，长按不再拿起，旧档覆盖变惰性数据。

## 额外清理：加工坊固定入口

用户质疑「加工坊不是商店购买拖入场景吗」，审查确认主路径正确，但残留旧时代兼容分支：固定工坊 `(173,562)`、`requiresBuild` 死配置、`workshop` 可移动白名单与禁放占位、`SCENE_SHOW.workshop` 测试开关。已全部删除，相关测试改为用「商店落地实物」夹具，守卫强度不降。

> 残留提醒：旧档若只有 `builtWorkshop` 旗标而无工坊实物，加工仍可用但场景无可见入口；需后续单独做存档迁移补建。

## 验证

- 专项 9/9；全量 **384/384 通过**，零回归。
- 浏览器 400×720：默认坐标正确、不可移动、`moveByKey` 拒绝、点击仍开 `stall` 面板。
- 微信开发者工具模拟器：摊位停在实机原位置，无新增 JS 报错。
- 截图：`docs/art/ui/欢乐农场-摊位固定位置-v77.png`、`docs/art/ui/微信开发者工具-摊位固定-v77.png`

## 产物清单

- 落地报告：`docs/archive/摊位固定与遗留入口清理落地报告_2026-11-26.md`
- 代码：`src/data/configs.js`、`src/game/GameState.js`、`src/system/RenderSystem.js`、`src/utils/sceneArt.js`
- 备份：`.backup/stall-default-and-lock-v77-20261126-202005/`
- README、GDD、记忆日志已同步
