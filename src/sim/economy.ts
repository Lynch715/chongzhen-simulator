import rules from '../data/economy.json' with { type: 'json' };
import rebels from '../data/rebels.json' with { type: 'json' };
import decrees from '../data/decrees.json' with { type: 'json' };
import { B, clamp } from './balance.ts';
import { cityIsDisaster, cityTax, settleCityMonth } from './cityEconomy.ts';
import { fire, monthlyEvents, type EventSink } from './events.ts';
import { map, provinceOf } from './map.ts';
import { random } from './rng.ts';
import { armyDrawsDepot, settleSupplyMonth, supplyOf } from './supply.ts';
import { armyOfGen, CAB, iso, log, ming, mingPayroll, setOwner, spawn, type City, type GameState } from './state.ts';
import { monthlyOfficers, officerArmy } from './officers.ts';
import { reinforce, resizeArmy } from './troops.ts';
import { courtMonthly, fileMotion } from './court.ts';
import { diplomacyMonthly, settlePeaceTribute } from './diplomacy.ts';
import { activeLevies, levyRevenue, otherLevySilver, provinceUnrest, recordUprising, unrestProvince } from './politics.ts';
import { canDefend } from './relations.ts';

const E = B.economy;
export const moraleCap = (arrears: number) => Math.max(E.arrearsMoraleFloor,1 - E.arrearsMoraleLoss * arrears);

export function upkeepArmies(s: GameState,calibratedRebels=false): void {
  const growth=calibratedRebels?B.rebelCalibration:E;
  for (const a of s.armies) {
    const owner = s.owner[a.hex], fight = s.bat.includes(a.hex);
    const defending = canDefend(s,a.own,owner);
    const own = defending || (a.own === 'jin' && owner === 'mongol');
    if (!fight) {
      const depotArrears=s.supply?.depotArrears && armyDrawsDepot(s,a)?s.supply.depotArrears:0;
      const cap=a.own==='ming'?moraleCap(Math.max(s.arrears,depotArrears)):1;
      const recovery=supplyOf(s,a)?.status==='short'?0:own?E.recoveryOwn:E.recoveryOther;
      a.mor=Math.min(cap,a.mor+recovery);
    }
    if (a.own !== 'jin' && !defending && !(a.own === 'liu' && owner === 'ming')) resizeArmy(a,a.sol*E.attrition);
    if (a.own === 'liu' && !fight && a.sol < growth.liuDailyGrowthLimit) {
      const total=a.sol*growth.liuDailyGrowth;
      if (a.comp) reinforce(a,total-a.sol);
      else a.sol=total;
    }
  }
}

export function spawnLiu(s: GameState, sol: number, lo: number, la: number,options:{source?:'levy'|'mutiny';hex?:number}={}) {
  const gen = rebels.generals.find(id => !s.generals[id].dead && (s.military?
    !officerArmy(s,id) && !s.generals[id].service?.captive && (s.generals[id].service?.woundedUntil ?? 0)<=s.day:!armyOfGen(s,id)));
  const name = gen ? s.generals[gen].n + '部' : '流寇';
  const a = spawn(s,{own:'liu',name,sol,q:E.revoltQuality,lo,la,gen});
  if(options.hex!==undefined) a.hex=a.home=options.hex;
  setOwner(s,a.hex,'liu');
  if(options.source!=='mutiny') recordUprising(s,a.hex,options.source==='levy');
  log(s,`${provinceOf(map.hexes[a.hex],s.owner[a.hex])}民变，${name}聚众${(sol/E.payrollUnit).toFixed(1)}万！`,'w');
  return a;
}

export function settleProvincialLevies(s:GameState) {
  const review=s.politics?.review, count=activeLevies(s).length;
  if(!review || !count) return;
  const rules=B.court.levyUnrest, provinces=new Map<string,City[]>();
  const occupied=new Set(s.armies.map(a=>a.hex)), towns=new Set(s.cities.map(c=>c.h));
  for(const c of s.cities) if(s.owner[c.h]==='ming' && c.development) {
    const name=unrestProvince(c.h), members=provinces.get(name) ?? [];
    members.push(c);
    provinces.set(name,members);
  }
  for(const [province,cities] of provinces) {
    const factor=cities.some(c=>cityIsDisaster(s,c))?rules.disasterMultiplier:1;
    const impact=provinceUnrest(review,province);
    for(const c of cities) {
      const d=c.development!, displaced=Math.floor(d.population*rules.refugeeRate*count*factor);
      d.population-=displaced;
      impact.refugees+=displaced;impact.available+=displaced;
    }
    if(impact.available<rules.bands) continue;
    const target=cities.filter(c=>c.development!.peace<rules.revoltPeace).sort((a,b)=>a.development!.peace-b.development!.peace)
      .map(c=>map.hexes[c.h].n.find(h=>s.owner[h]==='ming' && !towns.has(h) && !occupied.has(h) && unrestProvince(h)===province))
      .find(h=>h!==undefined);
    if(target===undefined || random(review)>=count*factor*rules.revoltChance) continue;
    impact.available-=rules.bands;
    const h=map.hexes[target];
    spawnLiu(s,rules.bands,h.lon,h.lat,{source:'levy',hex:target});
    occupied.add(target);
    log(s,`${province}加派致流民起事，${rules.bands} 人加入流寇。`,'w','revolt');
  }
}

export function monthly(s: GameState, emit?: EventSink, legacyCities=false, legacyDepot=false, legacyCapitalStores=false,
  calibratedRebels=false): void {
  const cab = CAB[s.cab], d = iso(s), army = ming(s);
  const tax = s.cities.filter(c => s.owner[c.h] === 'ming').reduce((sum,c) => sum + cityTax(s,c),0) * E.taxBase *
    (E.taxPeopleBase + E.taxPeopleScale * s.minxin / 100) *
    (E.taxStabilityBase + E.taxStabilityScale * s.wending / 100) * (1 + (cab.inc || 0) + s.shiwu);
  const active = decrees.filter(x => s.dec[x.id]);
  const add = active.reduce((sum,x) => sum+(s.politics && x.id==='liaoxiang'?B.court.levies.liaoxiang.silver:x.income ?? 0),0) +
    Object.entries(rules.flagIncome).reduce((sum,[flag,value]) => sum + (s.flags[flag] ? value : 0),0) +
    otherLevySilver(s) + diplomacyMonthly(s,id=>fire(s,id,emit));
  const up = mingPayroll(s), fixed = E.fixed;
  s.lastInc = {tax,add,up,fixed,net:tax+add-up-fixed};
  let payrollPaid=0;
  s.taicang += tax + add - fixed;
  if(s.politics?.review) s.politics.review.levyRevenue+=levyRevenue(s);
  const tributePaid=settlePeaceTribute(s);
  if(tributePaid) {
    s.lastInc.tributePaid=tributePaid;
    s.lastInc.net-=tributePaid;
  }
  if (s.taicang >= up) {
    s.taicang -= up;
    payrollPaid=up;
    if (s.arrears > 0 && s.taicang > up * E.repayRate) {
      const repayment=up * E.repayRate;
      s.taicang -= repayment;
      payrollPaid+=repayment;
      s.arrears--;
      log(s,'太仓稍裕，补发欠饷一月。','g');
    }
  } else {
    s.taicang = Math.max(0,s.taicang);
    s.arrears++;
    log(s,`太仓匮乏，九边欠饷已${s.arrears}月！`,'w');
  }
  if (s.military?.rebalanced) s.lastInc.payrollPaid=payrollPaid;
  const liuCities = s.cities.filter(c => s.owner[c.h] === 'liu').length;
  s.minxin = clamp(s.minxin - E.peopleDecay - (d >= E.famineYear ? E.famineDecay : 0) +
    active.reduce((sum,x) => sum + (x.people ?? 0),0) + (cab.mx || 0) - E.liuCityDecay * liuCities,0,100);
  s.wending = clamp(s.wending + (cab.wd || 0) + (s.wending < E.stabilityTarget ? E.stabilityRecovery : 0) -
    (s.arrears >= E.stabilityArrears ? E.stabilityPenalty : 0),0,100);
  const jinHold = s.cities.filter(c => c.own === 'ming' && s.owner[c.h] === 'jin').length;
  s.weiwang = clamp(s.weiwang - E.jinPrestigeDecay * jinHold + (s.weiwang < E.prestigeTarget ? E.prestigeRecovery : 0),0,100);
  const quality = cab.q;
  if (quality) for (const a of army) a.q = Math.min(1,a.q + quality);
  if (s.arrears >= E.mutinyArrears) for (const a of army) {
    if (random(s) >= E.mutinyChance) continue;
    const n = Math.round(a.sol * E.mutinyFraction), h = map.hexes[a.hex];
    resizeArmy(a,a.sol-n);
    if (h.lon < E.mutinyLongitude && n > E.mutinyMin) {
      spawnLiu(s,n,h.lon,h.lat,{source:'mutiny'});
      log(s,`「${a.name}」欠饷哗变，${n}人投入流寇！`,'w');
    } else log(s,`「${a.name}」欠饷哗变，逃亡${n}人。`,'w');
  }
  for (const a of s.armies) if (a.own === 'jin' && a.sol < E.jinGrowthLimit && !s.bat.includes(a.hex)) reinforce(a,E.jinGrowth);
  const revolt=calibratedRebels?B.rebelCalibration:E;
  if (d >= E.revoltStart && s.minxin < E.revoltPeople && random(s) < clamp((E.revoltPeople - s.minxin) / E.revoltChanceScale,0,revolt.revoltChanceLimit)) {
    const [lon,lat] = rebels.spots[Math.floor(random(s) * rebels.spots.length)];
    spawnLiu(s,Math.round(E.revoltBase + (E.revoltPeople - s.minxin) * revolt.revoltScale),lon,lat);
  }
  for (const x of Object.values(s.generals)) if (x.side === 'ming' && typeof x.av === 'string' && !x.unlocked && d >= x.av) {
    x.unlocked = true;
    log(s,`${x.n}可堪大用，已入武将名录。`,'y');
  }
  for (const minister of Object.values(CAB)) if (minister.av && d.slice(0,7) === minister.av.slice(0,7)) log(s,`${minister.n}可入阁。`,'y');
  const capitalRation=legacyDepot?undefined:settleSupplyMonth(s,false,legacyCapitalStores);
  settleCityMonth(s,legacyCities,capitalRation);
  settleProvincialLevies(s);
  if (legacyDepot) settleSupplyMonth(s,true);
  monthlyOfficers(s,id=>{
    if (s.politics) fileMotion(s,{issue:'arms',subject:id});
    fire(s,s.politics?'arms-court':'military-arms',emit);
  },a=>s.arrears>0 ||
    !!(s.supply?.depotArrears && armyDrawsDepot(s,a)));
  courtMonthly(s);
  monthlyEvents(s,emit);
}
