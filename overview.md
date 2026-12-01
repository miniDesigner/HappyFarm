# 任务总览：包体超限处理（v0.81）

## 结论先说

用户反馈「包体超过 4M，进行分包处理」。排查后发现**不是代码过大，而是本地产物被微信打包器扫进了代码包**。修复 `packOptions.ignore` 后，模拟打包体积从 **327.86 MB → 0.59 MB（620,797 字节）**，无需做代码分包。

## 做了什么

- 备份：`.backup/package-fix-before-20261201-182623/`。
- `project.config.json → packOptions.ignore` 从 4 项扩到 **13 项**，新增忽略 `.backup`（342 MB）、`.playwright-cli`（4.5 MB）、`.workbuddy`、`.git`、`config`、`project.private.config.json`、`snap_scene.yaml`、`README.md`、`overview.md`。
- 未改 `game.json`，未改任何源码，未做 `subpackages` 拆分。
- 报告：`docs/archive/包体超限处理报告_2026-12-01.md`；README 增加打包配置提醒。

## 为什么不做代码分包

主包只剩 620 KB（4 MB 上限的 1/6），且无任何图片/音频资源进包（美术全为 Canvas 程序化绘制）。拆分包必须把静态 import 改成 `wx.loadSubpackage` 异步加载，而 `GameState` 构造期就读配置、`Game` 启动即渲染，会引入启动竞态并重写 420 个测试夹具——收益为负。报告里给出了未来素材膨胀时的推荐分包边界。

## 验证

- 模拟打包按 ignore 同口径遍历：**327.86 MB → 0.59 MB**。
- 全量回归 `node --test tests/*.test.js`：**420/420 通过**。
- JSON 配置合法性校验通过。

## 保留的本地状态

`project.config.json` 里的 AppID 是用户本地改过的 `wxe51d33fa38e16293`（HEAD 为 `wx8785139846ff13f7`）。本次提交**只提交打包配置改动，不提交 AppID 改动**，工作区仍保留用户本地值。
