// v0.74 仓储多材料升级推演

console.log('=== 1. 粮仓升级材料体系（木质/农用系）===');
// 每升一级，材料"种类数"递增：Lv2=1种, Lv3=2种, Lv4=3种, Lv5=4种
const granaryMats=['木板 wood','麻袋 sack','木桶 barrel','铜箍 hoop'];
const granaryUp=[
  {lv:2, gold:200, mats:{wood:8}},
  {lv:3, gold:350, mats:{wood:6,sack:10}},
  {lv:4, gold:550, mats:{wood:8,sack:8,barrel:6}},
  {lv:5, gold:800, mats:{wood:10,sack:10,barrel:8,hoop:5}},
];
for(const u of granaryUp){
  const kinds=Object.keys(u.mats).length;
  console.log(`Lv${u.lv}: ${u.gold}金 + ${kinds}种材料 ${JSON.stringify(u.mats)}`);
}

console.log('\n=== 2. 仓库升级材料体系（金属/织物系，与粮仓不同）===');
const warehouseMats=['铁钉 nail','铁皮 sheet','帆布 canvas','皮绳 leather'];
const warehouseUp=[
  {lv:2, gold:220, mats:{nail:10}},
  {lv:3, gold:380, mats:{nail:8,sheet:6}},
  {lv:4, gold:600, mats:{nail:10,sheet:8,canvas:7}},
  {lv:5, gold:880, mats:{nail:12,sheet:10,canvas:9,leather:6}},
];
for(const u of warehouseUp){
  const kinds=Object.keys(u.mats).length;
  console.log(`Lv${u.lv}: ${u.gold}金 + ${kinds}种材料 ${JSON.stringify(u.mats)}`);
}

console.log('\n=== 3. 材料种类递增卡点 ===');
for(let i=0;i<4;i++){
  const l=i+2;
  console.log(`Lv${l}: 粮仓${Object.keys(granaryUp[i].mats).length}种 / 仓库${Object.keys(warehouseUp[i].mats).length}种 → 共需集齐${Object.keys(granaryUp[i].mats).length+Object.keys(warehouseUp[i].mats).length}种不同材料`);
}

console.log('\n=== 4. 材料总需求（180天）===');
const totals={};
for(const u of [...granaryUp,...warehouseUp]) for(const [m,q] of Object.entries(u.mats)) totals[m]=(totals[m]||0)+q;
let sum=0;
for(const [m,q] of Object.entries(totals)){console.log(`${m.padEnd(10)} ${String(q).padStart(3)} 件`);sum+=q;}
console.log(`仓储材料总计 ${sum} 件（8 种材料）`);
const clearance=110, deeds=0; // 地契改为许可，不再用于买地
const licenses=5; // 5 种高级建筑/渠道许可
console.log(`\n清障工具 ${clearance} + 仓储材料 ${sum} + 建筑许可 ${licenses} = 总需求 ${clearance+sum+licenses} 件`);
console.log('（地契已改为高级建筑许可，不计入买地消耗，见 C 方案）');

console.log('\n=== 5. 地契 C 方案：高级建筑许可 ===');
const permits=[
  ['酒坊 license','Lv18','解锁酒坊建造'],
  ['织坊 license','Lv26','解锁织坊建造'],
  ['木坊 license','Lv34','解锁木坊建造'],
  ['商贸站 license','Lv12','解锁商贩上门'],
  ['拍卖行 license','Lv35','解锁拍卖渠道'],
];
for(const p of permits) console.log(`${p[0].padEnd(16)} ${p[1]} ${p[2]}`);
console.log('地契不再是"买地"，而是"高级建筑/渠道许可证"，与清障工具链（斧/镐/镰）错位，定位更清晰');
