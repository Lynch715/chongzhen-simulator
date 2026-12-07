import cities from '../data/cities.json' with { type: 'json' };
import generals from '../data/generals.json' with { type: 'json' };
import armies from '../data/armies-1627.json' with { type: 'json' };
import decreeData from '../data/decrees.json' with { type: 'json' };
import cabinet from '../data/cabinet.json' with { type: 'json' };
import sides from '../data/sides.json' with { type: 'json' };
import { B, clamp } from './balance.ts';
import { baseHexCount, map, type Owner, type Side } from './map.ts';
import type { CityDevelopment, CityEconomy, CityRank } from './cityEconomy.ts';
import type { Stance } from './stances.ts';
import type { SupplyState } from './supply.ts';
import type { Effect } from './events.ts';
import { initializeFormation, payrollEquivalent, type FormationBase, type Composition, type Troop } from './troops.ts';
import type { MilitaryState, OfficerService } from './officers.ts';
import type { PacificTerms, Politics } from './politics.ts';

export const SIDE = sides;
interface Minister { n: string; d: string; av?: string; wd?: number; inc?: number; mx?: number; q?: number }
export const CAB: Record<string, Minister> = cabinet;
export type Resource = 'taicang' | 'neitang' | 'minxin' | 'wending' | 'weiwang';
export interface City { id: string; n: string; lo: number; la: number; fort: number; tax: number; own: Side; h: number; siege: number; development?: CityDevelopment }
export type CitySpec = Omit<City,'h'|'siege'|'development'> & {rank: CityRank; tags?: string[]; southern?: boolean};
export const citySpecs=cities as CitySpec[];
export interface General { id: string; n: string; a: number; d: number; side: Side; tr: string; av: string | number; unlocked: boolean; dead: boolean; service?:OfficerService }
export interface Army {
  id: number; own: Side; name: string; sol: number; q: number; mor: number; gen: string | null;
  hex: number; home: number; path: number[]; prog: number; routed: number; arr: number;
  stance?: Stance; pursuits?: number; mainEngagement?: true; forages?: true;
  comp?: Composition; formationBase?: FormationBase; experience?:number; deputy?:string;
  surrendered?:PacificTerms;
  spd: number; ai: { ph: 'pass' | 'tgt' | 'home' | 'idle'; st?: number } | null; start: number;
}
export type LogColor = '' | 'g' | 'y' | 'w';
export type LogKind = 'general' | 'warning' | 'weekly' | 'monthly' | 'construction' | 'promotion' | 'revolt' | 'supply' | 'officer' | 'court' | 'diplomacy';
export type Ending = '光复辽东' | '熬过甲申' | '京师失陷';
export interface Income { tax: number; add: number; up: number; fixed: number; net: number; payrollPaid?:number; tributePaid?:number }
export interface GameState {
  day: number; rng: number; taicang: number; neitang: number; minxin: number; wending: number; weiwang: number;
  arrears: number; cab: string; cabCd: number; dec: Record<string, boolean>; flags: Record<string, boolean>;
  fired: Record<string, boolean>; sched: { d: number; effects: Effect[] }[]; armies: Army[]; nid: number;
  log: { d: string; m: string; c: LogColor; kind: LogKind }[];
  jin: { mode: 'home' | 'raid' | 'siege'; last: number; end: number; pass?: number; armies: number[] };
  over: boolean; why: Ending | null; lastInc: Income | null; shiwu: number; cool: Record<string, number>;
  modal: string | null; owner: Owner[]; ownerRevision: number; cities: City[]; generals: Record<string, General>;
  bat: number[]; battleRecords: Record<number, { A: Side; B: Side; la: number; lb: number }>;
  cityEconomy?: CityEconomy;
  supply?: SupplyState;
  military?: MilitaryState;
  politics?: Politics;
}

export function newGame(seed = 1627): GameState {
  const occupied = new Set<number>();
  const placed = citySpecs.filter(city=>!city.southern).map(({rank: _rank,tags: _tags,southern: _south,...city})=>{
    const province = map.cityProvinces[city.id];
    const available = (x: typeof map.hexes[number]) => x.i<baseHexCount && x.terrain !== 'sea' && !occupied.has(x.i);
    const sameProvince = province ? map.nearest(city.lo,city.la,x => available(x) && x.province === province) : -1;
    const h = sameProvince >= 0 ? sameProvince : map.nearest(city.lo,city.la,available);
    if (h < 0) throw new Error(`未能安置城池：${city.n}`);
    occupied.add(h);
    return {...city, h, siege: 0};
  });
  const seedGenerals = generals as Omit<General, 'unlocked' | 'dead'>[];
  const state: GameState = {
    day: 0, rng: seed >>> 0, ...B.initial, cabCd: 0, dec: Object.fromEntries(decreeData.filter(d=>d.toggle).map(d=>[d.id,false])), flags: {}, fired: {}, sched: [], armies: [], nid: 1, log: [],
    jin: {mode: 'home', last: Number(B.calendar.start.slice(0,4)), end: 0, armies: []},
    over: false, why: null, lastInc: null, shiwu: 0, cool: {}, modal: null,
    owner: map.hexes.slice(0,baseHexCount).map(h => h.owner1627), ownerRevision: 0, cities: placed,
    generals: Object.fromEntries(seedGenerals.map(g => [g.id, {...g, unlocked: g.av === 0, dead: false}])),
    bat: [], battleRecords: {},
  };
  for (const c of placed) state.owner[c.h] = c.own;
  for (const a of armies) spawn(state, a as Spawn);
  return state;
}

export interface Spawn {
  own: Side; name: string; sol: number; q: number; lo: number; la: number;
  gen?: string | null; spd?: number; mor?: number; city?: string; troop?:Troop;
}
export function spawn(state: GameState, spec: Spawn): Army {
  const {own, name, sol, q, lo, la} = spec;
  const city = map.source==='gis' && spec.city ? state.cities.find(c => c.id === spec.city) : null;
  const h = city?.h ?? map.nearest(lo,la,x => x.terrain !== 'sea');
  const spd = spec.spd || (own === 'jin' ? B.march.jin : own === 'liu' ? B.march.liu : B.march.ming);
  const army: Army = {id: state.nid++, own, name, sol, q, mor: spec.mor ?? B.march.morale, gen: spec.gen ?? null,
    hex: h, home: h, path: [], prog: 0, routed: 0, arr: state.day, spd, ai: null, start: sol};
  if (state.military) initializeFormation(state,army,spec.troop);
  state.armies.push(army);
  return army;
}
export const date = (state: GameState) => new Date(Date.parse(B.calendar.start) + state.day * B.calendar.dayMs);
export const iso = (state: GameState) => date(state).toISOString().slice(0, 10);
export const cityById = (s: GameState, id: string) => s.cities.find(c => c.id === id)!;
export const cityAt = (s: GameState, h: number) => s.cities.find(c => c.h === h);
export const armyById = (s: GameState, id: number) => s.armies.find(a => a.id === id);
export const armyOfGen = (s: GameState, id: string) => s.armies.find(a => a.gen === id);
export const ming = (s: GameState) => s.armies.filter(a => a.own === 'ming');
export const armyPayroll = (s: GameState,a: Army) => payrollEquivalent(s,a)/B.economy.payrollUnit;
export const mingPayroll = (s: GameState) => ming(s).reduce((sum,a)=>sum+payrollEquivalent(s,a),0)/B.economy.payrollUnit;

export function add(s: GameState, key: Resource, value: number): void {
  const money = key === 'taicang' || key === 'neitang';
  s[key] = clamp(s[key] + value, money ? B.limits.moneyMin : 0, money ? B.limits.moneyMax : B.limits.statMax);
}
export function log(s: GameState,text: string,color: LogColor='',kind: LogKind=color==='w'?'warning':'general'): void {
  s.log.unshift({d:iso(s),m:text,c:color,kind});
  if (s.log.length > B.limits.logEntries) s.log.pop();
}
export function setOwner(s: GameState, h: number, owner: Owner): void {
  if (s.owner[h] === owner) return;
  s.owner[h] = owner;
  s.ownerRevision++;
}
export function endGame(s: GameState, why: Ending): void {
  if (s.over) return;
  s.over = true;
  s.why = why;
  s.modal = 'end';
}
