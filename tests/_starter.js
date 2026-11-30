/**
 * 测试辅助：开局田字形成熟麦田 → 旧口径空地
 *
 * v0.27 起新游戏开局 = 4 块 2×2 田字形耕地，全部种着已成熟小麦，粮仓为空。
 * 播种 / 生长 / 照料 / 交互类测试想要的是「4 块空地 + 若干种粮」，
 * 统一调用本函数把开局地块 clear() 并按需补种粮，避免每个用例各写一遍。
 *
 * @param {import('../src/game/GameState.js').default} g 游戏状态
 * @param {number} seedWheat 补入粮仓的小麦份数（0 = 保持空仓）
 * @returns {import('../src/game/GameState.js').default}
 */
export function clearStarterField(g, seedWheat = 4) {
  for (const tile of g.tiles) tile.clear();
  if (seedWheat > 0) g.player.addGood('wheat', seedWheat);
  return g;
}

/**
 * 开局四块田字形耕地是否为预期坐标（等距投影下的 2×2 菱形）
 */
export const STARTER_TILE_COORDS = [[110, 220], [164, 248], [56, 248], [110, 276]];
