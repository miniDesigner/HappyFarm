// v0.73 场景面积 + 清障节奏 + 工具经济推演（世界坐标像素口径，地图 2000×1200）

console.log('=== 1. 场景面积需求 ===');
// 每个对象按等距投影后的实际占地（像素²），网格地块 ~90px，等距投影膨胀约1.4倍
const items=[
  ['耕地',24,90*90],['生产建筑',7,150*150],['动物舍',5,140*140],
  ['装饰',60,55*55],['系统建筑',5,120*120],
];
let totalArea=0;
for(const [name,count,per] of items){const area=count*per;totalArea+=area;console.log(`${name.padEnd(6)} ${String(count).padStart(2)}个 × ${String(Math.round(per)).padStart(5)}px² = ${String(Math.round(area)).padStart(6)}`);}
console.log(`对象净占地 ≈ ${Math.round(totalArea)} px²`);
// 加 40% 通道/间距
const needed=Math.round(totalArea/0.6);
console.log(`含40%通道 → 需 ${needed} px²`);
const worldArea=2000*1200;
console.log(`当前地图 2000×1200 = ${worldArea} px² → 利用率 ${(needed/worldArea*100).toFixed(0)}%`);
console.log(needed<=worldArea?'✅ 当前地图够用（还能留白做景观）':'🔴 需扩容地图');
// 有效可建区（扣除固定道路/水域/主屋）
const buildable=Math.round(worldArea*0.55);
console.log(`扣除道路/水域/主屋(45%) → 可建区 ${buildable} px² → 利用率 ${(needed/buildable*100).toFixed(0)}%`);

console.log('\n=== 2. 障碍物数量与清理节奏 ===');
// 障碍密度：每 12000 px² 放 1 个（约 110×110 像素间隔）
const density=12000;
const totalObs=Math.round(buildable/density);
console.log(`障碍密度 1个/${density}px² → 总障碍 ${totalObs} 个`);
const kinds=[['树 tree','斧头 axe',0.4],['石堆 rock','镐子 pickaxe',0.35],['灌木 bush','镰刀 sickle',0.25]];
const obsByTool={};
for(const [name,tool,ratio] of kinds){const n=Math.round(totalObs*ratio);obsByTool[tool]=n;console.log(`${name.padEnd(10)} 需 ${tool.padEnd(9)} ${String(n).padStart(3)} 个`);}
console.log(`\n清理节奏（180天）: 平均 ${(totalObs/180).toFixed(1)} 个/天，每 ${(180/totalObs).toFixed(1)} 天清 1 个`);
for(const [d,label] of [[30,'第1月'],[60,'第2月'],[90,'第3月'],[120,'第4月'],[150,'第5月'],[180,'第6月']]){
  const c=Math.round(totalObs*d/180);console.log(`${label}(D${d}) 累计 ${String(c).padStart(2)}/${totalObs} (${(c/totalObs*100).toFixed(0)}%)`);
}

console.log('\n=== 3. 工具经济（不可生产）===');
const farmLand=24; // 24块地
const woodForStorage=11+14+17+20; // 仓储Lv2→Lv5累计木板 = 62（与升级表一致）
const totalTools=totalObs+farmLand+woodForStorage;
console.log(`总需求 ≈ ${totalObs}(清障)+${farmLand}(地契)+${woodForStorage}(仓储木板) = ${totalTools} 件`);
const sources=[['高级订单奖励',0.5],['成就奖励',0.2],['摊位交易购买',0.25],['Demo/新手赠送',0.05]];
for(const [name,r] of sources)console.log(`${name.padEnd(12)} ${String(r*100).padStart(2)}% ≈ ${String(Math.round(totalTools*r)).padStart(3)} 件`);

console.log('\n=== 4. 仓储升级消耗与容量 ===');
for(const lv of [1,2,3,4,5]){
  const capG=60+(lv-1)*30, capW=40+(lv-1)*20;
  const wood=(lv===1?0:5+lv*3), gold=(lv===1?0:100*lv);
  console.log(`Lv${lv}: 粮仓${String(capG).padStart(3)} / 仓库${String(capW).padStart(3)} | 升级消耗 木板×${String(wood).padStart(2)} + ${String(gold).padStart(4)}金`);
}
console.log('\n约束: 木板仅从高级订单/成就/摊位交易获得，生产链无法产出 → 杜绝刷仓储');
