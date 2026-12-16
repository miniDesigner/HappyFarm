/**
 * 真心农场 · 微信开放数据域入口
 *
 * 唯一职责：读取微信好友关系链数据（wx.getFriendCloudStorage），
 * 把「好友列表」与「好友农场快照」绘制到 sharedCanvas，供主域贴图。
 *
 * 平台铁律：
 * - 本文件运行在独立沙箱，不能 require 主域任何模块；
 * - 开放数据域不能向主域发消息（真机无 wx.postMessage），数据只能变成像素出去；
 * - 主域只发 view / refresh 命令，好友 openid / 昵称一律不回传。
 *
 * 主域通过 wx.setUserCloudStorage 写入 key='farm' 的摘要：
 *   { lv, gold, crops, animals, workshops }
 * 只有托管过数据的用户才被视为「玩过本游戏」，才会出现在好友列表里。
 */

var sharedCanvas = typeof wx.getSharedCanvas === 'function' ? wx.getSharedCanvas() : null;
var ctx = sharedCanvas ? sharedCanvas.getContext('2d') : null;

var W = sharedCanvas && sharedCanvas.width ? sharedCanvas.width : 400;
var H = sharedCanvas && sharedCanvas.height ? sharedCanvas.height : 720;

var view = 'hidden';
var selected = 0;
var friends = [];
var loaded = false;
var avatars = {};
var requestSeq = 0;

/* ==================== 绘制小工具（沙箱内自包含） ==================== */

function roundRect(c, x, y, w, h, r, fill, stroke, lineWidth) {
  var rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.lineTo(x + w - rr, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rr);
  c.lineTo(x + w, y + h - rr);
  c.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  c.lineTo(x + rr, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rr);
  c.lineTo(x, y + rr);
  c.quadraticCurveTo(x, y, x + rr, y);
  c.closePath();
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = lineWidth || 2; c.stroke(); }
}

function text(c, str, x, y, size, color, align, weight) {
  c.font = (weight || '') + ' ' + (size || 12) + 'px sans-serif';
  c.fillStyle = color || '#4A3B2A';
  c.textAlign = align || 'left';
  c.textBaseline = 'middle';
  c.fillText(String(str), x, y);
}

function avatar(c, url, x, y, r) {
  c.save();
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.clip();
  c.fillStyle = '#F2D49B';
  c.fillRect(x - r, y - r, r * 2, r * 2);
  var img = avatars[url];
  if (img && img.width) {
    try { c.drawImage(img, x - r, y - r, r * 2, r * 2); } catch (e) { /* 头像失效用底色 */ }
  } else if (!img && url && typeof wx.createImage === 'function') {
    var im = wx.createImage();
    avatars[url] = im;
    im.onload = function () { draw(); };
    im.src = url;
  }
  c.restore();
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.strokeStyle = '#E0B96A';
  c.lineWidth = 2;
  c.stroke();
}

function parseFarm(entry) {
  var d = (entry && entry.data && entry.data.farm) || {};
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }
  return {
    lv: Math.max(1, Number(d.lv) || 1),
    gold: Math.max(0, Number(d.gold) || 0),
    crops: Math.max(0, Number(d.crops) || 0),
    animals: Math.max(0, Number(d.animals) || 0),
    workshops: Math.max(0, Number(d.workshops) || 0),
  };
}

/* ==================== 好友列表（主域贴到面板列表区） ==================== */

function drawList() {
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  if (!loaded) {
    text(ctx, '正在读取微信好友…', W / 2, 40, 12, '#9A8A72', 'center');
    return;
  }
  if (!friends.length) {
    roundRect(ctx, 14, 80, W - 28, 64, 12, '#FFF6E2', '#E0B96A');
    text(ctx, '还没有微信好友在玩真心农场', W / 2, 102, 13, '#4A3B2A', 'center', 'bold');
    text(ctx, '点下方「邀请微信好友」叫上朋友一起经营', W / 2, 124, 10, '#9A8A72', 'center');
    return;
  }
  // 第 0 行留给主域绘制的系统好友摩若，微信好友从第 1 行开始，行距与主域一致（74px）
  friends.forEach(function (f, i) {
    var y = 74 + i * 74;
    var farm = parseFarm(f);
    roundRect(ctx, 14, y, W - 28, 60, 12,
      i === selected ? '#FFE9B0' : '#FFF6E2',
      i === selected ? '#C98A2E' : '#E0B96A');
    avatar(ctx, f.avatarUrl, 44, y + 30, 20);
    text(ctx, f.nickName || '微信好友', 76, y + 22, 14, '#4A3B2A', 'left', 'bold');
    text(ctx, 'Lv.' + farm.lv + ' · 作物 ' + farm.crops + ' · 动物 ' + farm.animals,
      76, y + 43, 10, '#9A8A72');
    roundRect(ctx, W - 104, y + 13, 74, 34, 10, '#2E7A3B');
    text(ctx, '参观 ›', W - 67, y + 30, 12, '#FFFFFF', 'center', 'bold');
  });
}

/* ==================== 好友农场（主域整屏贴图） ==================== */

function drawFarm() {
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  var f = friends[selected];
  if (!f) {
    text(ctx, '这位好友暂时离开了农场', W / 2, H / 2, 14, '#FFF6E0', 'center');
    return;
  }
  var farm = parseFarm(f);

  // 天空 + 草地（与主域 Q 版卡通色调一致）
  var sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
  sky.addColorStop(0, '#8FD3F4');
  sky.addColorStop(1, '#D9F0FA');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#8FC46A';
  ctx.fillRect(0, H * 0.42, W, H * 0.58);
  ctx.fillStyle = '#7AB557';
  for (var g = 0; g < 6; g += 1) ctx.fillRect(0, H * 0.42 + g * 62, W, 3);

  // 顶部信息条
  roundRect(ctx, 12, 12, W - 24, 52, 12, 'rgba(255,250,235,0.94)', '#E0B96A');
  avatar(ctx, f.avatarUrl, 44, 38, 17);
  text(ctx, (f.nickName || '微信好友') + ' 的农场', 70, 30, 14, '#4A3B2A', 'left', 'bold');
  text(ctx, 'Lv.' + farm.lv + ' · 🪙 ' + farm.gold + ' · 好友经营中', 70, 50, 10, '#9A8A72');
  roundRect(ctx, W - 100, 22, 80, 32, 10, '#2E7A3B');
  text(ctx, '返回', W - 60, 38, 13, '#FFFFFF', 'center', 'bold');

  // 田地：等距菱形，按作物数最多展示 8 块
  var cropCount = Math.min(8, farm.crops);
  for (var i = 0; i < cropCount; i += 1) {
    var col = i % 4, row = Math.floor(i / 4);
    var cx = 90 + col * 74 + row * 18;
    var cy = 300 + row * 62;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 20);
    ctx.lineTo(cx + 46, cy);
    ctx.lineTo(cx, cy + 20);
    ctx.lineTo(cx - 46, cy);
    ctx.closePath();
    ctx.fillStyle = row % 2 ? '#A9743F' : '#B98248';
    ctx.fill();
    ctx.strokeStyle = '#8A5D30';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#5FA83C';
    ctx.fillRect(cx - 12, cy - 12, 24, 24);
    text(ctx, '🌾', cx, cy, 16, '#FFFFFF', 'center');
  }
  if (!cropCount) text(ctx, '田里还没种作物', W / 2, 300, 12, '#FFF6E0', 'center');

  // 谷仓 + 工坊
  roundRect(ctx, 240, 430, 110, 90, 8, '#D96A5A', '#8F4438');
  ctx.beginPath();
  ctx.moveTo(234, 430);
  ctx.lineTo(295, 386);
  ctx.lineTo(356, 430);
  ctx.closePath();
  ctx.fillStyle = '#B84B3E';
  ctx.fill();
  text(ctx, '粮仓', 295, 476, 13, '#FFFFFF', 'center', 'bold');
  if (farm.workshops > 0) {
    roundRect(ctx, 52, 448, 96, 72, 8, '#9B7BC4', '#6C4F92');
    text(ctx, '加工坊 ×' + farm.workshops, 100, 484, 11, '#FFFFFF', 'center', 'bold');
  }

  // 摊位
  roundRect(ctx, 208, 556, 148, 92, 10, '#F3C86B', '#B88938');
  text(ctx, '好友摊位', 282, 582, 13, '#6B4A1E', 'center', 'bold');
  text(ctx, '动物 ' + farm.animals + ' · 商品在售', 282, 608, 10, '#8A6B3A', 'center');

  roundRect(ctx, 52, H - 52, W - 104, 34, 12, 'rgba(48,64,36,0.78)');
  text(ctx, '好友农场仅展示 · 点右上返回', W / 2, H - 35, 11, '#FFFFFF', 'center');
}

function draw() {
  if (!ctx) return;
  if (view === 'list') drawList();
  else if (view === 'farm') drawFarm();
  else ctx.clearRect(0, 0, W, H);
}

/* ==================== 关系链读取 ==================== */

function requestFriends() {
  requestSeq += 1;
  var seq = requestSeq;
  if (typeof wx.getFriendCloudStorage !== 'function') {
    loaded = true;
    friends = [];
    draw();
    return;
  }
  try {
    wx.getFriendCloudStorage({
      keyList: ['farm'],
      success: function (res) {
        if (seq !== requestSeq) return; // 丢弃过期响应
        var list = (res && res.data) || [];
        friends = list.slice(0, 3).map(function (f) {
          return {
            nickName: f.nickName || '微信好友',
            avatarUrl: f.avatarUrl || '',
            data: f.data || {},
          };
        });
        friends.sort(function (a, b) { return parseFarm(b).lv - parseFarm(a).lv; });
        if (selected >= friends.length) selected = 0;
        loaded = true;
        draw();
      },
      fail: function () {
        if (seq !== requestSeq) return;
        loaded = true;
        friends = [];
        draw();
      },
    });
  } catch (err) {
    loaded = true;
    friends = [];
    draw();
  }
}

/* ==================== 主域单向消息 ==================== */

if (typeof wx.onMessage === 'function') {
  wx.onMessage(function (msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'refresh') {
      loaded = false;
      requestFriends();
      return;
    }
    if (msg.type === 'view') {
      view = String(msg.view || 'hidden');
      if (typeof msg.index === 'number') selected = Math.max(0, msg.index);
      if (view === 'list' && !loaded) requestFriends();
      draw();
    }
  });
}

// 首次进入开放域先拉取一次，主域打开好友面板时可直接贴图
requestFriends();
