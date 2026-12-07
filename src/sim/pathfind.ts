import { hostile, koreaUnderAttack } from './relations.ts';
import { B } from './balance.ts';
import { relayStrength } from './cityEconomy.ts';
import { map, T, type Side } from './map.ts';
import { cityAt, type Army, type GameState } from './state.ts';

export function canEnter(s: GameState, side: Side, id: number): boolean {
  const owner = s.owner[id];
  const koreanAccess=owner==='korea' && koreaUnderAttack(s) &&
    (side==='jin' || side==='ming' && s.politics?.foreign.koreaWar?.relief==='sent');
  return owner!==undefined && Boolean(map.hexes[id]) && map.hexes[id].terrain !== 'sea' &&
    (owner !== 'korea' || side === 'korea' || koreanAccess) && (side !== 'liu' || (owner !== 'mongol' && owner !== 'jin'));
}
export function movementCost(side: Side, id: number): number {
  const h = map.hexes[id];
  return T[h.terrain].m + (h.river ? B.march.river : 0) +
    (h.wall && !h.pass && side !== 'ming' ? B.march.wall : 0);
}

interface Entry { id: number; f: number; slot: number; heap: number }
// Equal priorities follow the original linear queue's swap-with-last removal.
class OpenHeap {
  private readonly entries: Entry[] = [];
  private readonly slots: Entry[] = [];
  private less(a: Entry, b: Entry) { return a.f < b.f || (a.f === b.f && a.slot < b.slot); }
  private exchange(a: number, b: number) {
    const heap = this.entries, left = heap[a], right = heap[b];
    heap[a] = right; right.heap = a;
    heap[b] = left; left.heap = b;
  }
  private up(index: number) {
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.less(this.entries[index], this.entries[parent])) break;
      this.exchange(index, parent);
      index = parent;
    }
  }
  push(id: number, f: number) {
    const entry = {id, f, slot: this.slots.length, heap: this.entries.length};
    this.slots.push(entry);
    this.entries.push(entry);
    this.up(entry.heap);
  }
  pop(): number | undefined {
    const root = this.entries[0];
    if (!root) return;
    const lastHeap = this.entries.pop()!;
    if (lastHeap !== root) {
      this.entries[0] = lastHeap;
      lastHeap.heap = 0;
      for (let index = 0; ;) {
        const left = index * 2 + 1, right = left + 1;
        if (left >= this.entries.length) break;
        const best = right < this.entries.length && this.less(this.entries[right], this.entries[left]) ? right : left;
        if (!this.less(this.entries[best], this.entries[index])) break;
        this.exchange(index, best);
        index = best;
      }
    }
    const lastSlot = this.slots.pop()!;
    if (lastSlot !== root) {
      this.slots[root.slot] = lastSlot;
      lastSlot.slot = root.slot;
      this.up(lastSlot.heap);
    }
    return root.id;
  }
}

export function findPath(s: GameState, a: Pick<Army, 'own' | 'hex'>, goal: number): number[] | null {
  const start = a.hex, side = a.own;
  if (start === goal) return [];
  if (!canEnter(s,side,goal)) return null;
  const count = map.hexes.length;
  const costs = new Float32Array(count).fill(Infinity);
  const came = new Int32Array(count).fill(-1);
  const closed = new Uint8Array(count);
  const open = new OpenHeap();
  costs[start] = 0;
  open.push(start,map.distance(start,goal));
  for (let current = open.pop(); current !== undefined; current = open.pop()) {
    if (current === goal) break;
    if (closed[current]) continue;
    closed[current] = 1;
    for (const next of map.hexes[current].n) {
      if (!canEnter(s,side,next)) continue;
      let step = movementCost(side,next);
      if (next !== goal && hostile(s,side,s.owner[next]) && cityAt(s,next)) step += B.march.hostileCity;
      const total = costs[current] + step;
      if (total < costs[next]) {
        costs[next] = total;
        came[next] = current;
        open.push(next,total + map.distance(next,goal));
      }
    }
  }
  if (came[goal] < 0) return null;
  const result: number[] = [];
  for (let h = goal; h !== start; h = came[h]) result.push(h);
  return result.reverse();
}

export function order(s: GameState, a: Army, goal: number): boolean {
  const path = findPath(s,a,goal);
  if (!path) return false;
  a.path = path;
  const origin=cityAt(s,a.hex);
  a.prog = path.length && s.owner[a.hex]===a.own ? relayStrength(s,origin)*movementCost(a.own,path[0]) : 0;
  return true;
}
