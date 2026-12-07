import { canDefend, hostile } from './relations.ts';
import { B, clamp } from './balance.ts';
import { cityCaptured, cityDefenseLoss, cityFort, hasCityDefense } from './cityEconomy.ts';
import { map, provinceOf, T, type Side } from './map.ts';
import { enterHex, type EntryObserver } from './movement.ts';
import { stanceOf } from './stances.ts';
import { canEnter } from './pathfind.ts';
import { random } from './rng.ts';
import { battleExperience, canCommand, combatOfficer } from './officers.ts';
import { formationPower, matchup, reinforce, resizeArmy, troopShares } from './troops.ts';
import { recordJinResult } from './diplomacy.ts';
import { cityAt, cityById, endGame, log, setOwner, SIDE, type Army, type City, type GameState } from './state.ts';

import type { BattleDay } from './turnReport.ts';

const C = B.combat;
export function power(s: GameState, a: Army, defending: boolean, id: number): number {
  const candidate = a.gen ? s.generals[a.gen] : null;
  const general=candidate && (!s.military || canCommand(s,candidate))?candidate:null;
  let result = a.sol * a.q * (C.moraleBase + C.moraleScale * a.mor) *
    (1 + (general ? (defending ? general.d : general.a) : 0) * C.general);
  if (defending) {
    const h = map.hexes[id], c = cityAt(s,id);
    result *= T[h.terrain].d + (h.river ? C.river : 0);
    if (c && canDefend(s,a.own,s.owner[id]) && (s.owner[id]!==a.own || hasCityDefense(s,c,a))) result *= 1 + cityFort(c) * C.fort;
    if (h.wall && a.own === 'ming') result *= C.wall;
    if ((c || h.pass) && stanceOf(a)==='hold') result *= B.stances.holdDefense;
  }
  return result*formationPower(s,a,defending,id)*(general?.service?.monitored?B.military.monitorPower:1);
}

export function retreat(s: GameState, a: Army, entered?: EntryObserver): number | null {
  let best = -1, score = -Infinity;
  for (const next of map.hexes[a.hex].n) {
    if (!canEnter(s,a.own,next) || s.armies.some(b => b.hex === next && hostile(s,a.own,b.own))) continue;
    const value = (s.owner[next] === a.own ? C.preferredRetreat : 0) + random(s) * C.retreatNoise -
      T[map.hexes[next].terrain].m * C.retreatTerrain;
    if (value > score) { best = next; score = value; }
  }
  if (best < 0) { resizeArmy(a,0); return null; }
  a.hex = best;
  entered?.(a,s.owner[best]);
  a.path = [];
  a.prog = 0;
  a.routed = C.routeDays;
  a.mor = Math.max(C.moraleFloor,a.mor);
  return best;
}

function soldiers(army: Army[]) { return army.reduce((total,a) => total + a.sol, 0); }
function weightedMorale(army: Army[]) {
  return army.reduce((total,a) => total + a.mor * a.sol, 0) / Math.max(1,soldiers(army));
}
function hit(army: Army[], loss: number) {
  const total = soldiers(army);
  for (const a of army) {
    const share = Math.min(a.sol,loss * a.sol / total);
    resizeArmy(a,a.sol-share);
    a.mor = clamp(a.mor - share / Math.max(1,a.sol) * C.shock - C.fatigue);
  }
}

export function battles(s: GameState, entered?: EntryObserver, observed?: (b: BattleDay) => void,
  mainArmyLost?: (army: Army) => void): void {
  const mainEngagements = new Set<number>();
  const pursuits = new Map<Army,number>();
  const initialLeaders=s.military?new Set(s.armies.filter(a=>a.gen)):undefined;
  const oppositionAtBattle=new Map<Army,Side>();
  const decided=new Set<Army>();
  function withdraw(a: Army, opposition: Army[], enemy:Side, decisive=false) {
    const place=a.hex;
    const destination=retreat(s,a,entered);
    if (s.military && (decisive || a.sol<C.disbandBelow)) {
      combatOfficer(s,a,enemy,true,a.sol<C.disbandBelow,false,place);
      decided.add(a);
    }
    if (destination===null) return;
    for (const b of opposition) {
      if (stanceOf(b)==='pursue' && (b.pursuits ?? 0)<B.stances.pursueLimit &&
          !pursuits.has(b) && canEnter(s,b.own,destination)) pursuits.set(b,destination);
    }
  }
  const byHex = new Map<number,Army[]>();
  for (const a of s.armies) {
    const group = byHex.get(a.hex);
    if (group) group.push(a);
    else byHex.set(a.hex,[a]);
  }
  s.bat = [];
  for (const [id, group] of byHex) {
    const owner=s.owner[id];
    const defendingTogether=!!s.politics && owner!=='sea' && group.some(a=>a.own===owner);
    const party=(army:Army):Side=>defendingTogether && canDefend(s,army.own,owner) &&
      group.every(other=>!hostile(s,owner,other.own) || hostile(s,army.own,other.own))?owner:army.own;
    const sides = [...new Set(group.map(party))];
    const A = sides.find(a => sides.some(b => hostile(s,a,b)));
    const Z = A && sides.find(b => hostile(s,A,b));
    if (!A || !Z) continue;
    const aSide=group.filter(a=>party(a)===A),zSide=group.filter(a=>party(a)===Z);
    if (s.military) for (const a of group) {
      if (party(a)===A) oppositionAtBattle.set(a,Z);
      if (party(a)===Z) oppositionAtBattle.set(a,A);
    }
    s.bat.push(id);
    if (mainArmyLost) for (const a of group) {
      if (a.own==='ming' && (a.mainEngagement || a.sol>=B.turns.mainArmy)) mainEngagements.add(a.id);
    }
    const beforeA=observed?soldiers(aSide):0, beforeZ=observed?soldiers(zSide):0;
    function record(winner: Side | null) {
      if (!A || !Z || !observed) return;
      const survivors=(side: Army[])=>side.reduce((sum,a)=>sum+(a.sol>=C.disbandBelow?a.sol:0),0);
      observed({hex:id,sides:[A,Z],losses:[beforeA-survivors(aSide),beforeZ-survivors(zSide)],winner});
    }
    const attackers = aSide.filter(a=>a.routed<=0);
    const opponents = zSide.filter(a=>a.routed<=0);
    if (!attackers.length || !opponents.length) {
      for (const a of group.filter(a => (party(a)===A || party(a)===Z) && a.routed>0)) {
        resizeArmy(a,a.sol*C.chasedStrength);
        const side=party(a);
        withdraw(a,side===A ? opponents : attackers,side===A?Z:A);
      }
      record(attackers.length?A:opponents.length?Z:null);
      continue;
    }
    const defender = canDefend(s,A,owner) ? A : canDefend(s,Z,owner) ? Z :
      Math.min(...attackers.map(a => a.arr)) <= Math.min(...opponents.map(a => a.arr)) ? A : Z;
    const city=cityAt(s,id);
    const sharesA=troopShares(attackers,!!city && canDefend(s,A,owner)),sharesZ=troopShares(opponents,!!city && canDefend(s,Z,owner));
    const pA = attackers.reduce((p,a) => p + power(s,a,defender === A,id),0)*matchup(s,sharesA,sharesZ);
    const pZ = opponents.reduce((p,a) => p + power(s,a,defender === Z,id),0)*matchup(s,sharesZ,sharesA);
    const first=!s.battleRecords[id];
    const rec = s.battleRecords[id] ??= {A, B: Z, la: 0, lb: 0};
    const defenseLoss=city?cityDefenseLoss(city):0;
    const lossZ = pA * C.dailyLoss * (C.varianceMin + random(s) * (C.varianceMax - C.varianceMin))*(owner===A?1+defenseLoss:1);
    const lossA = pZ * C.dailyLoss * (C.varianceMin + random(s) * (C.varianceMax - C.varianceMin))*(owner===Z?1+defenseLoss:1);
    hit(attackers,lossA); hit(opponents,lossZ);
    rec.la += lossA; rec.lb += lossZ;
    const mA = weightedMorale(attackers), mZ = weightedMorale(opponents);
    if (mA >= C.defeatMorale && mZ >= C.defeatMorale) {
      for(const a of [...attackers,...opponents]) battleExperience(s,a,first,false,false);
      record(null); continue;
    }
    const loser = mA < mZ ? A : Z, winner = loser === A ? Z : A;
    if ((winner==='jin' && loser==='ming') || (winner==='ming' && loser==='jin')) recordJinResult(s,id,winner,'battle');
    const place = cityAt(s,id)?.n ?? provinceOf(map.hexes[id],owner);
    const wl = Math.round((winner === A ? rec.la : rec.lb) / 100) / 100;
    const ll = Math.round((loser === A ? rec.la : rec.lb) / 100) / 100;
    log(s,`${place}之战：${SIDE[winner].n}胜，${SIDE[loser].n}败退。${SIDE[winner].n}折损${wl}万，${SIDE[loser].n}折损${ll}万。`,
      winner === 'ming' ? 'g' : loser === 'ming' ? 'w' : '');
    if (loser === 'ming') s.weiwang = clamp(s.weiwang - C.defeatPrestige,0,100);
    if (winner === 'ming' && ll > C.victoryLossWan) s.weiwang = clamp(s.weiwang + C.victoryPrestige,0,100);
    for (const a of [...attackers,...opponents]) {
      const side=party(a);
      battleExperience(s,a,first,side===winner,side===loser);
      if (side===winner) combatOfficer(s,a,loser,false,false,true,id);
    }
    for (const a of loser === A ? attackers : opponents) withdraw(a,winner===A ? attackers : opponents,winner,true);
    record(winner);
    delete s.battleRecords[id];
  }
  for (const [a,destination] of pursuits) {
    if (a.sol<C.disbandBelow || a.routed>0) continue;
    enterHex(s,a,destination,entered);
    a.path=[]; a.prog=0; a.pursuits=(a.pursuits ?? 0)+1;
  }
  for (const id of Object.keys(s.battleRecords)) if (!s.bat.includes(+id)) delete s.battleRecords[+id];
  if (mainArmyLost) for (const a of s.armies) {
    if (mainEngagements.has(a.id)) a.mainEngagement=true;
    else delete a.mainEngagement;
  }
  // 丁口不足时建成的小部队可集结，实际参战后仍执行原有溃散门槛。
  const disband=(a:Army)=>a.sol<C.disbandBelow &&
    (!s.cityEconomy || a.start>=C.disbandBelow || a.sol<=0 || s.bat.includes(a.hex) || a.routed>0);
  for (const a of s.armies.filter(disband)) {
    if (a.mainEngagement) mainArmyLost?.(a);
    log(s,`${SIDE[a.own].n}「${a.name}」溃散。`,a.own === 'ming' ? 'w' : 'g');
    const enemy=oppositionAtBattle.get(a);
    if (enemy && !decided.has(a)) combatOfficer(s,a,enemy,true,true);
    // 原型的空分支仍消耗一次随机数。
    if (initialLeaders?.has(a) ?? a.gen) random(s);
  }
  s.armies = s.armies.filter(a=>!disband(a));
}

export function capture(s: GameState, c: City, side: Side, attackers: Army[],calibratedRebels=false): void {
  const old = s.owner[c.h], major = c.fort >= C.majorFort;
  if ((side==='jin' && old==='ming') || (side==='ming' && old==='jin')) recordJinResult(s,c.h,side,'city');
  setOwner(s,c.h,side);
  if (old!=='sea') cityCaptured(s,c,old,side);
  c.siege = 0;
  log(s,`${c.n}${side === 'ming' ? '光复' : '陷落'}，归${SIDE[side].n}。`,side === 'ming' ? 'g' : old === 'ming' ? 'w' : '');
  if (old === 'ming') {
    s.minxin = clamp(s.minxin - (major ? C.majorUnrest : C.minorUnrest),0,100);
    s.weiwang = clamp(s.weiwang - (major ? C.majorPrestige : C.minorPrestige),0,100);
  }
  if (side === 'ming' && old === 'jin') s.weiwang = clamp(s.weiwang + C.recapturePrestige,0,100);
  if (side === 'liu') reinforce(attackers[0],calibratedRebels?B.rebelCalibration.liuCaptureRecruits:C.liuCaptureRecruits);
  if (c.id === 'jingshi' && side !== 'ming') endGame(s,'京师失陷');
  if (side === 'ming' && s.owner[cityById(s,'shenyang').h] === 'ming' && s.owner[cityById(s,'liaoyang').h] === 'ming') endGame(s,'光复辽东');
}

export function sieges(s: GameState, capitalSiege?: () => void,calibratedRebels=false): void {
  for (const c of s.cities) {
    const owner = s.owner[c.h];
    const here = s.armies.filter(a => a.hex === c.h && a.routed <= 0);
    const attackers = here.filter(a => hostile(s,a.own,owner));
    if (attackers.length && !here.some(a => canDefend(s,a.own,owner))) {
      if (c.id==='jingshi' && owner==='ming') capitalSiege?.();
      const p = attackers.reduce((sum,a) => sum + a.sol * a.q * (C.siegeBase + C.siegeMorale * a.mor),0);
      const fort=cityFort(c);
      const hungry=s.supply?.weekly?.sieges[c.h]?B.supply.hungrySiegeSpeed:1;
      c.siege += hungry * p / (fort * fort * C.siegeScale * (c.id === 'jingshi' ? C.capitalSiege : 1));
      if (c.siege >= 1) capture(s,c,attackers[0].own,attackers,calibratedRebels);
    } else c.siege = Math.max(0,c.siege - C.siegeDecay);
  }
}
