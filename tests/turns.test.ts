import { describe, expect, it } from 'vitest';
import { encodeSave, migrateSave } from '../src/save.ts';
import { acknowledgeInterrupt, beginTurn, closeReport, finishPlayback, commandPreview, editCommands, importTurnGame, newTurnGame, queueCommand, remainingDays, replayHistoryTurn, replayTurnLog, resolveTurn, reviewLetter, runTurns } from '../src/sim/turns.ts';
import { cityById, iso } from '../src/sim/state.ts';
import { map } from '../src/sim/map.ts';
import { dayTick } from '../src/sim/tick.ts';

describe('回合指令队列',()=>{
  it('计划可撤销或重排，直到提交均保持真实日期与国势',()=>{
    const g=newTurnGame(1627), capital=cityById(g.state,'jingshi').h;
    const recruit={type:'recruit',targetHex:capital} as const;
    expect(queueCommand(g,recruit)).toBe(true);
    expect(g.state.taicang).toBe(80);
    expect(g.state.day).toBe(0);
    expect(commandPreview(g.state,g.pendingCommands).state.taicang).toBe(68);
    expect(editCommands(g,[])).toBe(true);
    expect(queueCommand(g,{type:'decree',id:'liaoxiang'})).toBe(true);
    expect(queueCommand(g,recruit)).toBe(true);
    expect(beginTurn(g)).toBe(true);
    expect(g.state.taicang).toBe(68);
    expect(g.state.dec.liaoxiang).toBe(true);
    expect(g.pendingCommands).toEqual([]);
    expect(g.history[0].commands).toEqual([{type:'decree',id:'liaoxiang'},{...recruit,draftArmyId:-1}]);
  });

  it('无效草稿不能部分提交',()=>{
    const g=newTurnGame(1627);
    editCommands(g,[{type:'decree',id:'liaoxiang'},{type:'recruit',targetHex:-1}]);
    expect(beginTurn(g)).toBe(false);
    expect(g.state.dec.liaoxiang).toBe(false);
    expect(g.history).toEqual([]);
  });
});

describe('奏折匣与紧急中断',()=>{
  it('延时奏折和次日历史奏折保留触发顺序，批完方可提交',()=>{
    const g=newTurnGame(1627);
    g.state.sched.push({d:2,effects:[{openEvent:'wei2'}]},{d:4,effects:[{openEvent:'cannon'}]});
    beginTurn(g); resolveTurn(g);
    expect(g.state.day).toBe(g.turnDays);
    expect(g.chronicle?.frames.map(frame=>frame.day)).toEqual(Array.from({length:g.turnDays+1},(_,i)=>i));
    finishPlayback(g); closeReport(g);
    expect(g.eventQueue).toEqual([{id:'wei',day:1},{id:'wei2',day:2},{id:'cannon',day:4}]);
    expect(beginTurn(g)).toBe(false);
    expect(reviewLetter(g,0)).toBe(true);
    expect(beginTurn(g)).toBe(false);
    reviewLetter(g,0); reviewLetter(g,1);
    expect(beginTurn(g)).toBe(true);
    expect(g.history[1].reviews.map(r=>r.id)).toEqual(['wei','wei2','cannon']);
  });

  it('京师当日开始围城触发一次急报，批阅后跑完剩余天数',()=>{
    const g=newTurnGame(1627);
    const invader=g.state.armies.find(a=>a.own==='jin')!;
    invader.hex=cityById(g.state,'jingshi').h;
    g.state.armies=[invader];
    beginTurn(g); resolveTurn(g);
    expect(g.phase).toBe('interrupted');
    expect(g.interrupts).toEqual([{kind:'siege',day:1}]);
    expect(remainingDays(g)).toBe(g.turnDays-1);
    acknowledgeInterrupt(g); resolveTurn(g);
    expect(g.state.day).toBe(g.turnDays);
    finishPlayback(g); closeReport(g);
    expect(g.phase).toBe('planning');
    expect(g.history[0].acknowledged).toEqual([{kind:'siege',day:1}]);
  });

  it('京师陷落在当天停表',()=>{
    const g=newTurnGame(1627), city=cityById(g.state,'jingshi');
    const invader=g.state.armies.find(a=>a.own==='jin')!;
    invader.hex=city.h; city.siege=.999999;
    g.capitalBesieged=true;
    g.state.armies=[invader];
    beginTurn(g); resolveTurn(g);
    expect(g.interrupts).toEqual([{kind:'ending',day:1,ending:'京师失陷'}]);
    expect(remainingDays(g)).toBe(0);
    acknowledgeInterrupt(g); resolveTurn(g);
    expect(g.state.day).toBe(1);
    finishPlayback(g); closeReport(g);
    expect(g.phase).toBe('finished');
  });

  it('读档后按已经提交的指令与奏折重新计算同一状态',()=>{
    const original=runTurns(42,4,g=>g.eventQueue.length ? [{type:'choose',event:g.eventQueue[0].id,option:1}] :
      g.turn===1 ? [{type:'decree',id:'liaoxiang'}] : []);
    queueCommand(original,{type:'cabinet',id:'hanyuan'});
    const saved=migrateSave(JSON.parse(JSON.stringify(encodeSave(original))));
    expect(replayTurnLog(saved)).toEqual(original);
  });

  it('相同种子与指令日志逐字段一致',()=>{
    const g=runTurns(1627,25);
    expect(replayTurnLog(g)).toEqual(g);
    expect(runTurns(1627,25)).toEqual(g);
  });

  it('正式回合固定推进整周',()=>{
    const g=runTurns(1627,2);
    expect(g.turnDays).toBe(7);
    expect(g.turn).toBe(3);
    expect(g.state.day).toBe(14);
  });
});

it('主力退路封死被移除时当天中断',()=>{
  const g=newTurnGame(1627), s=g.state;
  const army=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
  const site=cityById(s,'taiyuan').h;
  army.sol=20_000; army.mor=.15; army.hex=site;
  enemy.hex=site;
  s.armies=[army,enemy,...map.hexes[site].n.map((hex,index)=>({...enemy,id:100+index,hex}))];
  beginTurn(g); resolveTurn(g);
  expect(g.interrupts).toEqual([{kind:'armyLost',day:1,armyId:army.id,name:army.name}]);
});

it('军报累计当周交战损失并只写入邸报一次',()=>{
  const g=newTurnGame(1627), s=g.state;
  const army=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
  enemy.hex=army.hex;
  s.armies=[army,enemy];
  beginTurn(g); resolveTurn(g);
  expect(g.chronicle?.battles[0].place).toBe('京师');
  expect(g.chronicle?.battles[0].losses.every(loss=>loss>0)).toBe(true);
  expect(finishPlayback(g)).toBe(true);
  expect(finishPlayback(g)).toBe(false);
  expect(s.log.filter(entry=>entry.m.startsWith('【本周军报】'))).toHaveLength(1);
});


it.runIf(map.source==='legacy')('周制兼容原型舆图的固定种子基线',()=>{
  const g=runTurns(1627,650);
  expect([iso(g.state),g.state.why,g.state.day]).toEqual(['1632-01-11','京师失陷',1562]);
  for (const id of ['nanjing','huaian','xuzhou'])
    expect(g.state.owner[cityById(g.state,id).h],id).toBe('ming');
  expect(g.state.owner[cityById(g.state,'linqing').h]).toBe('liu');
  const ningyuan=cityById(g.state,'ningyuan');
  expect(g.state.owner[ningyuan.h]).toBe('ming');
  expect(ningyuan.development!.grain).toBeGreaterThan(0);
},20_000);


it('重放刚提交尚未推进日期的存档',()=>{
  const g=newTurnGame(1627);
  queueCommand(g,{type:'decree',id:'liaoxiang'});
  beginTurn(g);
  expect(replayTurnLog(migrateSave(encodeSave(g)))).toEqual(g);
});

it('逐日军报记录易手城池和新出现的敌军',()=>{
  const g=newTurnGame(1627), s=g.state;
  const city=cityById(s,'taiyuan'), enemy=s.armies.find(a=>a.own==='jin')!;
  s.armies=[enemy]; enemy.hex=city.h; city.siege=.99999;
  s.sched.push({d:2,effects:[{spawnRebels:{sol:5000,lo:110.18,la:37.75}}]});
  beginTurn(g); resolveTurn(g);
  const c=g.chronicle!;
  expect(c.changes).toContainEqual({day:1,cityId:'taiyuan',name:'太原',from:'ming',to:'jin'});
  expect(c.frames[0].owner[city.h]).toBe('ming');
  expect(c.frames[1].owner[city.h]).toBe('jin');
  expect(c.enemies[0]).toMatchObject({day:2,side:'liu',soldiers:5000});
});

it('撤销分兵后拦截原偏师军令，重排后军令仍绑定原偏师',()=>{
  const g=newTurnGame(1627);
  queueCommand(g,{type:'split',armyId:1});
  queueCommand(g,{type:'split',armyId:2});
  const first=g.pendingCommands[0].draftArmyId!;
  const second=g.pendingCommands[1].draftArmyId!;
  expect(first).not.toBe(second);
  expect(queueCommand(g,{type:'stance',armyId:first,stance:'hold'})).toBe(true);
  const [splitFirst,splitSecond,order]=g.pendingCommands;

  editCommands(g,[splitSecond,order]);
  let preview=commandPreview(g.state,g.pendingCommands);
  expect(preview.rejected).toEqual([1]);
  expect(preview.state.armies.find(a=>a.id===second)?.stance).toBeUndefined();
  expect(beginTurn(g)).toBe(false);

  editCommands(g,[splitSecond,splitFirst,order]);
  preview=commandPreview(g.state,g.pendingCommands);
  expect(preview.rejected).toEqual([]);
  expect(preview.state.armies.find(a=>a.id===first)).toMatchObject({name:'京营·偏师',stance:'hold'});
  expect(beginTurn(g)).toBe(true);
  expect(g.state.armies.find(a=>a.name==='京营·偏师')).toMatchObject({stance:'hold'});
  expect(g.state.armies.every(a=>a.id>0)).toBe(true);
  expect(replayTurnLog(g)).toEqual(g);
});

it('撤销旧分兵并添加新分兵时，旧军令不会绑定新部队',()=>{
  const g=newTurnGame(1627);
  queueCommand(g,{type:'split',armyId:1});
  const old=g.pendingCommands[0].draftArmyId!;
  queueCommand(g,{type:'stance',armyId:old,stance:'hold'});
  editCommands(g,g.pendingCommands.slice(1));
  queueCommand(g,{type:'split',armyId:2});
  const [order,split]=g.pendingCommands;
  expect(split.draftArmyId).not.toBe(old);
  editCommands(g,[split,order]);
  expect(commandPreview(g.state,g.pendingCommands).rejected).toEqual([1]);
});

it('交战开始时达到两万的明军跨回合战损后全灭，仍在覆没当天报急',()=>{
  const initial=newTurnGame(1627).state;
  const main=initial.armies[0], enemy=initial.armies.find(a=>a.own==='jin')!;
  const site=cityById(initial,'taiyuan').h;
  main.sol=20_000; main.mor=.37; main.hex=enemy.hex=site;
  initial.armies=[main,enemy,...map.hexes[site].n.map((hex,i)=>({...enemy,id:100+i,hex}))];
  initial.day=6;
  initial.fired.wei=true;
  dayTick(initial,{mainArmyLost:()=>{}});
  const survivor=initial.armies.find(a=>a.id===main.id)!;
  expect(survivor.sol).toBeLessThan(20_000);
  expect(survivor.mainEngagement).toBe(true);

  const g=importTurnGame(initial);
  expect(beginTurn(g)).toBe(true);
  resolveTurn(g);
  expect(g.interrupts).toEqual([{kind:'armyLost',day:8,armyId:main.id,name:main.name}]);
  expect(replayTurnLog(migrateSave(encodeSave(g)))).toEqual(g);
});

it('第三版已提交旧命令保留原有避战行为用于历史重放',()=>{
  const s=newTurnGame(1627).state;
  const army=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
  const start=army.hex;
  army.sol=1000; enemy.sol=50_000; enemy.hex=map.hexes[start].n[0];
  s.armies=[army,enemy];
  const legacy=importTurnGame(s);
  legacy.history=[{commands:[{type:'stance',armyId:army.id,stance:'avoid'}],reviews:[],acknowledged:[],completed:true}];
  expect(replayTurnLog(legacy).state.armies.find(a=>a.id===army.id)?.hex).not.toBe(start);
  const current=importTurnGame(s);
  queueCommand(current,{type:'stance',armyId:army.id,stance:'avoid'});
  beginTurn(current); resolveTurn(current);
  expect(current.state.armies.find(a=>a.id===army.id)?.hex).toBe(start);
});

it('按日志回看指定旧回合，保留其逐日帧且不改动当前草稿',()=>{
  const g=runTurns(1627,3);
  queueCommand(g,{type:'decree',id:'liaoxiang'});
  const current=structuredClone(g), archive=replayHistoryTurn(g,1);
  expect(archive.phase).toBe('replay');
  expect(archive.turn).toBe(2);
  expect(archive.chronicle?.frames.map(f=>f.day)).toEqual(
    Array.from({length:g.turnDays+1},(_,i)=>i+g.turnDays));
  finishPlayback(archive);
  expect(g).toEqual(current);
  expect(()=>replayHistoryTurn(g,g.history.length)).toThrow('尚未结算完成');
});

it('撤销首条募兵时，改为新编的第二条募兵不会接管原军令',()=>{
  const g=newTurnGame(1627);
  const city=g.state.cities.find(c=>c.own==='ming' && !g.state.armies.some(a=>a.hex===c.h))!;
  const recruit={type:'recruit',targetHex:city.h} as const;
  queueCommand(g,recruit);
  const original=g.pendingCommands[0].draftArmyId!;
  queueCommand(g,recruit);
  expect(queueCommand(g,{type:'stance',armyId:original,stance:'hold'})).toBe(true);
  editCommands(g,g.pendingCommands.slice(1));
  const preview=commandPreview(g.state,g.pendingCommands);
  expect(preview.state.armies.find(a=>a.name===city.n+'新军')?.id).toBe(g.pendingCommands[0].draftArmyId);
  expect(preview.rejected).toEqual([1]);
});
