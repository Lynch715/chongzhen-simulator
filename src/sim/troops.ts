import unitData from '../data/troop-types.json' with {type:'json'};
import officerData from '../data/officer-traits.json' with {type:'json'};
import supplyData from '../data/supply.json' with {type:'json'};
import { B } from './balance.ts';
import { map, provinceOf } from './map.ts';
import type { Army, GameState } from './state.ts';

export type Troop=keyof typeof unitData;
export type Composition=Partial<Record<Troop,number>>;
export type TroopGroup='infantry'|'horse'|'wagon'|'firearm';
export interface FormationBase { attack:number; defense:number; speed:number }
type Recruitment={condition:'any'|'building'|'tag'|'liaodong'|'retinue'|'policy'|'qin';value?:string;label?:string};
type TroopSpec={name:string;group:TroopGroup;recruit?:Recruitment;payroll?:number};
export const troopTypes=unitData as Record<Troop,TroopSpec>;
export const troopIds=Object.keys(troopTypes) as Troop[];
export const troopEntries=(comp:Composition={})=>Object.entries(comp) as [Troop,number][];
export const troopNumbers=(s:GameState)=>s.military?.rebalanced?B.troops:B.troopsV11;

type TroopNumbers=Record<Troop,Record<keyof FormationBase|'food'|'cost',number>>;
function weighted(comp:Composition,stat:keyof FormationBase|'food',numbers:TroopNumbers=B.troopsV11) {
  const entries=troopEntries(comp), total=entries.reduce((sum,[,n])=>sum+n,0);
  return total>0?entries.reduce((sum,[id,n])=>sum+numbers[id][stat]*n,0)/total:1;
}

function distribute(comp:Composition,total:number):Composition {
  const entries=troopEntries(comp).filter(([,n])=>n>0);
  if (!entries.length || !total) return {};
  const previous=entries.reduce((sum,[,n])=>sum+n,0);
  let used=0;
  return Object.fromEntries(entries.map(([id,n],i)=>{
    const count=i===entries.length-1?total-used:total*n/previous;
    used+=count; return [id,count];
  }));
}

export function initializeFormation(s:GameState,a:Army,troop?:Troop) {
  const home=map.hexes[a.home], site=s.cities.find(c=>c.h===a.home);
  const region=provinceOf(home,home.owner1627);
  const east=a.own==='ming' && ((site && officerData.liaodongPosts.includes(site.id)) || supplyData.frontierProvinces.includes(region));
  const base=troop?{regular:1}:B.military.templates[east?'liaodong':a.own];
  if (!a.formationBase) a.formationBase={
    attack:weighted(base,'attack'),defense:weighted(base,'defense'),speed:weighted(base,'speed'),
  };
  a.comp=distribute(troop?{[troop]:1}:base,a.sol);
  a.experience??=0;
}

export function enableTroopBalance(s:GameState,fresh:boolean) {
  if (!s.military || s.military.rebalanced) return;
  // 旧部队保有当前战力，续编或补员时才随各兵种的实际占比变化。
  if (!fresh) for (const a of s.armies) {
    if (!a.comp) continue;
    const base=a.formationBase ??= {attack:1,defense:1,speed:1};
    for (const stat of ['attack','defense'] as const)
      base[stat]*=weighted(a.comp,stat,B.troops)/weighted(a.comp,stat);
  }
  s.military.rebalanced=true;
}

export function resizeArmy(a:Army,total:number):void {
  a.sol=total;
  if (a.comp) a.comp=distribute(a.comp,total);
}

export function reinforce(a:Army,amount:number,troop?:Troop) {
  if (!a.comp) { a.sol+=amount; return; }
  // 后金常规增援补步甲，流寇扩众补饥民，保留各军原有精锐。
  const type=troop ?? (a.own==='jin'?'bannerFoot':a.own==='liu'?'refugee':'regular');
  a.experience=(a.experience ?? 0)*a.sol/(a.sol+amount);
  a.sol+=amount;
  a.comp[type]=(a.comp[type] ?? 0)+amount;
  a.comp=distribute(a.comp,a.sol);
}

export function transferFormation(from:Army,to:Army,amount:number) {
  if (!from.comp) { from.sol-=amount; return; }
  const split=distribute(from.comp,amount);
  to.comp=split;
  to.formationBase=from.formationBase && {...from.formationBase};
  to.experience=from.experience;
  resizeArmy(from,from.sol-amount);
}

export function mergeFormations(a:Army,b:Army) {
  const total=a.sol+b.sol;
  if (a.comp && b.comp && total>0) {
    a.experience=((a.experience ?? 0)*a.sol+(b.experience ?? 0)*b.sol)/total;
    for (const [type,count] of troopEntries(b.comp)) a.comp[type]=(a.comp[type] ?? 0)+count;
    if (a.formationBase && b.formationBase) for (const key of ['attack','defense','speed'] as const)
      a.formationBase[key]=(a.formationBase[key]*a.sol+b.formationBase[key]*b.sol)/total;
    a.comp=distribute(a.comp,total);
  }
  a.sol=total;
  resizeArmy(b,0);
}

export const soldierRank=(a:Army)=>(a.experience ?? 0)>=B.military.ranks.elite?'精锐':
  (a.experience ?? 0)>=B.military.ranks.trained?'老练':'新募';
const experiencePower=(a:Army)=>{
  const rank=soldierRank(a);
  return rank==='精锐'?B.military.ranks.elitePower:rank==='老练'?B.military.ranks.trainedPower:1;
};
export const marchSpeed=(a:Army)=>a.spd*(a.comp?weighted(a.comp,'speed')/(a.formationBase?.speed ?? 1):1);
export const foodEquivalent=(s:GameState,a:Army)=>a.sol*(a.comp?weighted(a.comp,'food',troopNumbers(s)):1);
export const payrollRate=(s:GameState,id:Troop)=>s.military?.rebalanced?troopTypes[id].payroll ?? 1:1;
export const payrollEquivalent=(s:GameState,a:Army)=>s.military?.rebalanced && a.comp?
  troopEntries(a.comp).reduce((sum,[id,n])=>sum+n*payrollRate(s,id),0):a.sol;
export function formationPower(s:GameState,a:Army,defending:boolean,hex:number) {
  if (!a.comp) return 1;
  const stat=defending?'defense':'attack', total=Math.max(1,a.sol);
  const howitzer=s.flags.xiyanghuoqi?(a.comp.firearm ?? 0)/total*(B.military.westFirearms-1):0;
  const pike=map.hexes[hex].terrain==='mount'?(a.comp.pike ?? 0)/total*(B.military.mountainPike-1):0;
  return weighted(a.comp,stat,troopNumbers(s))/(a.formationBase?.[stat] ?? 1)*experiencePower(a)*(1+howitzer+pike);
}

export function troopShares(armies:readonly Army[],inCity=false) {
  const shares={infantry:0,horse:0,wagon:0,firearm:0,exposedFirearm:0};
  let total=0;
  for (const a of armies) for (const [type,n] of troopEntries(a.comp)) {
    const group=troopTypes[type].group;
    shares[group]+=n; total+=n;
    if (group==='firearm' && !inCity && !a.comp?.wagon) shares.exposedFirearm+=n;
  }
  if (total>0) for(const key of Object.keys(shares) as (keyof typeof shares)[]) shares[key]/=total;
  return shares;
}

export function matchup(s:GameState,own:ReturnType<typeof troopShares>,enemy:ReturnType<typeof troopShares>) {
  const modern=s.military?.rebalanced, b=modern?B.military.counters:B.military.countersV11;
  return 1+own.horse*(modern?enemy.exposedFirearm:enemy.firearm)*b.horseFirearm+own.firearm*enemy.infantry*b.firearmInfantry+
    own.wagon*enemy.horse*b.wagonHorse;
}
