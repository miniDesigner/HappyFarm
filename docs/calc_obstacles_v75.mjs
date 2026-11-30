// v0.75 五种障碍与工具分配推演（最终分配，合计110）
const obstacles=[
  ['小树','tree','斧头 axe','简单',32],
  ['石块','rock','镐子 pickaxe','简单',28],
  ['泥潭','swamp','铲子 shovel','中等',22],
  ['大树','bigTree','锯子 saw','困难',17],
  ['大石块','bigRock','炸药 dynamite','困难',11],
];
console.log('=== 五种障碍分配 ===');
let total=0;const tools={};
for(const [name,type,tool,tier,n] of obstacles){
  total+=n;
  const t=tool.split(' ')[1];tools[t]=n;
  console.log(`${name.padEnd(5)} ${type.padEnd(8)} ${tool.padEnd(15)} ${tier} ${String(n).padStart(3)}个`);
}
console.log(`合计 ${total} 个 ✓`);
console.log('\n=== 工具需求 ===');
for(const [t,n] of Object.entries(tools))console.log(`${t.padEnd(12)} ${n} 件`);
console.log('\n=== 稀缺度梯度 ===');
console.log('斧头/镐子(早期) → 铲子(中期) → 锯子/炸药(终盘稀有)');
console.log('\n=== 合并总量 ===');
const storage=165,licenses=5;
console.log(`清障${total} + 仓储材料${storage} + 许可${licenses} = 总需求 ${total+storage+licenses} 件`);
