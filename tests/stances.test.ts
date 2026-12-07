import { describe, expect, it } from 'vitest';
import { B } from '../src/sim/balance.ts';
import { battles, power } from '../src/sim/combat.ts';
import { execute } from '../src/sim/commands.ts';
import { map } from '../src/sim/map.ts';
import { movementCost } from '../src/sim/pathfind.ts';
import { cityById, newGame, setOwner } from '../src/sim/state.ts';
import { moveAll } from '../src/sim/tick.ts';
import { beginTurn, newTurnGame } from '../src/sim/turns.ts';

function setup() {
  const s=newGame(1627), army=s.armies[0], jin=s.armies.find(a=>a.own==='jin')!;
  const front=map.hexes[army.hex].n.find(id=>map.hexes[id].terrain!=='sea')!;
  const beyond=map.hexes[front].n.find(id=>map.distance(id,army.hex)===2 && map.hexes[id].terrain!=='sea')!;
  s.armies=[army,jin];
  army.path=[front]; army.spd=movementCost(army.own,front);
  return {s,army,jin,front,beyond};
}

describe('明军军令姿态',()=>{
  it('遇敌即战仍按原日结进入有敌的目的地',()=>{
    const {s,army,jin,front}=setup();
    jin.hex=front;
    moveAll(s);
    expect(army.hex).toBe(front);
    expect(army.path).toEqual([]);
    battles(s);
    expect(s.bat).toContain(front);
  });

  it('坚守到达目的地后停驻，城池及关隘守方乘 1.1',()=>{
    const {s,army,front}=setup();
    const city=cityById(s,'jingshi').h, pass=map.hexes.find(h=>h.pass)!.i;
    const unfortified=power(s,army,true,city), onPass=power(s,army,true,pass);
    expect(execute(s,{type:'stance',armyId:army.id,stance:'hold'})).toBe(true);
    expect(power(s,army,true,city)/unfortified).toBeCloseTo(1.1);
    expect(power(s,army,true,pass)/onPass).toBeCloseTo(1.1);
    moveAll(s); moveAll(s);
    expect(army.hex).toBe(front);
    expect(army.path).toEqual([]);
  });

  it('避战使用下一格周围的敌军总战力，安全后可以接着走',()=>{
    const {s,army,jin,front,beyond}=setup();
    army.stance='avoid'; army.sol=30_000; army.q=1; army.gen=null;
    jin.hex=beyond; jin.sol=20_000; jin.q=1; jin.gen=null;
    const wing={...jin,id:100,sol:20_000};
    s.armies.push(wing);
    const start=army.hex;
    moveAll(s);
    expect(army.hex).toBe(start);
    expect(army.path).toEqual([front]);
    s.armies.pop();
    moveAll(s);
    expect(army.hex).toBe(front);
  });

  it('避战遭遇相邻强敌时向己方陆地退一格',()=>{
    const {s,army,jin,front}=setup();
    army.stance='avoid'; army.sol=1000;
    jin.hex=front; jin.sol=50_000;
    const start=army.hex;
    moveAll(s);
    expect(map.distance(start,army.hex)).toBe(1);
    expect(army.hex).not.toBe(front);
    expect(s.owner[army.hex]).toBe('ming');
    expect(army.path).toEqual([]);
  });

  it('追击跟入敌军溃退格，满两次即停止，下一回合重置',()=>{
    const game=newTurnGame(1627), s=game.state;
    const army=s.armies[0], jin=s.armies.find(a=>a.own==='jin')!;
    const city=army.hex;
    s.armies=[army,jin]; army.stance='pursue';
    for (let n=0;n<3;n++) {
      army.hex=jin.hex=city; army.sol=60_000; army.mor=1;
      jin.sol=20_000; jin.mor=.15; jin.routed=0;
      setOwner(s,city,'ming');
      battles(s);
      expect(jin.hex).not.toBe(city);
      expect(army.hex).toBe(n<B.stances.pursueLimit ? jin.hex : city);
      expect(army.pursuits).toBe(Math.min(n+1,B.stances.pursueLimit));
    }
    expect(beginTurn(game)).toBe(true);
    expect(army.pursuits).toBe(0);
  });

  it('后金无法设置玩家姿态',()=>{
    const {s,jin}=setup();
    expect(execute(s,{type:'stance',armyId:jin.id,stance:'hold'})).toBe(false);
  });
});

it('避战驻军没有行军路线时仍然坚守原驻地',()=>{
  const {s,army,jin,front}=setup();
  army.stance='avoid'; army.path=[]; army.sol=1000;
  jin.sol=50_000; jin.hex=front;
  const start=army.hex;
  moveAll(s);
  expect(army.hex).toBe(start);
});
