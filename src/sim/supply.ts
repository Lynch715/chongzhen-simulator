import { canDefend, hostile } from './relations.ts';
import data from '../data/supply.json' with {type:'json'};
import { B, clamp } from './balance.ts';
import { cityMonthlyHarvest, garrisonCapacity, grainCapacity } from './cityEconomy.ts';
import { map, provinceOf, type Side } from './map.ts';
import { canEnter } from './pathfind.ts';
import { cityAt, cityById, date, log, type Army, type City, type GameState } from './state.ts';

import { foodEquivalent, resizeArmy } from './troops.ts';

const S=B.supply;
export type SupplyReason='distance'|'cut'|'mountain'|'empty'|'siege';
export const supplyReasons:Record<SupplyReason,string>={
  distance:'离城太远',cut:'粮道被敌军截断',mountain:'山地阻断',empty:'附近粮仓见底',siege:'围城断粮',
};
export type ArmySupply={
  status:'fed'|'edge'|'short'|'forage';
  need:number; received:number; range:number; hex:number;
  city?:string; path?:number[]; remaining?:number; cost?:number; reason?:SupplyReason; depotReceived?:number;
};
export interface SupplyNote { kind:'supply'; day:number; hex?:number; title:string; detail:string }
interface WeeklySupply {
  day:number; armies:Record<number,ArmySupply>; sieges:Record<number,boolean>;
  coverage:{fed:number[];edge:number[]};
}
export interface CapitalRation {
  city:string; need:number; paid:number; guardNeed:number; guardReserved:number; cityPaid?:number; cityArmyDraw?:number;
}
interface SeaLift { day:number; received:number; arrivals:{city:string; received:number}[]; blocked?:string }
export interface SupplyState {
  depot:number; depotArrears:number;
  shipment?:{day:number; received:number; issued:number; blocked?:string; capital?:CapitalRation; reopen?:string};
  capitalCityArmyDraw?:number;
  seaLift?:SeaLift;
  weekly?:WeeklySupply;
}

export function enableSupply(s:GameState) {
  if (!s.supply) s.supply={depot:S.initialDepot,depotArrears:0};
}
const ration=(soldiers:number)=>Math.ceil(soldiers*S.ration);
const canStock=(city:City)=>Boolean(city.development && city.development.grain>0 && !city.siege);
const district=(hex:number)=>provinceOf(map.hexes[hex],map.hexes[hex].owner1627);
const fromDepot=(c:City)=>c.id===data.capital || district(c.h)===data.depotProvince;
const defending=(s:GameState,c:City)=>s.armies.filter(a=>a.hex===c.h && canDefend(s,a.own,s.owner[c.h]));
const wallGuard=(c:City)=>garrisonCapacity(c)*S.guardsPerSlot;
export const supplyOf=(s:GameState,a:Army)=>s.supply?.weekly?.armies[a.id];
export const armyDrawsDepot=(s:GameState,a:Army)=>{
  if (a.own!=='ming') return false;
  if (a.home===cityById(s,data.capital)?.h) return true;
  if (s.owner[a.hex]!=='ming') return false;
  const city=cityAt(s,a.hex);
  return !!city && fromDepot(city);
};

function seaLift(s:GameState, supply:SupplyState, reserve:number):SeaLift {
  const summary:SeaLift={day:s.day,received:0,arrivals:[]};
  const port=cityById(s,data.seaPort);
  if (!port || s.owner[port.h]!=='ming') return {...summary,blocked:port?port.n+'失陷':'舆图缺少天津港'};
  if (port.siege>0) return {...summary,blocked:port.n+'被围'};
  if (S.seaLift.iceMonths.includes(date(s).getUTCMonth()+1)) return {...summary,blocked:'冬季海面封冻'};
  const coast=s.cities.filter(c=>Object.hasOwn(S.seaLift.quotas,c.id));
  const lost=coast.find(c=>s.owner[c.h]!=='ming');
  if (lost) return {...summary,blocked:lost.n+'失陷'};
  if (!coast.length) return {...summary,blocked:'舆图缺少辽东接收城'};
  const open=coast.filter(c=>c.development && !c.siege);
  if (!open.length) return {...summary,blocked:'辽东接收城被围'};
  if (supply.depot<=reserve) return {...summary,blocked:'京仓需留京师口粮和周转粮'};
  for (const city of open) {
    const room=grainCapacity(city)-city.development!.grain;
    const allotment=S.seaLift.quotas[city.id as keyof typeof S.seaLift.quotas];
    const amount=Math.max(0,Math.min(allotment,room,supply.depot-reserve));
    if (!amount) continue;
    supply.depot-=amount;
    city.development!.grain+=amount;
    summary.arrivals.push({city:city.id,received:amount});
    summary.received+=amount;
  }
  return summary.received>0?summary:{...summary,blocked:'沿海接收城粮仓已满'};
}

function drawCapital(supply:SupplyState,capital:City,need:number) {
  const depotPaid=Math.min(need,supply.depot);
  const stocks=capital.development!;
  const cityPaid=Math.min(need-depotPaid,stocks.grain);
  supply.depot-=depotPaid;
  stocks.grain-=cityPaid;
  return {depotPaid,cityPaid,paid:depotPaid+cityPaid};
}
function drawCapitalArmy(supply:SupplyState,capital:City,need:number) {
  const stock=drawCapital(supply,capital,need);
  if (stock.cityPaid>0) supply.capitalCityArmyDraw=(supply.capitalCityArmyDraw ?? 0)+stock.cityPaid;
  return stock;
}

function canalRecovery(s:GameState) {
  const gates=data.canal.map(id=>cityById(s,id));
  const lost=gates.filter(c=>c && s.owner[c.h]!=='ming').map(c=>c.n);
  if (!lost.length) return;
  const besieged=gates.filter(c=>c && s.owner[c.h]==='ming' && c.siege>0).map(c=>c.n);
  const actions=['收复'+lost.join('、')];
  if (besieged.length) actions.push('为'+besieged.join('、')+'解围');
  if (gates.some(c=>!c)) actions.push('补齐舆图上的漕运城池');
  return actions.join('，并')+'可复漕';
}

export function settleSupplyMonth(s:GameState,legacyDepot=false,legacyCapitalStores=false) {
  const supply=s.supply;
  if (!supply) return;
  const blockedId=data.canal.find(id=>{
    const c=cityById(s,id);
    return !c || s.owner[c.h]!=='ming' || c.siege>0;
  });
  const blocked=blockedId && cityById(s,blockedId);
  const obstruction=blocked?blocked.n+(s.owner[blocked.h]!=='ming'?'失陷':'被围'):
    blockedId?'舆图缺少漕运城池':undefined;
  const loss=S.canalLoss*(s.cityEconomy?.projects.includes('canal')?S.dredgedLossFactor:1);
  const received=obstruction?0:Math.floor((legacyDepot?S.legacyShipment:S.shipment)*(1-loss));
  const opening=supply.depot;
  supply.depot+=received;
  const capital=cityById(s,data.capital);
  // 京仓在城内，围城时仍可就近发放已有民粮。
  const hasCapital=!legacyDepot && capital?.development && s.owner[capital.h]==='ming';
  const need=hasCapital?Math.ceil(capital.development!.population*B.cities.grain.foodPerPerson):0;
  const useCity=hasCapital && !legacyCapitalStores;
  let cityPaid=0, paid=0;
  if (useCity) {
    // 月产先入京师城粮，两个粮堆都不足才登记为民粮短缺。
    capital.development!.grain+=cityMonthlyHarvest(s,capital);
    ({cityPaid,paid}=drawCapital(supply,capital,need));
  } else {
    paid=Math.min(need,supply.depot);
    supply.depot-=paid;
  }
  const militaryReserve=hasCapital && !capital.siege?
    defending(s,capital).reduce((sum,a)=>sum+ration(foodEquivalent(s,a)),0)*S.allocationWeeks:0;
  const guardReserved=Math.min(militaryReserve,supply.depot+(useCity?capital.development!.grain:0));
  const capitalRation=hasCapital?{city:capital.id,need,paid,guardNeed:militaryReserve,guardReserved,
    ...(useCity?{cityPaid,cityArmyDraw:supply.capitalCityArmyDraw ?? 0}:{})}:undefined;
  if (useCity) delete supply.capitalCityArmyDraw;
  const rebuilding=hasCapital && received>0 && opening<S.depotRecoveryTarget?
    Math.min(S.depotRecoveryTarget,opening+Math.floor(received*S.depotRecoveryShare)):0;
  const reserve=militaryReserve+rebuilding;
  let issued=0;
  for (const c of s.cities) {
    if (s.owner[c.h]!=='ming' || !c.development || c.siege>0 || !fromDepot(c)) continue;
    const stationed=!legacyDepot && c.id===data.capital?0:defending(s,c).reduce((sum,a)=>sum+foodEquivalent(s,a),0);
    const requested=ration(wallGuard(c)+stationed)*S.allocationWeeks;
    const quota=Math.max(0,Math.min(requested,supply.depot-reserve,grainCapacity(c)-c.development.grain));
    c.development.grain+=quota;
    supply.depot-=quota;
    issued+=quota;
  }
  if (!legacyDepot) supply.seaLift=seaLift(s,supply,reserve);
  const shortage=useCity?paid<need || (supply.depot<=0 && capital.development!.grain<=0):
    supply.depot<=0 || paid<need || guardReserved<militaryReserve;
  supply.depotArrears=shortage?supply.depotArrears+1:0;
  const reopen=obstruction && !legacyDepot && !legacyCapitalStores?canalRecovery(s):undefined;
  supply.shipment={day:s.day,received,issued,...(obstruction?{blocked:obstruction}:{}),...(capitalRation?{capital:capitalRation}:{}),
    ...(reopen?{reopen}:{})};
  const note=shipmentNote(s)!;
  log(s,`${note.title}，${note.detail}。`,obstruction || (!legacyDepot && shortage)?'w':'g','supply');
  const coastal=seaLiftNote(s);
  if (coastal) log(s,`${coastal.title}，${coastal.detail}。`,supply.seaLift!.blocked?'w':'g','supply');
  return capitalRation;
}

export function shipmentNote(s:GameState):SupplyNote|undefined {
  const shipment=s.supply?.shipment;
  if (!shipment || shipment.day!==s.day) return;
  const ration=shipment.capital;
  const civilian=ration?`，京师民粮发放 ${ration.paid} 石${ration.paid<ration.need?`，短缺 ${ration.need-ration.paid} 石`:''}`:'';
  const guard=ration && ration.guardReserved<ration.guardNeed?`，京营预留粮短缺 ${ration.guardNeed-ration.guardReserved} 石`:'';
  const civilDraw=ration?.cityPaid ?? 0, armyDraw=ration?.cityArmyDraw ?? 0;
  const cityStock=civilDraw+armyDraw>0?`，动用京师城粮 ${civilDraw+armyDraw} 石（本月民粮 ${civilDraw} 石，上月守军口粮 ${armyDraw} 石）`:'';
  const recovery=shipment.reopen?'，'+shipment.reopen:'';
  return {kind:'supply',day:s.day,hex:cityById(s,data.capital)?.h,title:shipment.blocked?'漕运中断':'漕粮入京',
    detail:`${shipment.blocked?shipment.blocked+'，':''}入仓 ${shipment.received} 石，拨付 ${shipment.issued} 石${civilian}${guard}${cityStock}，京仓余 ${s.supply!.depot} 石${recovery}`};
}

export function seaLiftNote(s:GameState):SupplyNote|undefined {
  const summary=s.supply?.seaLift;
  if (!summary || summary.day!==s.day) return;
  const arrivals=summary.arrivals.map(port=>`${cityById(s,port.city).n} ${port.received} 石`).join('、');
  return {kind:'supply',day:s.day,hex:cityById(s,summary.arrivals[0]?.city ?? data.seaPort)?.h,
    title:summary.blocked?'辽东海运停运':'辽东海运到粮',detail:summary.blocked ??
      `到粮 ${summary.received} 石（${arrivals}）`};
}

export function supplyRange(s:GameState,a:Army) {
  const region=district(a.hex);
  const raiding=a.own==='jin' && map.hexes[a.hex].owner1627==='ming' && region===data.depotProvince;
  const frontier=a.own==='ming' && data.frontierProvinces.includes(region) && s.cityEconomy?.projects.includes('frontier');
  return S.range+(raiding?S.jinInsideBonus:0)+(frontier?S.frontierBonus:0);
}

type Reach={cost:number; from:number};
const step=(hex:number)=>map.hexes[hex].terrain==='mount'?S.mountainCost:1;

// 权重只有 1 和 2，按距离分桶，工作量与范围内图格成正比。
function walk(starts:readonly number[],range:number,enter:(hex:number)=>boolean,weight:(from:number,to:number)=>number,
  visit?:(hex:number,reach:Reach)=>boolean) {
  const reached=new Map<number,Reach>(), buckets=Array.from({length:range+1},()=>[] as number[]);
  for (const hex of starts) { reached.set(hex,{cost:0,from:-1}); buckets[0].push(hex); }
  for (let cost=0;cost<=range;cost++) for (const hex of buckets[cost]) {
    const current=reached.get(hex)!;
    if (current.cost!==cost) continue;
    if (visit?.(hex,current)) return reached;
    for (const next of map.hexes[hex].n) {
      const total=cost+weight(hex,next);
      if (total>range || total>=(reached.get(next)?.cost ?? Infinity) || !enter(next)) continue;
      reached.set(next,{cost:total,from:hex});
      buckets[total].push(next);
    }
  }
  return reached;
}

function canCarry(s:GameState, side:Side, hex:number, occupied:ReadonlyMap<number,Set<Side>>) {
  if (!canEnter(s,side,hex) || hostile(s,side,s.owner[hex])) return false;
  for (const other of occupied.get(hex) ?? []) if (hostile(s,side,other)) return false;
  return true;
}

function findRation(s:GameState,a:Army,need:number,cities:ReadonlyMap<number,City>,occupied:ReadonlyMap<number,Set<Side>>):ArmySupply {
  const range=supplyRange(s,a);
  const base={range,need,hex:a.hex};
  const fit=(hex:number)=>{
    const city=cities.get(hex);
    return city!==undefined && canDefend(s,a.own,s.owner[hex]) && canStock(city);
  };
  const safe=(hex:number)=>canCarry(s,a.own,hex,occupied);
  let source=-1, partial=-1;
  const reached=walk([a.hex],range,safe,step,hex=>{
    if (!fit(hex)) return false;
    if (partial<0) partial=hex;
    if (cities.get(hex)!.development!.grain<need) return false;
    source=hex; return true;
  });
  if (source<0) source=partial;
  if (source>=0) {
    const city=cities.get(source)!, stock=city.development!;
    const amount=Math.min(need,stock.grain), cost=reached.get(source)!.cost;
    stock.grain-=amount;
    const path:number[]=[];
    for (let hex=source;hex>=0;hex=reached.get(hex)!.from) path.push(hex);
    return {...base,status:amount<need?'short':range-cost<=S.edge?'edge':'fed',received:amount,
      city:city.id,path,cost,remaining:stock.grain,...(amount<need?{reason:'empty' as const}:{})};
  }
  const reachable=(enter: (hex:number)=>boolean, weight: (from:number,to:number)=>number, match:(hex:number)=>boolean)=>{
    let found=false;
    walk([a.hex],range,enter,weight,hex=>found=match(hex));
    return found;
  };
  const passable=(hex:number)=>canEnter(s,a.own,hex);
  const besieged=reachable(safe,step,hex=>canDefend(s,a.own,s.owner[hex]) && (cities.get(hex)?.siege ?? 0)>0);
  const reason:SupplyReason=besieged || reachable(passable,step,fit)?'cut':
    reachable(safe,()=>1,fit)?'mountain':
    [...reached.keys()].some(hex=>canDefend(s,a.own,s.owner[hex]) && cities.has(hex))?'empty':'distance';
  return {...base,status:'short',received:0,reason};
}

function forage(s:GameState,a:Army) {
  for (const c of s.cities) {
    if (!c.development || map.distance(a.hex,c.h)>S.forageRadius) continue;
    const loss=c.h===a.hex?S.forageCityPeace:S.forageNearbyPeace;
    c.development.peace=clamp(c.development.peace-loss,0,B.limits.statMax);
  }
  const need=ration(foodEquivalent(s,a));
  return {status:'forage',need,received:need,range:0,hex:a.hex} satisfies ArmySupply;
}
export const mayForage=(s:GameState,a:Army)=>!!s.supply && a.own==='ming' &&
  (hostile(s,a.own,s.owner[a.hex]) || hostile(s,a.own,map.hexes[a.hex].owner1627));

export function advanceSupplyWeek(s:GameState,legacyDepot=false,legacyCapitalStores=false):SupplyNote[] {
  const supply=s.supply;
  if (!supply || supply.weekly?.day===s.day) return [];
  const past=supply.weekly, weekly:WeeklySupply={day:s.day,armies:{},sieges:{},coverage:{fed:[],edge:[]}};
  const notes:SupplyNote[]=[], occupied=new Map<number,Set<Side>>();
  for (const a of s.armies) {
    if (a.routed>0) continue;
    const sides=occupied.get(a.hex) ?? new Set<Side>();
    sides.add(a.own); occupied.set(a.hex,sides);
  }
  for (const c of s.cities) {
    const d=c.development;
    if (!d) continue;
    if (c.siege>0) {
      const guard=defending(s,c), wallRation=ration(wallGuard(c));
      const need=wallRation+guard.reduce((sum,a)=>sum+ration(foodEquivalent(s,a)),0);
      const capitalDraw=!legacyDepot && !legacyCapitalStores && c.id===data.capital && s.owner[c.h]==='ming'?
        drawCapitalArmy(supply,c,need):undefined;
      const paid=capitalDraw?.paid ?? Math.min(d.grain,need);
      const hungry=paid<need;
      let available=Math.max(0,paid-wallRation);
      let depotAvailable=Math.max(0,(capitalDraw?.depotPaid ?? 0)-wallRation);
      if (!capitalDraw) d.grain-=paid;
      weekly.sieges[c.h]=hungry;
      for (const a of guard) {
        const amount=ration(foodEquivalent(s,a)), received=Math.min(amount,available);
        available-=received;
        const depotReceived=Math.min(received,depotAvailable);
        depotAvailable-=depotReceived;
        if (hungry) a.mor=Math.max(0,a.mor-S.siegeMoraleLoss);
        weekly.armies[a.id]={status:hungry?'short':'fed',city:c.id,path:[c.h],hex:a.hex,need:amount,
          received,range:0,remaining:d.grain,...(hungry?{reason:'siege'}:{}),...(depotReceived?{depotReceived}:{})};
      }
      if (hungry) notes.push({kind:'supply',day:s.day,hex:c.h,title:c.n+'守军断粮',detail:'城中粮储不足，城防更难维持'});
    } else if (past?.sieges[c.h]!==undefined && s.owner[c.h]!=='sea') {
      const side=s.owner[c.h] as Side, goal=Math.floor(grainCapacity(c)*S.reliefFill);
      const safe=(hex:number)=>canCarry(s,side,hex,occupied);
      const reached=walk([c.h],S.reliefRange,safe,step);
      let moved=0;
      for (const donor of s.cities.filter(other=>other!==c && s.owner[other.h]===side && reached.has(other.h) && canStock(other))
        .sort((a,b)=>reached.get(a.h)!.cost-reached.get(b.h)!.cost || a.h-b.h)) {
        const stock=donor.development!, amount=Math.min(goal-d.grain,stock.grain-Math.floor(grainCapacity(donor)*S.donorReserve));
        if (amount<=0) continue;
        stock.grain-=amount; d.grain+=amount; moved+=amount;
      }
      if (moved>0) notes.push({kind:'supply',day:s.day,hex:c.h,title:c.n+'解围后获粮',detail:`邻城运来 ${moved} 石`});
    }
  }
  const cities=new Map(s.cities.map(c=>[c.h,c]));
  const capital=cityById(s,data.capital);
  for (const a of s.armies) {
    if (weekly.armies[a.id]) continue;
    const need=ration(foodEquivalent(s,a));
    const canDraw=!legacyDepot && a.own==='ming' && a.hex===capital?.h && s.owner[a.hex]==='ming' && !capital.siege;
    const fromCapital=canDraw?Math.min(need,supply.depot):0;
    let result:ArmySupply;
    if (a.own==='liu' || (a.forages && mayForage(s,a))) result=forage(s,a);
    else if (canDraw && !legacyCapitalStores && capital.development) {
      const draw=drawCapitalArmy(supply,capital,need);
      const extra=draw.paid<need?findRation(s,a,need-draw.paid,cities,occupied):undefined;
      result={status:'fed',range:supplyRange(s,a),hex:a.hex,path:[a.hex],...extra,need,
        received:draw.paid+(extra?.received ?? 0),
        ...(!extra?.city && draw.cityPaid?{city:capital.id}:{}),...(draw.depotPaid?{depotReceived:draw.depotPaid}:{})};
    }
    else if (fromCapital>0) {
      supply.depot-=fromCapital;
      const extra=fromCapital<need?findRation(s,a,need-fromCapital,cities,occupied):undefined;
      result=extra?{...extra,need,received:fromCapital+extra.received,depotReceived:fromCapital}:
        {status:'fed',range:supplyRange(s,a),hex:a.hex,need,received:need,depotReceived:fromCapital,path:[a.hex]};
    } else result=findRation(s,a,need,cities,occupied);
    weekly.armies[a.id]=result;
    if (result.status==='short') {
      resizeArmy(a,a.sol*(1-S.troopLoss));
      a.mor=Math.max(0,a.mor-S.moraleLoss);
      notes.push({kind:'supply',day:s.day,hex:a.hex,title:a.name+'断粮',detail:supplyReasons[result.reason!]});
    } else if (a.own==='ming' && result.status==='forage') {
      notes.push({kind:'supply',day:s.day,hex:a.hex,title:a.name+'就地取粮',detail:`取粮 ${result.received} 石，影响周边城池安定`});
    }
  }
  for (const info of Object.values(weekly.armies)) {
    if (info.city) info.remaining=cityById(s,info.city).development!.grain;
    else if (info.depotReceived) info.remaining=supply.depot;
  }
  const sources=s.cities.filter(c=>s.owner[c.h]==='ming' && !c.siege && c.development && c.development.grain>0).map(c=>c.h);
  const frontier=s.cityEconomy?.projects.includes('frontier')?S.frontierBonus:0;
  const coverage=walk(sources,S.range+frontier,h=>canCarry(s,'ming',h,occupied),(_,to)=>step(to));
  for (const [hex,{cost}] of coverage) {
    const range=S.range+(frontier && data.frontierProvinces.includes(district(hex))?frontier:0);
    if (cost<=range) weekly.coverage[range-cost<=S.edge?'edge':'fed'].push(hex);
  }
  supply.weekly=weekly;
  for (const note of notes) log(s,`${note.title}，${note.detail}。`,'w','supply');
  return notes;
}
