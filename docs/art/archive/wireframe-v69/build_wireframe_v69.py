#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成图片化版「交互流程与界面栅栏图」HTML：把 21 张真实游戏截图嵌入网格。"""
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '欢乐农场-交互流程与界面栅栏图_v69.html')
CAP = 'ui/v69-screen-capture'  # 相对 docs/art/ 的截图目录

# (图片文件, 标题, 面板ID, 类型, 描述, 关键按钮chips)
SCREENS = [
    ('01-world.png', '主场景', 'world', 'scene',
     '常驻层：资源栏 Lv/金币/钻石 + Demo 目标条 + 左下三系统按钮；等距农场含 4 块地、粮仓、仓库、住房。',
     ['点空地→播种', '点建筑→操作栏', '拖动平移', '双指缩放']),
    ('02-welcome.png', '欢迎弹窗', 'welcome', 'modal',
     '首次进入的引导层，木质弹窗 + 蘑菇插画，点按钮关闭后开始 STEP1。',
     ['开始游戏']),
    ('03-moruoMessage.png', '摩若来信', 'moruoMessage', 'modal',
     'STEP12 自动弹出，摩若私信气泡 + 头像，引导去她摊位买小麦/玉米。',
     ['知道了，这就去']),
    ('04-player.png', '玩家信息', 'player', 'modal',
     '点住房打开，展示等级、经验进度、金币、钻石与农场统计。',
     ['关闭']),
    ('05-friends.png', '好友列表', 'friends', 'modal',
     '好友入口打开；云端/本地好友 + 固定好友摩若，可参观或邀请。',
     ['参观', '邀请好友', '关闭']),
    ('06-newspaper.png', '农场邮报', 'newspaper', 'modal',
     '邮报入口打开；40 条动态、翻页、点条目前往对应玩家农场参观。',
     ['◀ 上一页', '下一页 ▶', '去参观', '关闭']),
    ('07-shop.png', '商店', 'shop', 'modal',
     '分类页签（养殖/生产/种植/动物/装饰）；点卡片拿起建筑，落点扣费。',
     ['切页签', '点卡片拿起', '放置']),
    ('08-orders-locked.png', '订单板·锁定', 'orders', 'modal',
     'STEP11 交付前：只有 O0「农场蛋品」鸡蛋×2，不可放弃，底部锁定文案。',
     ['缺货', '放弃(灰)', '关闭']),
    ('19-orders-normal.png', '订单板·正常化', 'orders', 'modal',
     '交付 O0 后：恢复常规三单轮转、可放弃、空池 30s 补单。',
     ['交付', '放弃', '关闭']),
    ('09-granary.png', '粮仓', 'granary', 'modal',
     '作物类道具（小麦/玉米/鸡蛋等），显示持有量与库容条。',
     ['查看条目', '关闭']),
    ('10-inventory.png', '仓库', 'inventory', 'modal',
     '非作物道具（饲料/面包等），显示图标与数量。',
     ['查看条目', '关闭']),
    ('11-plant.png', '播种面板', 'plant', 'bar',
     '点空地触发；粮仓作物即种粮，点卡片播种、拖出可连种，无种子道具。',
     ['小麦卡片', '玉米卡片', '拖出连种', '关闭']),
    ('12-crop.png', '农田处理', 'crop', 'bar',
     '点已种地触发；成熟态只留收割/铲除，生长中有浇水/施肥/除虫。',
     ['收割', '铲除', '浇水/施肥/除虫']),
    ('13-build.png', '建造面板', 'build', 'modal',
     'Demo 建造入口：种植块 / 清障扩建 / 加工坊（未解锁灰显）。',
     ['种植块', '清障扩建', '关闭']),
    ('14-recipe.png', '配方面板', 'recipe', 'bar',
     '底部操作栏 + 生产队列；玉米→鸡饲料等，串行连续结算。',
     ['制作', '领取', '关闭']),
    ('15-feedmill.png', '饲料厂', 'feedmill', 'bar',
     '同生产队列结构；STEP8 在此把玉米 ×2 制成鸡饲料。',
     ['制作', '领取', '关闭']),
    ('16-ranch.png', '养殖舍', 'ranch', 'bar',
     '底部操作栏：逐只喂食/收取；STEP9/10 在此完成。',
     ['喂食', '收取', '关闭']),
    ('17-stall.png', '我的摊位', 'stall', 'modal',
     '8 槽经营：6 槽默认解锁、7/8 槽钻币解锁；上架/改价/取下。',
     ['点击上架', '解锁 15钻', '解锁 30钻', '关闭']),
    ('18-stallSetup.png', '上架配置', 'stallSetup', 'modal',
     '选库存道具、设定数量与单价（1 金步进），确认上架。',
     ['数量 ±', '单价 ±', '确认上架']),
    ('20-friendWorld.png', '好友农场场景', 'friendWorld', 'scene',
     '参观 = 整屏切场景；顶部访客 HUD + 返回，点摊位开参观摊位。',
     ['← 返回', '拖动查看', '点摊位']),
    ('21-friendStall.png', '参观摊位', 'friendStall', 'modal',
     '复用玩家 8 槽网格、统一金框；只登记购买热区，不碰主人操作。',
     ['购买', '关闭', '返回好友农场']),
]

TYPE_LABEL = {
    'scene': ('场景层', 'p-scene'),
    'modal': ('居中弹窗', 'p-modal'),
    'bar': ('底部操作栏', 'p-action'),
}

def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

cards = []
for pic, title, sid, typ, desc, chips in SCREENS:
    tlabel, tcls = TYPE_LABEL[typ]
    chip_html = ''.join(f'<span class="chip">{esc(c)}</span>' for c in chips)
    cards.append(f'''  <div class="screen">
    <div class="shead"><h3>{esc(title)}</h3><span class="pill {tcls}">{tlabel}</span></div>
    <div class="idline"><code>{esc(sid)}</code><span class="src">{esc(pic)}</span></div>
    <p class="desc">{esc(desc)}</p>
    <div class="shot"><img src="{CAP}/{pic}" alt="{esc(title)}实机截图" loading="lazy"></div>
    <div class="chips">{chip_html}</div>
  </div>''')

flow_steps = [
    ('1', '收割麦子', '🌾', '场景拖拽成熟麦田 ×4', '收 4 块 · 计数 harvestedWheat', 'a'),
    ('2', '种植麦子', '🌱', '点空地 → 播种面板 → 麦子', '+60金 +30经验 +玉米×4 → 升2级', 'a'),
    ('3', '购买鸡舍', '🏠', '商店「养殖」→ 拿起 → 场景放置', '−40金 · +1钻', 'a'),
    ('4', '购买小鸡×2', '🐔', '商店「养殖」→ 拖入鸡舍入住', '−40金 · 计数 animalHoused', 'a'),
    ('5', '购买饲料厂', '🏭', '商店「生产」→ 场景放置', '−180金 · +1钻', 'a'),
    ('6', '购买田地', '🟫', '商店「种植」→ 场景放置', '−120金 · 田 +1', 'a'),
    ('7', '种植玉米', '🌽', '空地 → 播种面板 → 玉米', '用 STEP2 奖励玉米', 'a'),
    ('8', '制作鸡饲料', '🥣', '饲料厂 → 配方面板 → 玉米×2', '队列串行续产', 'a'),
    ('9', '喂养鸡', '🍚', '养殖舍 → 底部操作栏 → 喂食', '消耗鸡饲料', 'a'),
    ('10', '收获鸡蛋', '🥚', '养殖舍 → 底部操作栏 → 收取', '鸡蛋入库（粮仓）', 'a'),
    ('11', '完成订单 🔓', '📋', '订单板 O0「农场蛋品」鸡蛋×2', '+80金 +30经验 +2钻 · 解锁订单', 'b'),
    ('12', '摩若来信', '💌', '顶部目标条提示 → 自动弹来信', '点「知道了，这就去」', 'c'),
    ('13', '参观摩若农场', '👥', '好友入口 → 摩若 → 参观', '整屏切好友场景', 'c'),
    ('14', '购买农作物', '🛒', '摩若摊位 → 买小麦 + 玉米', '+50金 +25经验 +2钻 · Demo 通关', 'c'),
]
phase_rows = [(1, '阶段 A · 农场基础闭环（步骤 1–10）'),
              (11, '阶段 B · 订单交付与解锁（步骤 11）'),
              (12, '阶段 C · 社交拓展（步骤 12–14，订单已正常化）')]
phase_at = {n: t for n, t in phase_rows}

flow_html = []
for n, title, icon, act, rw, ph in flow_steps:
    extra = ''
    if n in phase_at:
        extra = f'<div class="phase-tag">{phase_at[n]}</div>'
    cls = {'a':'', 'b':'phase2', 'c':'phase3'}[ph]
    flow_html.append(f'''{extra}
  <div class="step {cls}"><span class="n">{n}</span><b>{icon} {esc(title)}</b><small>{esc(act)}</small><div class="rw">{esc(rw)}</div></div>''')

rows = [
    ('首次启动', 'welcome', '点「开始游戏」→ 关闭，进入 STEP1 主场景', '居中弹窗'),
    ('空地点击', 'plant', '选作物播种 → 成功关闭，计数推进；关闭则不种', '居中弹窗'),
    ('已种地点击', 'crop', '收割/铲除/照料 → 关闭；收割后 0.8s 守卫防误触', '居中弹窗'),
    ('成熟地拖拽', '—（无弹窗）', '批量收割直接入仓，计数 harvestedWheat', '场景手势'),
    ('左下「🛒商店」', 'shop', '切页签 → 点卡片拿起 → 场景点击放置扣费 → inventory', '居中弹窗'),
    ('左下「👥好友」', 'friends', '点好友「参观」→ 好友农场场景；邀请好友异步反馈', '居中弹窗'),
    ('左下「🗞️邮报」', 'newspaper', '翻页 → 点条目 → 前往该玩家农场并对准摊位', '居中弹窗'),
    ('场景建筑点击', 'recipe/feedmill/ranch/granary/inventory/orders/stall', '开底部操作栏或居中弹窗；同类建筑重复点击则关闭', '底部操作栏'),
    ('住房点击', 'player', '查看档案 → 关闭；不参与长按重摆', '居中弹窗'),
    ('摩若来信（STEP12）', 'moruoMessage', '自动弹出 → 点「知道了，这就去」→ 好友列表', '居中弹窗'),
    ('好友摊位点击', 'friendStall', '买小麦/玉米 → 推进 STEP14；只登记购买热区', '居中弹窗'),
    ('自己摊位点击', 'stall → stallSetup', '上架/改价/取下；确认后回到 stall', '居中弹窗'),
    ('建筑长按', '—（重摆态）', '拖动建筑重摆 → 落点吸附 → 取消/确认', '场景手势'),
    ('双指缩放', '—（相机）', '缩放场景，倍率角标 1.4s 淡出；不改变热区逻辑', '场景手势'),
]
pill_cls = {'居中弹窗':'p-modal', '底部操作栏':'p-action', '场景手势':'p-scene'}
trs = ''.join(f'<tr><td>{esc(a)}</td><td><code>{esc(b)}</code></td><td>{esc(c)}</td>'
              f'<td><span class="pill {pill_cls[d]}">{d}</span></td></tr>' for a,b,c,d in rows)

html = f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>欢乐农场 · 交互流程与界面栅栏图 v0.69（图片版）</title>
<style>
  :root{{
    --ink:#2b2a26; --sub:#6b675d; --line:#e2ddd0; --paper:#fbf8f0; --card:#fffdf8;
    --green:#2e6b45; --green-l:#e7f2e9; --gold:#c9973f; --gold-l:#fbf1d8;
    --blue:#2c5f86; --blue-l:#e6f0f8; --purple:#6b4c86; --purple-l:#efe8f6;
  }}
  *{{box-sizing:border-box;}}
  body{{margin:0;background:var(--paper);color:var(--ink);
    font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    font-size:13px;line-height:1.55;}}
  .wrap{{max-width:1200px;margin:0 auto;padding:34px 26px 70px;}}
  header h1{{font-size:23px;margin:0 0 4px;letter-spacing:.5px;}}
  header .meta{{color:var(--sub);font-size:12px;margin-bottom:20px;}}
  .badge-new{{display:inline-block;background:var(--green);color:#fff;font-size:10px;
    padding:2px 9px;border-radius:9px;margin-left:8px;vertical-align:middle;}}
  .legend{{display:flex;gap:14px;flex-wrap:wrap;margin:0 0 26px;padding:12px 16px;
    background:var(--card);border:1px solid var(--line);border-radius:10px;}}
  .legend span{{display:flex;align-items:center;gap:6px;font-size:12px;}}
  .dot{{width:11px;height:11px;border-radius:3px;display:inline-block;}}
  h2{{font-size:16px;margin:34px 0 14px;padding-left:10px;border-left:4px solid var(--gold);}}
  .note{{font-size:12px;color:var(--sub);margin:-6px 0 14px;}}

  .flow{{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;}}
  .step{{position:relative;background:var(--card);border:1px solid var(--line);border-radius:9px;
    padding:10px 9px;min-height:100px;}}
  .step .n{{position:absolute;top:-8px;left:9px;background:var(--green);color:#fff;
    font-size:10px;font-weight:700;padding:1px 7px;border-radius:8px;}}
  .step b{{display:block;font-size:12px;margin:6px 0 3px;}}
  .step small{{display:block;color:var(--sub);font-size:10px;line-height:1.4;}}
  .step .rw{{margin-top:6px;font-size:9px;color:var(--gold);}}
  .step.phase2{{border-color:#f0c878;background:#fffcf3;}}
  .step.phase3{{border-color:#c9b3dd;background:#fdfaff;}}
  .phase-tag{{grid-column:1/-1;font-size:11px;font-weight:700;color:var(--sub);
    margin:8px 0 0;padding:4px 0;border-top:1px dashed var(--line);}}

  .screens{{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;}}
  .screen{{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;}}
  .shead{{display:flex;align-items:center;justify-content:space-between;gap:6px;}}
  .shead h3{{font-size:13px;margin:0;}}
  .idline{{display:flex;align-items:center;justify-content:space-between;margin:5px 0;}}
  code{{font-size:10px;background:#f2eee4;padding:1px 5px;border-radius:4px;}}
  .src{{font-size:9px;color:#aaa293;font-family:monospace;}}
  .desc{{font-size:10px;color:var(--sub);min-height:42px;margin:4px 0 8px;}}
  .shot{{background:#efe9dc;border-radius:9px;padding:5px;}}
  .shot img{{display:block;width:100%;border-radius:6px;background:#2e3d29;}}
  .chips{{display:flex;flex-wrap:wrap;gap:4px;margin-top:9px;}}
  .chip{{font-size:9px;background:#f4f0e6;border:1px solid var(--line);
    border-radius:9px;padding:1px 7px;color:#5b5448;}}
  .pill{{display:inline-block;padding:1px 7px;border-radius:8px;font-size:9px;font-weight:700;white-space:nowrap;}}
  .p-scene{{background:var(--green-l);color:var(--green);}}
  .p-modal{{background:var(--gold-l);color:var(--gold);}}
  .p-action{{background:var(--blue-l);color:var(--blue);}}

  table{{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:11px;}}
  th,td{{padding:8px 10px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top;}}
  th{{background:#f3eee2;font-size:10px;color:var(--sub);}}
  tr:last-child td{{border-bottom:none;}}
  footer{{margin-top:36px;font-size:11px;color:var(--sub);text-align:center;border-top:1px solid var(--line);padding-top:16px;}}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>欢乐农场 · 交互流程与界面栅栏图<span class="badge-new">图片版 · 实机画面</span></h1>
  <div class="meta">版本 v0.69 · 21 张 400×720 实机截图 · Demo 14 步 + 常规经营双轨 · 单 Canvas 2D / 热区驱动</div>
</header>

<div class="legend">
  <span><i class="dot" style="background:var(--green)"></i>场景层</span>
  <span><i class="dot" style="background:var(--gold)"></i>居中弹窗</span>
  <span><i class="dot" style="background:var(--blue)"></i>底部操作栏</span>
  <span><i class="dot" style="background:var(--purple)"></i>好友场景</span>
  <span>每张卡片下方 = 该界面的关键按钮（实机画面中可见）</span>
</div>

<h2>一、Demo 14 步交互流程</h2>
<p class="note">顶部目标条按步骤动态生成。STEP11 交付鸡蛋订单即解锁常规订单；STEP12–14 为社交拓展。</p>
<div class="flow">{''.join(flow_html)}
</div>

<h2>二、界面栅栏图（21 张实机画面）</h2>
<p class="note">每格内嵌 400×720 真实游戏截图（按钮、图标、卡片均为实机表现）；卡片下方列出该界面可点的关键按钮。</p>
<div class="screens">
{chr(10).join(cards)}
</div>

<h2>三、入口 / 出口导航矩阵</h2>
<table>
  <thead><tr><th style="width:130px">入口</th><th style="width:150px">进入界面</th><th>主要操作 → 去向</th><th style="width:110px">界面类型</th></tr></thead>
  <tbody>
{trs}
  </tbody>
</table>

<footer>欢乐农场 v0.69 · 交互流程与界面栅栏图（图片版）· 生成于 2026-11-26 · 截图目录 docs/art/ui/v69-screen-capture/ · 无第三方依赖</footer>
</div>
</body>
</html>
'''

with open(OUT, 'w', encoding='utf-8') as f:
    f.write(html)
print('written:', OUT, len(html), 'chars,', len(SCREENS), 'screens')
