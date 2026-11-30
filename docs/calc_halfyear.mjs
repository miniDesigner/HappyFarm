// 自洽求解：等级曲线 × 经验产出模型 → 总天数恰好180
const MAXLV=60, cumBase=[0,30,90,200,400];
// 每天经验 = 订单10×(6+0.8L) + 种植/加工/照料固定50
const dailyExp=(L)=>10*(6+0.8*L)+50;
const need=(L,q)=> L<=5 ? cumBase[L-1]-(cumBase[L-2]||0) : Math.round(200*Math.pow(L/5,q));

// 对给定q，计算从L1升到L60所需总天数
const totalDays=(q)=>{
  let days=0;
  for(let L=1;L<=MAXLV;L++){
    const ne=need(L,q);
    days+=ne/dailyExp(L);
  }
  return days;
};
let lo=0.1,hi=1.5,bestQ=1,bestErr=1e9;
for(let q=0.1;q<=1.5;q+=0.001){
  const err=Math.abs(totalDays(q)-180);
  if(err<bestErr){bestErr=err;bestQ=q;}
}
console.log(`=== 自洽求解 q=${bestQ.toFixed(3)} 总天数=${totalDays(bestQ).toFixed(1)} ===`);
const cum=[...cumBase];
for(let L=6;L<=MAXLV;L++) cum[L-1]=cum[L-2]+need(L,bestQ);

// 累计天数到各等级
let days=0;const dayAtLv={};
for(let L=1;L<=MAXLV;L++){days+=need(L,bestQ)/dailyExp(L);dayAtLv[L]=days;}
console.log('\n=== 节奏验证（到达等级所需天数）===');
for(const L of [5,6,10,15,20,25,30,34,40,43,50,52,57,60]){
  console.log(`Lv${String(L).padStart(2)} 累计经验${String(cum[L-1]).padStart(5)} 到达于 D${Math.round(dayAtLv[L])}`);
}
console.log('\n=== 关键等级日产出 ===');
for(const L of [1,10,20,30,40,50,60]) console.log(`Lv${L}: 订单每单${(6+0.8*L).toFixed(0)}exp, 日${dailyExp(L)}exp, 本级需${need(L,bestQ)}exp, 停留${(need(L,bestQ)/dailyExp(L)).toFixed(1)}天`);
console.log(`\n满级累计经验 ${cum[MAXLV-1]}，日均约 ${(cum[MAXLV-1]/180).toFixed(0)}exp`);

console.log('\n=== 内容解锁锚点（每级1-2项，60级约90项）===');
console.log('作物24 + 配方30 + 动物12 + 订单120(分批) + 建筑装饰40 + 成就150');

console.log('\n=== 完整 Lv1-60 经验表（文档用）===');
const need2=need,q2=bestQ;
let c=0;for(let L=1;L<=MAXLV;L++){c+=need2(L,q2);console.log(`| ${L} | ${c} | ${need2(L,q2)} |`);}
