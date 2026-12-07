import { hostile } from './relations.ts';
import { aiJin } from './ai/jin.ts';
import { aiLiu } from './ai/liu.ts';
import { B } from './balance.ts';
import { battles, power, sieges } from './combat.ts';
import { execute, type Command } from './commands.ts';
import { monthly, upkeepArmies } from './economy.ts';
import { checkEvents, fire, runSchedule, type EventSink } from './events.ts';
import { diplomaticDay } from './diplomacy.ts';
import { map } from './map.ts';
import { advanceMarch, enterHex, type EntryObserver } from './movement.ts';
import { stanceOf } from './stances.ts';
import { canEnter, movementCost } from './pathfind.ts';
import type { BattleDay } from './turnReport.ts';
import { date, endGame, iso, newGame, type Army, type GameState } from './state.ts';

function avoidDanger(s: GameState,a: Army,entered?: EntryObserver): boolean {
  const next=a.path[0];
  const enemies=s.armies.filter(b=>b.routed<=0 && hostile(s,a.own,b.own) &&
    (map.distance(a.hex,b.hex)===1 || (next!==undefined && map.distance(next,b.hex)<=1)));
  const strength=enemies.reduce((sum,b)=>sum+power(s,b,false,b.hex),0);
  if (strength<=power(s,a,false,a.hex)*B.stances.avoidRatio) return false;
  if (enemies.some(b=>map.distance(a.hex,b.hex)===1)) {
    let best=-1, distance=-1;
    for (const id of map.hexes[a.hex].n) {
      if (s.owner[id]!==a.own || !canEnter(s,a.own,id) || s.armies.some(b=>b.hex===id && hostile(s,b.own,a.own))) continue;
      const gap=Math.min(...enemies.map(b=>map.distance(id,b.hex)));
      if (gap>distance) { best=id; distance=gap; }
    }
    if (best>=0) {
      enterHex(s,a,best,entered);
      a.path=[]; a.prog=0;
    }
  }
  return true;
}

export function moveAll(s: GameState,entered?: EntryObserver,legacyAvoid=false): void {
  for (const a of s.armies) {
    if (a.routed > 0) a.routed--;
    if (a.routed<=0 && (a.path.length || legacyAvoid) && stanceOf(a)==='avoid' && avoidDanger(s,a,entered)) continue;
    if ((s.bat.includes(a.hex) && a.routed <= 0) || !a.path.length) continue;
    const next=a.path[0];
    if (!advanceMarch(a,movementCost(a.own,next))) continue;
    a.path.shift();
    enterHex(s,a,next,entered);
    if (s.armies.some(b => b.hex === next && hostile(s,a.own,b.own) && b.routed <= 0)) a.path = [];
    if (!a.path.length) a.prog = 0;
  }
}

export interface DayHooks {
  event?: EventSink;
  capitalSiege?: () => void;
  entered?: EntryObserver;
  battle?: (b: BattleDay) => void;
  mainArmyLost?: (army: Army) => void;
  legacyAvoid?: boolean;
  legacyCities?: boolean;
  legacyDepot?: boolean;
  legacyCapitalStores?: boolean;
  calibratedRebels?:boolean;
}
export function dayTick(s: GameState, hooks?: DayHooks): boolean {
  if (s.over || s.modal) return false;
  s.day++;
  diplomaticDay(s,id=>fire(s,id,hooks?.event));
  moveAll(s,hooks?.entered,hooks?.legacyAvoid);
  battles(s,hooks?.entered,hooks?.battle,hooks?.mainArmyLost);
  sieges(s,hooks?.capitalSiege,hooks?.calibratedRebels);
  upkeepArmies(s,hooks?.calibratedRebels);
  const {jinInterval,liuInterval,liuPhase,end} = B.calendar;
  if (s.day % jinInterval === 0) aiJin(s);
  if (s.day % liuInterval === liuPhase) aiLiu(s,hooks?.legacyCapitalStores ?? !s.supply);
  runSchedule(s,hooks?.event);
  if (date(s).getUTCDate() === 1) monthly(s,hooks?.event,hooks?.legacyCities,hooks?.legacyDepot,hooks?.legacyCapitalStores,hooks?.calibratedRebels);
  checkEvents(s,hooks?.event);
  if (iso(s) >= end) endGame(s,'熬过甲申');
  return true;
}

export type Policy = (snapshot: Readonly<GameState>) => readonly Command[];
export const noOrders: Policy = s => s.modal && !s.over ? [{type:'choose',event:s.modal,option:0}] : [];

export function runHeadless(seed: number, days: number, policy: Policy = noOrders): GameState {
  if (!Number.isSafeInteger(days) || days < 0) throw new RangeError('days 必须是非负整数');
  const state = newGame(seed);
  while (!state.over && state.day < days) {
    for (const command of policy(structuredClone(state))) execute(state,command);
    if (!dayTick(state)) break;
  }
  return structuredClone(state);
}
