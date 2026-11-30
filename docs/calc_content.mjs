// 半年内容库数值校验 v2 —— 修正后期效率碾压与经验通胀
const crops=[
 ['wheat','小麦',1,1,2,3,1.2],['carrot','胡萝卜',1,3,2,8,1.2],['corn','玉米',2,8,2,15,1.2],
 ['tomato','番茄',6,12,2,25,1.5],['sugarcane','甘蔗',8,15,3,20,1.5],['pumpkin','南瓜',10,20,2,40,1.5],
 ['cotton','棉花',12,25,3,30,1.5],['strawberry','草莓',15,30,2,60,1.5],
 ['blueberry','蓝莓',18,40,3,45,1.8],['coffee','咖啡豆',20,50,2,120,1.8],['cocoa','可可',22,60,3,70,1.8],
 ['vanilla','香草',25,70,2,180,1.8],['sugarbeet','甜菜',28,80,3,55,1.8],['sunflower','向日葵',30,90,4,40,1.8],
 ['mango','芒果',32,100,3,90,2.0],['pineapple','菠萝',34,110,2,150,2.0],['grape','葡萄',36,120,4,60,2.0],
 ['ginseng','人参',38,140,2,240,2.0],['lingzhi','灵芝',40,160,2,300,2.0],['caterpillar','冬虫夏草',45,180,2,500,2.0],
 ['truffle','松露',48,300,2,900,2.0],['saffron','藏红花',50,330,2,700,2.0],['moonflower','月光花',55,360,2,1000,2.0],['stardew','星辰果',60,400,2,1500,2.0],
];
console.log('=== 作物时间效率 v2 ===');
let ineff=[];
for(const [id,name,lv,t,y,p,coef] of crops){const unit=p*coef,net=(y-1)*unit,eff=net/t;ineff.push(eff);}
console.log(`区间 ${Math.min(...ineff).toFixed(2)}-${Math.max(...ineff).toFixed(2)} 金/分，倍差 ${(Math.max(...ineff)/Math.min(...ineff)).toFixed(1)}x`);
for(const [id,name,lv,t,y,p,coef] of crops){const unit=p*coef,net=(y-1)*unit;console.log(`${name.padEnd(5)} Lv${String(lv).padStart(2)} ${String(t).padStart(3)}min 净${net.toFixed(0)}金 ${(net/t).toFixed(2)}金/分`);}

console.log('\n=== 订单经验：按等级段封顶，不按金币比例 ===');
// 经验按解锁等级段给固定区间，金币按价值给，避免后期经验爆炸
const expByTier={1:[8,20],2:[25,50],3:[60,100],4:[120,180],5:[220,320]};
for(const [t,r] of Object.entries(expByTier)) console.log(`T${t}: exp ${r[0]}-${r[1]}`);
// 日经验预算反推：每天10单，平均exp需≈232(D90)~353(D180)
for(const [label,orders,avgExp] of [['前期',10,14],['中期',10,42],['后期',10,80],['终盘',10,270]]){
  const cropExp=20, craftExp=20, careExp=10;
  console.log(`${label}: 订单${orders}×${avgExp}=${orders*avgExp} + 种植20 + 加工20 + 照料10 = ${orders*avgExp+cropExp+craftExp+careExp} exp/天`);
}

console.log('\n=== 金币沉淀池：建造造价阶梯 ===');
// 防止通胀：造价随等级幂增长，与收入同步
for(const lv of [1,10,20,30,40,50,60]){
  const cost=Math.round(120*Math.pow(1.09,lv-1)/10)*10;
  console.log(`Lv${lv} 一块田造价约 ${cost} 金`);
}
