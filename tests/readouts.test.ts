import { expect, it } from 'vitest';
import { map } from '../src/sim/map.ts';
import { cityById } from '../src/sim/state.ts';
import { newTurnGame, replayHistoryTurn, runTurns } from '../src/sim/turns.ts';
import { reportRows } from '../src/ui/report.ts';
import { filterGenerals, initialRoster } from '../src/ui/roster.ts';

it('武将簿按所部筛选，并按攻守分值排序',()=>{
  const {state}=newTurnGame(1627);
  const assigned=filterGenerals(state,{...initialRoster,status:'assigned',query:'京营'});
  expect(assigned.map(row=>row.general.n)).toEqual(['朱纯臣']);
  const available=filterGenerals(state,{...initialRoster,status:'available',order:'defense'});
  expect(available.length).toBeGreaterThan(0);
  expect(available.every((row,index)=>index===0 || available[index-1].general.d>=row.general.d)).toBe(true);
  expect(filterGenerals(state,{...initialRoster,query:'朱纯臣',status:'locked'})).toEqual([]);
});

it.runIf(map.source==='legacy')('战史按交锋最后一日定位，查阅保持现行战局和日志',()=>{
  const game=runTurns(1627,7,g=>g.eventQueue.length
    ? [{type:'choose',event:g.eventQueue[0].id,option:0}]
    : g.turn===1?[{type:'move',armyId:1,targetHex:cityById(g.state,'shenyang').h}]:[]);
  const original=structuredClone(game);
  const past=replayHistoryTurn(game,6), chronicle=past.chronicle!;
  const row=reportRows(chronicle,past.state).battles[0];
  expect(row).toMatchObject({hex:cityById(past.state,'shenyang').h,day:49,first:49});
  expect(chronicle.frames.find(f=>f.day===row.day)?.bat).toContain(row.hex);
  expect(row.detail).toContain('大明折损');
  expect(game).toEqual(original);
});

it('城池同名时按 ID 定位，旧军报按名称回退',()=>{
  const game=newTurnGame(1627), s=game.state;
  const a=cityById(s,'jingshi'), b=cityById(s,'ningyuan');
  a.n=b.n;
  const past=replayHistoryTurn(runTurns(1627,1),0), chronicle=past.chronicle!;
  chronicle.changes.push({day:1,cityId:b.id,name:b.n,from:'ming',to:'jin'},
    {day:2,name:b.n,from:'jin',to:'ming'});
  expect(reportRows(chronicle,s).cities.map(row=>row.hex)).toEqual([b.h,a.h]);
});

it('攻守并列先看职守，再按姓名排',()=>{
  const {state}=newTurnGame(1627);
  for (const g of Object.values(state.generals)) { g.a=2; g.d=2; }
  const expected=filterGenerals(state,initialRoster).map(x=>x.general.id);
  expect(filterGenerals(state,{...initialRoster,order:'attack'}).map(x=>x.general.id)).toEqual(expected);
  expect(filterGenerals(state,{...initialRoster,order:'defense'}).map(x=>x.general.id)).toEqual(expected);
  const idle=filterGenerals(state,{...initialRoster,status:'available'}).map(x=>x.general.n);
  expect(idle).toEqual([...idle].sort((a,b)=>a.localeCompare(b,'zh-Hans-CN')));
});
