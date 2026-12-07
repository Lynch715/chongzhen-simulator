import { hostile } from './relations.ts';
import { B } from './balance.ts';
import { movementCost } from './pathfind.ts';
import { type Owner } from './map.ts';
import { cityAt, setOwner, type Army, type GameState } from './state.ts';
import { marchSpeed } from './troops.ts';

export type EntryObserver = (army: Army, ownerBefore: Owner) => void;
export function enterHex(s: GameState,a: Army,target: number,entered?: EntryObserver): void {
  a.hex=target;
  a.arr=s.day;
  const owner=s.owner[target];
  entered?.(a,owner);
  if (!cityAt(s,target) && hostile(s,a.own,owner) && !s.armies.some(b=>b.hex===target && b.own===owner))
    setOwner(s,target,a.own);
}

export function advanceMarch(a: Army,cost: number): boolean {
  a.prog+=marchSpeed(a)*(a.routed>0 ? B.march.routedSpeed : 1);
  if (a.prog<cost) return false;
  a.prog-=cost;
  return true;
}

// 预判使用当前路线和日行军消耗，每个日结最多进一格。
export function marchForecast(a: Army, turnDays: number): number[] {
  const draft={...a,path:a.path.slice()};
  const endpoints: number[]=[];
  for (let turn=0;turn<B.turns.forecastTurns && draft.path.length;turn++) {
    for (let day=0;day<turnDays && draft.path.length;day++) {
      if (draft.routed>0) draft.routed--;
      const next=draft.path[0];
      if (advanceMarch(draft,movementCost(draft.own,next))) {
        draft.hex=next;
        draft.path.shift();
      }
    }
    endpoints.push(draft.hex);
  }
  return endpoints;
}
