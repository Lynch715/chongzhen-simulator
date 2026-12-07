import { B } from '../balance.ts';
import { power } from '../combat.ts';
import { map } from '../map.ts';
import { canEnter, order } from '../pathfind.ts';
import { random } from '../rng.ts';
import { cityAt, iso, ming, type GameState } from '../state.ts';

const L = B.liu;
export function aiLiu(s: GameState,legacyCanalDefense=false): void {
  const defenders = ming(s);
  // 第 7 阶段将 1632 年前的漕运城目标惩罚并入历史时间表。
  const early=!legacyCanalDefense && iso(s)<L.earlyCanalUntil;
  for (const a of s.armies.filter(x => x.own === 'liu')) {
    if (s.bat.includes(a.hex)) continue;
    const threat = defenders.find(b => map.distance(a.hex,b.hex) <= L.threatRadius && power(s,b,false,b.hex) > power(s,a,true,a.hex) * L.threatRatio);
    if (threat) {
      let goal = -1, far = -Infinity;
      for (const next of map.hexes[a.hex].n) {
        if (!canEnter(s,'liu',next)) continue;
        const d = map.distance(next,threat.hex) + random(s);
        if (d > far) { goal = next; far = d; }
      }
      if (goal >= 0) { a.path = [goal]; continue; }
    }
    if (a.path.length || (s.owner[a.hex] === 'ming' && cityAt(s,a.hex))) continue;
    let goal = -1, score = -Infinity;
    for (const c of s.cities) {
      if (s.owner[c.h] !== 'ming') continue;
      const distance = map.distance(a.hex,c.h);
      if (distance > L.cityRadius) continue;
      const defense = defenders.filter(b => map.distance(b.hex,c.h) <= L.defenderRadius).reduce((sum,b) => sum + b.sol * b.q,0);
      const canalPenalty=early && Object.hasOwn(B.canalGarrisons,c.id)?L.earlyCanalPenalty:0;
      const value = c.tax - distance * L.distancePenalty - c.fort * L.fortPenalty -
        defense / Math.max(1,a.sol * a.q) * L.defensePenalty + random(s) - canalPenalty;
      if (value > score) { goal = c.h; score = value; }
    }
    if (goal >= 0) order(s,a,goal);
  }
}
