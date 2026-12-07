import { beforeEach, describe, expect, it } from 'vitest';
import { B } from '../src/sim/balance.ts';
import { battles, power, sieges } from '../src/sim/combat.ts';
import { execute } from '../src/sim/commands.ts';
import { monthly, moraleCap, upkeepArmies } from '../src/sim/economy.ts';
import { map, T } from '../src/sim/map.ts';
import { canEnter, findPath, movementCost } from '../src/sim/pathfind.ts';
import { cityById, newGame, setOwner, spawn, type GameState } from '../src/sim/state.ts';
import { dayTick, runHeadless } from '../src/sim/tick.ts';

let s: GameState;
beforeEach(() => { s = newGame(1627); });

describe('舆图与寻路', () => {
  it('奇偶行相邻格对称、距离为 1，所有格中心可往返', () => {
    for (const h of map.hexes) {
      expect(map.pick(...map.project(h.lon,h.lat))).toBe(h.i);
      expect(map.pick(...map.center(h.c,h.r))).toBe(h.i);
      expect(map.unproject(h.x,h.y)).toEqual([h.lon,h.lat]);
      expect(new Set(h.n).size).toBe(h.n.length);
      for (const next of h.n) {
        expect(map.distance(h.i,next)).toBe(1);
        expect(map.hexes[next].n).toContain(h.i);
      }
    }
    expect(map.hexes[0].n).toHaveLength(2);
    expect(map.distance(cityById(s,'jingshi').h,cityById(s,'jingshi').h)).toBe(0);
  });

  it('绕过海格和朝鲜控制区，重复订单路径一致', () => {
    const from = cityById(s,'dengzhou').h, to = cityById(s,'jinzhou2').h;
    const army = {own:'ming',hex:from} as const;
    const path = findPath(s,army,to)!;
    expect(path.at(-1)).toBe(to);
    expect(path.length).toBeGreaterThan(map.distance(from,to));
    expect(path.every(id => canEnter(s,'ming',id))).toBe(true);
    expect(findPath(s,army,to)).toEqual(path);
    expect(findPath(s,army,cityById(s,'pyongyang').h)).toBeNull();
    expect(findPath(s,army,map.hexes.find(h => h.terrain === 'sea')!.i)).toBeNull();
  });

  it('长城增加非明军移动消耗，关隘免加成', () => {
    const wall = map.hexes.find(h => h.wall && !h.pass)!;
    const pass = map.hexes.find(h => h.pass)!;
    expect(movementCost('jin',wall.i) - movementCost('ming',wall.i)).toBeCloseTo(1.5);
    expect(movementCost('jin',pass.i)).toBe(movementCost('ming',pass.i));
  });

  it('城池占据独立陆地格', () => {
    expect(new Set(s.cities.map(c => c.h)).size).toBe(s.cities.length);
    expect(s.cities.every(c => map.hexes[c.h].terrain !== 'sea')).toBe(true);
  });
});

describe('战斗与围城', () => {
  it('守方叠加地形、河流、城防、长城，异主城防不加成', () => {
    const c = cityById(s,'shanhai'), h = map.hexes[c.h], a = s.armies[0];
    a.gen = null;
    const expected = (T[h.terrain].d + (h.river ? .2 : 0)) * (1 + c.fort * .15) * (h.wall ? 1.3 : 1);
    expect(power(s,a,true,c.h) / power(s,a,false,c.h)).toBeCloseTo(expected);
    setOwner(s,c.h,'jin');
    expect(power(s,a,true,c.h) / power(s,a,false,c.h)).toBeCloseTo(expected / (1+c.fort*.15));
  });

  it('低于 0.22 后败退并清掉路径，低于 400 的部队被移除', () => {
    const defender = s.armies[0], invader = s.armies.find(a => a.own === 'jin')!;
    const original = defender.hex;
    defender.mor = .2;
    defender.path = [map.hexes[original].n[0]];
    invader.hex = original;
    const tiny = s.armies[1];
    tiny.sol = 399;
    battles(s);
    expect(defender.hex).not.toBe(original);
    expect(defender.routed).toBe(7);
    expect(defender.path).toEqual([]);
    expect(s.armies).not.toContain(tiny);
    expect(s.log.some(entry => entry.m.includes('大明败退'))).toBe(true);
  });

  it('无人守城时围城结束会改变归属并判京师失陷', () => {
    const capital = cityById(s,'jingshi'), invader = s.armies.find(a => a.own === 'jin')!;
    s.armies = [invader];
    invader.hex = capital.h;
    capital.siege = .9999;
    sieges(s);
    expect(s.owner[capital.h]).toBe('jin');
    expect(s.ownerRevision).toBe(1);
    expect(s.why).toBe('京师失陷');
  });
});

describe('月结与指令', () => {
  it('欠饷增长，恢复士气受欠饷上限限制，最多补发一月', () => {
    s.taicang = 0;
    monthly(s);
    expect(s.arrears).toBe(1);
    s.arrears = 8;
    upkeepArmies(s);
    expect(moraleCap(2)).toBeCloseTo(.76);
    expect(s.armies[0].mor).toBe(.3);
    s.taicang = 200;
    monthly(s);
    expect(s.arrears).toBe(7);
    expect(s.taicang).toBeCloseTo(200 + s.lastInc!.net - s.lastInc!.up * .8);
  });

  it('补发需要严格多于当月军饷八成', () => {
    // 税、宗禄与常备饷均取可精确表示的小整数。
    for (const c of s.cities) c.tax = 0;
    s.armies = [s.armies[0]]; s.armies[0].sol = 50_000;
    s.arrears = 1; s.taicang = 15;
    monthly(s);
    expect(s.taicang).toBe(4);
    expect(s.arrears).toBe(1);
  });

  it('命令检查归属和可用性，分兵、合兵与募兵正确执行', () => {
    const a = s.armies[0];
    expect(execute(s,{type:'stop',armyId:s.armies.at(-1)!.id})).toBe(false);
    expect(execute(s,{type:'split',armyId:a.id})).toBe(true);
    expect(a.sol).toBe(30_000);
    expect(execute(s,{type:'merge',armyId:a.id})).toBe(true);
    expect(a.sol).toBe(60_000);
    expect(execute(s,{type:'recruit',targetHex:cityById(s,'jingshi').h})).toBe(true);
    expect(a.sol).toBe(65_000);
    expect(s.taicang).toBe(68);
  });

  it('相同种子和命令流给出完全相同的可序列化快照', () => {
    const policy = (s: Readonly<GameState>) => s.modal ? [{type:'choose',event:s.modal,option:0} as const] :
      s.day === 0 ? [{type:'decree',id:'liaoxiang'} as const] : [];
    expect(runHeadless(42,180,policy)).toEqual(runHeadless(42,180,policy));
    dayTick(s);
    expect(dayTick(s)).toBe(false);
    expect(s.day).toBe(1);
  });

  it.runIf(map.source === 'legacy')('固定种子，无军政操作，运行至难度基线', () => {
    const result = runHeadless(1627,6500);
    const date = new Date(Date.parse(B.calendar.start) + result.day * B.calendar.dayMs).toISOString().slice(0,10);
    expect([date,result.why]).toEqual(['1631-12-11','京师失陷']);
  }, 30_000);
});
