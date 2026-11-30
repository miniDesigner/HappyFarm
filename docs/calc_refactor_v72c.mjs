// v0.72 等级节奏复验：加工经验30 + 订单系数0.78
const MAXLV=60,cumBase=[0,30,90,200,400];
const dailyExp=L=>10*(6+0.78*L)+30+30; // 订单 + 加工30 + 其他30
const need=(L,q)=>L<=5?(cumBase[L-1]-(cumBase[L-2]||0)):Math.round(200*Math.pow(L/5,q));
const totalDays=q=>{let d=0;for(let L=1;L<=MAXLV;L++)d+=need(L,q)/dailyExp(L);return d;};
let bestQ=1,bestErr=1e9;
for(let q=0.1;q<=1.5;q+=0.001){const e=Math.abs(totalDays(q)-180);if(e<bestErr){bestErr=e;bestQ=q;}}
console.log(`=== v0.72 复验 q=${bestQ.toFixed(3)} 总天数=${totalDays(bestQ).toFixed(1)} ===`);
let c=0,day=0;const cum={},at={};
for(let L=1;L<=MAXLV;L++){c+=need(L,bestQ);day+=need(L,bestQ)/dailyExp(L);cum[L]=c;at[L]=day;}
for(const L of [5,10,15,20,30,40,50,60])console.log(`Lv${String(L).padStart(2)} 累计${String(cum[L]).padStart(5)}exp D${Math.round(at[L])}`);
console.log(`满级累计 ${cum[60]}exp`);
