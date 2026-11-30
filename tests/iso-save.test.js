/**
 * 2.5D 等距几何 + 存档迁移测试（阶段三）
 *
 * 运行：node --test tests/*.test.js
 * 覆盖：
 *   - 等距投影的正/逆变换一致性（渲染中心 ↔ 点击命中）
 *   - 菱形命中的精确性（中心命中、边角不命中）
 *   - 画家算法绘制顺序（近处覆盖远处）
 *   - 存档 key 迁移（happfarm_ → happyfarm_）与动物舍存档
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { getGameConfig } from '../src/data/ConfigLoader.js';
import {
  isoParams, gridToScreen, screenToGrid, pointInDiamond, hitTile, drawOrder,
} from '../src/utils/iso.js';
import SaveSystem from '../src/system/SaveSystem.js';
import GameState from '../src/game/GameState.js';

// ============ Node 环境 polyfill ============
const _memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (_memStore.has(k) ? _memStore.get(k) : null),
  setItem: (k, v) => _memStore.set(k, String(v)),
  removeItem: (k) => _memStore.delete(k),
  clear: () => _memStore.clear(),
};

// ============ 2.5D 等距投影 ============
test('等距投影：网格→屏幕→网格 往返变换一致', () => {
  const p = isoParams(getGameConfig().iso);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const s = gridToScreen(col, row, p);
      const g = screenToGrid(s.x, s.y, p);
      assert.equal(g.col, col, `col ${col} 往返应一致`);
      assert.equal(g.row, row, `row ${row} 往返应一致`);
    }
  }
});

test('等距命中：菱形中心命中、外部不命中', () => {
  const p = isoParams(getGameConfig().iso);
  const { cols, rows } = getGameConfig().farm;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const s = gridToScreen(col, row, p);
      // 中心应命中自己
      assert.equal(hitTile(s.x, s.y, cols, rows, p), row * cols + col,
        `地块(${col},${row})中心应命中`);
      // 菱形顶角外远点不应命中任何地块（阵列最上方之上）
      assert.equal(hitTile(p.originX, p.originY - p.halfH * 2.5, cols, rows, p), null);
    }
  }
});

test('等距菱形：pointInDiamond 边界判定正确', () => {
  const p = isoParams(getGameConfig().iso);
  assert.equal(pointInDiamond(200, 172, 200, 172, p), true, '中心在内');
  assert.equal(pointInDiamond(200 + p.halfW - 1, 172, 200, 172, p), true, '横向近边缘在内');
  assert.equal(pointInDiamond(200 + p.halfW + 5, 172, 200, 172, p), false, '横向超出在外');
  assert.equal(pointInDiamond(200, 172 + p.halfH + 5, 200, 172, p), false, '纵向超出在外');
});

test('画家算法：绘制顺序按 row+col 深度递增', () => {
  const order = drawOrder(3, 3);
  assert.equal(order.length, 9);
  // 第 0 块应是 (0,0) 顶点，最后一块应是 (2,2) 最近点
  assert.equal(order[0].idx, 0);
  assert.equal(order[order.length - 1].idx, 8);
  for (let i = 1; i < order.length; i++) {
    const prevDepth = order[i - 1].row + order[i - 1].col;
    const curDepth = order[i].row + order[i].col;
    assert.ok(curDepth >= prevDepth, '深度应单调不减');
  }
});

// ============ 存档迁移（D-08）============
test('存档迁移：旧 key（happfarm_）存档可读并迁移到新 key', () => {
  SaveSystem.clear();
  const legacyData = JSON.stringify({
    version: 1, savedAt: Math.floor(Date.now() / 1000),
    player: { gold: 77, diamonds: 3, totalExp: 10, inventory: {}, activeOrders: [], lastSaveAt: 0 },
    tiles: [], workshop: null,
  });
  // 只写旧 key
  localStorage.setItem('happfarm_save_v1', legacyData);
  const loaded = SaveSystem.load();
  assert.ok(loaded, '应能读取旧 key 存档');
  assert.equal(loaded.player.gold, 77, '旧存档数据应完整');
  // 迁移后新 key 有值、旧 key 被清除
  assert.ok(localStorage.getItem('happyfarm_save_v1'), '应迁移到新 key');
  assert.equal(localStorage.getItem('happfarm_save_v1'), null, '旧 key 应被清除');
});

test('存档：动物舍数据随存档保存与恢复', () => {
  SaveSystem.clear();
  const g = new GameState();
  g.init();
  g.player.gold = 500;
  g.player.totalExp = 100;
  assert.equal(g.buildHabitat(0, 'chicken').ok, true);
  g.player.addGood('chickenFeed', 2); // v0.61：喂养消耗对应动物饲料
  assert.equal(g.feedHabitat(0).ok, true);
  g.save();

  const restored = new GameState();
  restored.init();
  assert.equal(restored.habitats.length, 3, '应恢复 3 个动物舍槽位');
  assert.equal(restored.habitats[0].animalId, 'chicken', '应恢复动物类型');
  assert.ok(['producing', 'ready'].includes(restored.habitats[0].state), '应恢复生产状态');
});
