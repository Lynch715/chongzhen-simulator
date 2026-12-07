import registry from '../data/event-index.json' with { type: 'json' };
import disasterData from '../data/city-disasters.json' with { type: 'json' };
import { B, clamp } from './balance.ts';
import { cityDisaster, examBonus, registerExamOfficial, removeCityBuilding, type Building } from './cityEconomy.ts';
import { spawnLiu } from './economy.ts';
import { map, type Owner, type Side } from './map.ts';
import { order } from './pathfind.ts';
import { random } from './rng.ts';
import { add, armyOfGen, cityById, iso, log, spawn, type Army, type GameState, type LogColor, type Resource, type Spawn } from './state.ts';
import { canCommand, changeCommander, executeOfficer, initialOfficerService, loseOfficer, type OfficerAction } from './officers.ts';
import { resizeArmy } from './troops.ts';
import { foreignOrder, type ForeignAction } from './diplomacy.ts';
import { fileMotion } from './court.ts';
import type { MotionId } from './politics.ts';
import { hostile } from './relations.ts';

type Stat = Resource | 'arrears';
interface ArmySelector { name?: string; general?: string; side?: Side; near?: { city: string; radius: number }; all?: boolean }
type ArmyField = 'mor' | 'sol' | 'q';
type ArmyNumbers = Partial<Record<ArmyField,number>>;

export type Condition =
  | { all: Condition[] } | { any: Condition[] } | { not: Condition }
  | { dayGte: number } | { dateGte: string } | { flag: string } | { fired: string }
  | { statGte: Partial<Record<Stat,number>> } | { statLt: Partial<Record<Stat,number>> }
  | { enemyNear: { city: string; side: Side; radius: number } }
  | { generalActive: string } | { armyExists: ArmySelector }
  | { cityOwner: { city: string; side: Owner } } | { cooldownReady: string };

export type Effect =
  | { add: Partial<Record<Resource,number>> } | { addIncomeRate: number }
  | { spawnArmy: Spawn } | { spawnRebels: { sol: number; lo: number; la: number } }
  | { unlockGeneral: string } | { killGeneral: string } | { setFlag: string } | { markFired: string }
  | { schedule: { days: number; event?: string; effects?: Effect[] } } | { openEvent: string }
  | { if: Condition; then: Effect[]; else?: Effect[] }
  | { fortify: { cities: string[]; by: number } } | { cooldown: { id: string; days: number } }
  | { log: { text: string; color?: LogColor } }
  | { removeBuilding: Building }
  | { officerOrder: { general:string; action:OfficerAction } }
  | { courtAgenda:MotionId } | { foreignOrder:ForeignAction }
  | { examGeneral: { names: string[]; trait: string; min: number; max: number } }
  | { army: { select: ArmySelector; set?: ArmyNumbers & { gen?: string | null }; add?: ArmyNumbers; multiply?: ArmyNumbers; min?: ArmyNumbers; max?: ArmyNumbers; moveTo?: string } };
export interface EventDefinition {
  id: string; title: string; subtitle?: string; text: string; priority?: number;
  when?: Condition; dates?: string[];
  civilExam?: string[];
  monthly?: { chance: number; before?: Condition; after?: Condition };
  options: { title: string; summary?: string; effects: Effect[]; militaryEffects?:Effect[]; militarySummary?:string }[];
}

export const events = registry as unknown as EventDefinition[];
const byId = new Map(events.map(e => [e.id,e]));
export const eventById = (id: string) => byId.get(id);
const disasters:Record<string,{regions:string[];reliefOption:string}>=disasterData.events;

export function checkAcademyEvent(s:GameState,emit?:EventSink) {
  if (!s.cityEconomy || s.over || s.fired['academy-debate'] || !s.flags.donglin) return;
  const schools=s.cities.filter(c=>s.owner[c.h]==='ming' && c.development?.buildings.includes('academy')).length;
  if (schools>=B.cities.academy.influenceCount && random(s)<B.cities.academy.debateChance) fire(s,'academy-debate',emit);
}

function selectArmies(s: GameState, selector: ArmySelector): Army[] {
  const near = selector.near, center = near && cityById(s,near.city).h;
  const selection = s.armies.filter(a => (!selector.name || a.name === selector.name) &&
    (!selector.general || a.gen === selector.general) && (!selector.side || a.own === selector.side) &&
    (!near || map.distance(a.hex,center!) <= near.radius));
  return selector.all ? selection : selection.slice(0,1);
}
export function matches(s: GameState, c: Condition): boolean {
  if ('all' in c) return c.all.every(item => matches(s,item));
  if ('any' in c) return c.any.some(item => matches(s,item));
  if ('not' in c) return !matches(s,c.not);
  if ('dayGte' in c) return s.day >= c.dayGte;
  if ('dateGte' in c) return iso(s) >= c.dateGte;
  if ('flag' in c) return Boolean(s.flags[c.flag]);
  if ('fired' in c) return Boolean(s.fired[c.fired]);
  if ('statGte' in c) return Object.entries(c.statGte).every(([k,v]) => s[k as Stat] >= v);
  if ('statLt' in c) return Object.entries(c.statLt).every(([k,v]) => s[k as Stat] < v);
  if ('enemyNear' in c) {
    const {city,side,radius} = c.enemyNear;
    if (s.politics && !hostile(s,'ming',side)) return false;
    return selectArmies(s,{side,near:{city,radius}}).length > 0;
  }
  if ('generalActive' in c) return Boolean(armyOfGen(s,c.generalActive)) && (!s.military || canCommand(s,s.generals[c.generalActive]));
  if ('armyExists' in c) return selectArmies(s,c.armyExists).length > 0;
  if ('cityOwner' in c) return s.owner[cityById(s,c.cityOwner.city).h] === c.cityOwner.side;
  if ('cooldownReady' in c) return (s.cool[c.cooldownReady] ?? -1) <= s.day;
  throw new Error('未知事件条件');
}

export type EventSink = (id: string) => void;

function apply(s: GameState, e: Effect, emit?: EventSink): void {
  if ('add' in e) {
    for (const [key,value] of Object.entries(e.add)) add(s,key as Resource,value);
  } else if ('addIncomeRate' in e) s.shiwu += e.addIncomeRate;
  else if ('spawnArmy' in e) spawn(s,e.spawnArmy);
  else if ('spawnRebels' in e) {
    const {sol,lo,la} = e.spawnRebels;
    spawnLiu(s,sol,lo,la);
  } else if ('unlockGeneral' in e) s.generals[e.unlockGeneral].unlocked = true;
  else if ('killGeneral' in e) {
    const g=s.generals[e.killGeneral];
    if (!g.dead) { g.dead=true;loseOfficer(s,g); }
  }
  else if ('setFlag' in e) s.flags[e.setFlag] = true;
  else if ('markFired' in e) s.fired[e.markFired] = true;
  else if ('schedule' in e) {
    const {days,event,effects} = e.schedule;
    s.sched.push({d:s.day + days,effects:event ? [{openEvent:event}] : (effects ?? [])});
  } else if ('openEvent' in e) fire(s,e.openEvent,emit);
  else if ('if' in e) applyEffects(s,matches(s,e.if) ? e.then : (e.else ?? []),emit);
  else if ('fortify' in e) for (const city of e.fortify.cities) cityById(s,city).fort += e.fortify.by;
  else if ('cooldown' in e) s.cool[e.cooldown.id] = s.day + e.cooldown.days;
  else if ('log' in e) log(s,e.log.text,e.log.color);
  else if ('removeBuilding' in e) removeCityBuilding(s,e.removeBuilding);
  else if ('officerOrder' in e) executeOfficer(s,e.officerOrder.general,e.officerOrder.action);
  else if ('courtAgenda' in e) fileMotion(s,{issue:e.courtAgenda});
  else if ('foreignOrder' in e) foreignOrder(s,e.foreignOrder);
  else if ('examGeneral' in e) {
    const {names,trait,min,max} = e.examGeneral;
    const index = Object.keys(s.generals).filter(key => key.startsWith('jinshi')).length;
    const graduates=B.cities.examEntrants+examBonus(s);
    for (let offset=0;offset<graduates;offset++) {
      const count=index+offset, id='jinshi'+count, n=names[count%names.length];
      s.generals[id] = {id,n,a:min+Math.floor(random(s)*(max-min+1)),d:min+Math.floor(random(s)*(max-min+1)),
        side:'ming',tr:trait,av:0,unlocked:true,dead:false,...(s.military?{service:initialOfficerService()}: {})};
      registerExamOfficial(s,id,n);
      log(s,s.cityEconomy?`新科进士${n}可任知府或军职。`:`新科进士${n}通晓兵事，可授军职。`,'y');
    }
  } else if ('army' in e) {
    const {select,set,add,multiply,min,max,moveTo} = e.army;
    for (const a of selectArmies(s,select)) {
      for (const key of ['mor','sol','q'] as const) {
        if (set?.[key] === undefined && add?.[key] === undefined && multiply?.[key] === undefined && min?.[key] === undefined && max?.[key] === undefined) continue;
        const value = clamp(((set?.[key] ?? a[key]) + (add?.[key] ?? 0)) * (multiply?.[key] ?? 1),
          min?.[key] ?? -Infinity,max?.[key] ?? Infinity);
        if (key==='sol') resizeArmy(a,value);
        else a[key]=value;
      }
      if (set?.gen !== undefined) changeCommander(s,a,set.gen);
      if (moveTo) order(s,a,cityById(s,moveTo).h);
    }
  } else throw new Error('未知事件效果');
}
export function applyEffects(s: GameState, effects: Effect[], emit?: EventSink): void {
  for (const effect of effects) apply(s,effect,emit);
}
export function fire(s: GameState, id: string, emit?: EventSink): void {
  if (!eventById(id)) throw new Error(`未知奏折事件：${id}`);
  if (s.over) return;
  if (disasters[id]) cityDisaster(s,disasters[id].regions);
  if (emit) emit(id);
  else s.modal = id;
  s.fired[id] = true;
}
export function choose(s: GameState, id: string, index: number): boolean {
  if (s.modal !== id) return false;
  return applyEventOption(s,id,index);
}
export function applyEventOption(s: GameState, id: string, index: number, emit?: EventSink): boolean {
  const event = eventById(id), option = event?.options[index];
  if (!event || !option) return false;
  s.modal = null;
  applyEffects(s,(s.military && option.militaryEffects) || option.effects,emit);
  if (s.cityEconomy && event.civilExam?.length && !option.effects.some(e=>'examGeneral' in e)) {
    const names=event.civilExam, prior=Object.keys(s.cityEconomy.officials).filter(id=>id.startsWith('civil-exam-')).length;
    const number=B.cities.examEntrants+examBonus(s);
    for (let i=0;i<number;i++) registerExamOfficial(s,'civil-exam-'+(prior+i),names[(prior+i)%names.length]);
    log(s,`殿试选出 ${number} 名待任文臣，可任知府。`,'y');
  }
  const disaster=disasters[id];
  if (disaster && disaster.reliefOption===option.title) cityDisaster(s,disaster.regions,true);
  log(s,`【${event.title}】${option.title}`,'y');
  return true;
}
export function checkEvents(s: GameState, emit?: EventSink): void {
  if (s.modal || s.over) return;
  const d = iso(s);
  for (const e of events) {
    if (e.dates) {
      const due = e.dates.find(r => d >= r && !s.fired[e.id + r] && d < r.slice(0,4) + '-12');
      if (due) { s.fired[e.id + due] = true; fire(s,e.id,emit); return; }
    } else if (e.when && !s.fired[e.id] && matches(s,e.when)) { fire(s,e.id,emit); return; }
  }
}
export function monthlyEvents(s: GameState, emit?: EventSink): void {
  for (const {id,monthly} of events) {
    if (!monthly || (monthly.before && !matches(s,monthly.before))) continue;
    if (random(s) >= monthly.chance || (monthly.after && !matches(s,monthly.after))) continue;
    fire(s,id,emit);
    return;
  }
}
export function runSchedule(s: GameState, emit?: EventSink): void {
  for (let i = s.sched.length - 1; i >= 0; i--) {
    if (s.sched[i].d <= s.day) applyEffects(s,s.sched.splice(i,1)[0].effects,emit);
  }
}
