import decreeData from '../data/decrees.json' with { type: 'json' };
import { B } from './balance.ts';
import { executeCityOrder, governingElsewhere, recruitment, type CityOrder } from './cityEconomy.ts';
import { applyEffects, choose, matches, type Condition, type Effect, type EventSink } from './events.ts';
import { map } from './map.ts';
import { stances, type Stance } from './stances.ts';
import { order } from './pathfind.ts';
import { mayForage } from './supply.ts';
import { add, armyById, armyOfGen, CAB, cityAt, iso, log, ming, spawn, type GameState } from './state.ts';
import { canCommand, changeCommander, executeOfficer, officerArmy, refuseMarch, type OfficerAction } from './officers.ts';
import { mergeFormations, reinforce, resizeArmy, transferFormation, troopTypes, type Troop } from './troops.ts';
import { submitMotion } from './court.ts';
import { foreignOrder, type ForeignAction } from './diplomacy.ts';
import type { Motion } from './politics.ts';

interface Decree { id: string; name: string; description: string; toggle?: boolean; excludes?: string[]; when?: Condition; effects?: Effect[] }
export const decrees = decreeData as Decree[];
export const canDecree = (s: GameState, d: Decree) => !d.when || matches(s,d.when);

export type Command =
  | CityOrder
  | { type: 'move'; armyId: number; targetHex: number }
  | { type: 'moveGroup'; armyIds: number[]; targetHex: number }
  | { type: 'stop' | 'cut' | 'split' | 'merge'; armyId: number }
  | { type: 'recruit'; targetHex: number; troop?: Troop }
  | { type: 'stance'; armyId: number; stance: Stance }
  | { type: 'forage'; armyId: number; enabled: boolean }
  | { type: 'assign' | 'deputy'; armyId: number; general: string }
  | { type: 'officer'; general: string; action: OfficerAction }
  | { type: 'motion'; motion:Motion; force?:true }
  | { type: 'foreign'; action:ForeignAction; targetArmy?:number }
  | { type: 'cabinet' | 'decree'; id: string }
  | { type: 'choose'; event: string; option: number };

const R = B.orders;
export function execute(s: GameState, c: Command, emit?: EventSink, legacyCities=false,resolvingOrders=false): boolean {
  if (s.over) return false;
  if (c.type === 'choose') return choose(s,c.event,c.option);
  if (s.modal) return false;
  if (c.type==='motion') return submitMotion(s,c.motion,c.force);
  if (c.type==='foreign') return foreignOrder(s,c.action,c.targetArmy);
  if ('city' in c) return executeCityOrder(s,c,legacyCities);
  if (c.type === 'moveGroup') {
    if (!map.hexes[c.targetHex]) return false;
    let moved = false;
    for (const armyId of c.armyIds) {
      if (execute(s,{type:'move',armyId,targetHex:c.targetHex},emit,legacyCities,resolvingOrders)) moved = true;
    }
    if (!moved && c.armyIds.length) log(s,'此处无法抵达。','w');
    return moved;
  }
  if (c.type === 'cabinet') {
    const minister = Object.hasOwn(CAB,c.id) && CAB[c.id];
    if (!minister || c.id === s.cab || governingElsewhere(s,c.id) || s.day < s.cabCd || (minister.av && iso(s) < minister.av)) return false;
    s.cab = c.id; s.cabCd = s.day + R.cabinetDays;
    add(s,'wending',R.cabinetStability);
    log(s,`拜${minister.n}为内阁首辅。`,'y');
    return true;
  }
  if (c.type === 'decree') {
    const d = decrees.find(item => item.id === c.id);
    if (!d || !canDecree(s,d)) return false;
    if (s.politics && c.id==='liaoxiang') return submitMotion(s,{issue:'liaoxiang'});
    if (d.toggle) {
      s.dec[d.id] = !s.dec[d.id];
      if (s.dec[d.id]) for (const other of d.excludes ?? []) s.dec[other] = false;
      log(s,(s.dec[d.id] ? '颁行' : '停止') + d.name + '。','y');
    } else applyEffects(s,d.effects ?? [],emit);
    return true;
  }
  if (c.type === 'recruit') {
    const city = cityAt(s,c.targetHex);
    if (!city) return false;
    const troop=c.troop ?? 'regular';
    const {existing,recruits,silver,blocked}=recruitment(s,city,troop);
    if (blocked) return false;
    add(s,'taicang',-silver);
    if (city.development) {
      if (troop==='guard') city.development.households!-=recruits;
      else city.development.population-=recruits;
    }
    if (troop==='retinue' && existing?.gen) {
      const service=s.generals[existing.gen].service!;
      service.raised=(service.raised ?? 0)+recruits;
    }
    if (existing) {
      existing.q = (existing.q * existing.sol + R.recruitQuality * recruits) / (existing.sol + recruits);
      reinforce(existing,recruits,troop);
    } else {
      const h = map.hexes[city.h];
      spawn(s,{own:'ming',name:city.n+'新军',sol:recruits,q:R.recruitQuality,lo:h.lon,la:h.lat,mor:R.recruitMorale,troop}).hex = city.h;
    }
    log(s,s.military?`${city.n}募集${troopTypes[troop].name} ${recruits} 人。`:
      city.development?`${city.n}招募了 ${recruits} 人。`:`${city.n}募兵五千。`,'y');
    return true;
  }
  if (c.type==='officer') return s.politics && c.action==='jail'?submitMotion(s,{issue:'discipline',subject:c.general}):
    executeOfficer(s,c.general,c.action);
  if (!('armyId' in c)) return false;
  const a = armyById(s,c.armyId);
  if (!a || a.own !== 'ming') return false;
  switch (c.type) {
    case 'move': {
      const ordered=order(s,a,c.targetHex);
      if (ordered && a.path.length && resolvingOrders && refuseMarch(s,a)) { a.path=[]; a.prog=0; }
      return ordered;
    }
    case 'stance':
      if (!Object.hasOwn(stances,c.stance)) return false;
      a.stance=c.stance;
      return true;
    case 'forage':
      if (!s.supply || (c.enabled && !mayForage(s,a))) return false;
      if (c.enabled) a.forages=true;
      else delete a.forages;
      return true;
    case 'stop': a.path = []; a.prog = 0; return true;
    case 'cut': {
      const n = Math.round(a.sol * R.cutFraction);
      resizeArmy(a,a.sol-n); a.q = Math.min(1,a.q + R.cutQuality);
      log(s,`「${a.name}」裁汰老弱${n}人。`,'y');
      return true;
    }
    case 'split': {
      if (a.sol < R.splitMinimum) return false;
      const n = Math.round(a.sol / 2), h = map.hexes[a.hex];
      const detachment=spawn(s,{own:'ming',name:a.name+'·偏师',sol:n,q:a.q,lo:h.lon,la:h.lat,mor:a.mor});
      detachment.hex=a.hex;
      transferFormation(a,detachment,n);
      if(a.surrendered) detachment.surrendered={since:a.surrendered.since};
      return true;
    }
    case 'merge': {
      const others = ming(s).filter(b => b.hex === a.hex && b !== a);
      if (!others.length || a.surrendered || others.some(b=>b.surrendered)) return false;
      for (const b of others) {
        const total = a.sol + b.sol;
        a.q = (a.q*a.sol + b.q*b.sol)/total;
        a.mor = (a.mor*a.sol + b.mor*b.sol)/total;
        mergeFormations(a,b);
      }
      s.armies = s.armies.filter(b => b.sol > 0);
      return true;
    }
    case 'assign':
    case 'deputy': {
      const gen = s.generals[c.general], old = a.gen ? s.generals[a.gen] : null;
      if (!gen?.unlocked || gen.dead || gen.side !== 'ming' || (s.military?
        !canCommand(s,gen) || officerArmy(s,gen.id):armyOfGen(s,gen.id)) ||
          (s.cityEconomy?.officials[gen.id] && governingElsewhere(s,gen.id))) return false;
      if (c.type==='deputy') {
        if (!s.military) return false;
        a.deputy=gen.id;
        log(s,`以${gen.n}为「${a.name}」副将。`,'y');
        return true;
      }
      changeCommander(s,a,gen.id);
      log(s,`以${gen.n}统「${a.name}」${old ? '，'+old.n+'回京候用' : ''}。`,'y');
      return true;
    }
  }
}
