import { describe, expect, it, vi } from 'vitest';
import { encodeSave, loadGame, migrateSave, saveGame } from '../src/save.ts';
import { map } from '../src/sim/map.ts';
import { acknowledgeInterrupt, beginTurn, closeReport, commandPreview, finishPlayback, importTurnGame, newTurnGame, queueCommand,
  replayTurnLog, resolveTurn, reviewLetter, runTurns } from '../src/sim/turns.ts';
import { cityById, endGame, iso, newGame } from '../src/sim/state.ts';

function beforeCanalGuards(seed:number) {
  const game=newTurnGame(seed);
  game.origin={seed};
  delete game.militaryStart;
  delete game.troopBalanceStart;
  delete game.politicsStart;
  delete game.politicalReviewStart;
  return replayTurnLog(game);
}

describe('存档协议',()=>{
  it('快照隔离且包含随机数、指令与战斗状态',()=>{
    const game=newTurnGame(42), s=game.state;
    s.battleRecords[1]={A:'ming',B:'jin',la:90,lb:71};
    game.pendingCommands.push({type:'decree',id:'liaoxiang'});
    const record=encodeSave(game);
    s.rng++;
    const loaded=migrateSave(record);
    expect(loaded.state.rng).toBe(42);
    expect(loaded.pendingCommands).toEqual([{type:'decree',id:'liaoxiang'}]);
    expect(loaded.state.battleRecords[1]).toEqual({A:'ming',B:'jin',la:90,lb:71});
  });
  it('旧实时存档的待决奏折迁入奏折匣，日期保持原样',()=>{
    const {game,mapId}=encodeSave(newTurnGame(42));
    game.state.day=57; game.state.modal='drought';
    const migrated=migrateSave({version:2,mapId,state:game.state,speed:4,lastSpeed:5});
    expect(migrated.state.day).toBe(57);
    expect(migrated.state.modal).toBeNull();
    expect(migrated.eventQueue).toEqual([{id:'drought',day:57}]);
  });
  it('迁移第三版的分兵草稿和后续军令至稳定引用',()=>{
    const {game,mapId}=encodeSave(newTurnGame(42));
    game.pendingCommands=[{type:'split',armyId:1},{type:'split',armyId:2},
      {type:'stance',armyId:game.state.nid,stance:'hold'}];
    const migrated=migrateSave({version:3,mapId,game});
    const preview=commandPreview(migrated.state,migrated.pendingCommands);
    const id=migrated.pendingCommands[0].draftArmyId!;
    expect(preview.state.armies.find(a=>a.id===id)).toMatchObject({name:'京营·偏师',stance:'hold'});
    expect(commandPreview(migrated.state,migrated.pendingCommands.slice(1)).rejected).toEqual([1]);
  });
  it('迁移实时版快照，拒绝跨地图与未知版本',()=>{
    const record=encodeSave(newTurnGame(42));
    const {ownerRevision,battleRecords,...old}=record.game.state;
    const migrated=migrateSave({mapId:record.mapId,version:1,state:old});
    expect(migrated.state.ownerRevision).toBe(0);
    expect(migrated.state.battleRecords).toEqual({});
    expect(migrated.origin).toEqual({checkpoint:migrated.state});
    expect(()=>migrateSave({...record,mapId:'invalid'})).toThrow(/舆图/);
    expect(()=>migrateSave({...record,version:99})).toThrow(/版本/);
  });
  it('拒绝把旧试验回合的日志按七天误读',()=>{
    const record=encodeSave(newTurnGame(42));
    expect(()=>migrateSave({...record,game:{...record.game,turnDays:10}})).toThrow(/非周制试验版/);
  });
  it('第 4 版日志与旧检查点补类别，保留原文',()=>{
    const record=encodeSave(newTurnGame(42));
    const old=[
      {d:'1627-10-02',m:'【本周军报】交战',c:''},
      {d:'1627-10-02',m:'京师告急',c:'w'},
      {d:'1627-10-02',m:'颁布诏书',c:'y'},
    ];
    const checkpoint={...record.game.state,log:old};
    const loaded=migrateSave({...record,version:4,game:{...record.game,state:checkpoint,origin:{checkpoint}}});
    expect(loaded.state.log.map(l=>l.kind)).toEqual(['weekly','warning','general']);
    expect(loaded.state.log.map(l=>l.m)).toEqual(old.map(l=>l.m));
    expect(loaded.origin).toEqual({checkpoint:loaded.state});
  });
  it.runIf(map.source==='legacy')('第 6 版委政案卷保留旧周结，新周按修复后的城务规则继续',()=>{
    const old=beforeCanalGuards(1627);
    delete old.state.supply;
    delete old.supplyStart;
    const playWeek=(game:typeof old,legacy=false)=>{
      while (game.eventQueue.length) expect(reviewLetter(game,0)).toBe(true);
      expect(beginTurn(game)).toBe(true);
      if (legacy) game.history.at(-1)!.ruleVersion=3;
      resolveTurn(game);
      while (acknowledgeInterrupt(game)) resolveTurn(game);
      expect(finishPlayback(game)).toBe(true);
      expect(closeReport(game)).toBe(true);
    };
    expect(queueCommand(old,{type:'governor',city:'yongping',person:{id:'hanyuan',military:false}})).toBe(true);
    expect(queueCommand(old,{type:'delegate',city:'yongping',priority:'farm'})).toBe(true);
    for (let week=0;week<30;week++) playWeek(old,true);
    expect(cityById(old.state,'yongping').development).toMatchObject({
      population:155049,peace:74.925,buildings:['fields','granary','garrisonOffice','relay','walls'],
    });
    const restored=migrateSave({...encodeSave(old),version:6});
    expect(restored.state.cities.map(({development,...c})=>({development:development && {...development,households:undefined},...c})))
      .toEqual(old.state.cities);
    expect(restored.supplyStart).toBe(30);
    expect(replayTurnLog(restored)).toEqual(restored);
    playWeek(restored);
    expect(restored.history.at(-1)?.ruleVersion).toBe(12);
    const saved=encodeSave(restored);
    expect(saved.version).toBe(14);
    expect(replayTurnLog(migrateSave(saved))).toEqual(restored);
  });
  it.runIf(map.source==='legacy').each([[8,5,39432],[9,6,35202]] as const)(
    '第 %i 版京仓和旧周报原样恢复，新周才使用双仓供粮', (version,rule,depot)=>{
    const old=beforeCanalGuards(1627);
    const manual={...encodeSave(old),version};
    const submit=(legacy:boolean)=>{
      while (old.eventQueue.length) expect(reviewLetter(old,0)).toBe(true);
      expect(beginTurn(old)).toBe(true);
      if (legacy) old.history.at(-1)!.ruleVersion=rule;
      resolveTurn(old);
      while (acknowledgeInterrupt(old)) resolveTurn(old);
      expect(finishPlayback(old)).toBe(true);
      expect(closeReport(old)).toBe(true);
    };
    for(let i=0;i<5;i++) submit(true);
    expect(old.state.supply).toMatchObject({depot});
    expect(old.state.supply?.shipment?.capital?.cityPaid).toBeUndefined();
    const auto={...encodeSave(old),version};
    for(const record of [manual,auto]){
      const restored=migrateSave(record);
      expect(restored.state.supply).toEqual(record.game.state.supply);
      expect(restored.state.log).toEqual(record.game.state.log);
      expect(restored.militaryStart).toEqual({index:record.game.history.length,reviews:record.game.reviews.length});
      expect(replayTurnLog(restored)).toEqual(restored);
    }
    Object.assign(old,migrateSave(auto));
    for(let i=0;i<4;i++) submit(false);
    expect(old.history.at(-1)?.ruleVersion).toBe(12);
    expect(old.state.supply?.shipment?.capital?.paid).toBeGreaterThan(0);
    expect(old.state.supply?.shipment?.capital?.cityPaid).toBe(0);
    expect(replayTurnLog(migrateSave(encodeSave(old)))).toEqual(old);
  });
  it('分别恢复手动与周结档，终局保存尝试保留上一个可玩周',async()=>{
    const records=new Map<string,unknown>();
    vi.stubGlobal('indexedDB',{open:()=>{
      const request: {onsuccess?: ()=>void; result: unknown}={
        result:{close(){},transaction:()=>{
          const tx: {oncomplete?: ()=>void; objectStore: ()=>unknown}={
            objectStore:()=>({
              get:(slot: string)=>({result:structuredClone(records.get(slot))}),
              put:(record: unknown,slot: string)=>records.set(slot,structuredClone(record)),
            }),
          };
          queueMicrotask(()=>tx.oncomplete?.());
          return tx;
        }},
      };
      queueMicrotask(()=>request.onsuccess?.());
      return request;
    }});
    try {
      const legacyManual=importTurnGame(newGame(42));
      queueCommand(legacyManual,{type:'stance',armyId:1,stance:'hold'});
      const legacyAuto=importTurnGame(newGame(42));
      expect(beginTurn(legacyAuto)).toBe(true);
      resolveTurn(legacyAuto);
      finishPlayback(legacyAuto);
      closeReport(legacyAuto);
      reviewLetter(legacyAuto,0);
      const v4=(game: typeof legacyAuto)=>({version:4,mapId:map.source==='legacy'?'f6da7291':encodeSave(game).mapId,game});
      records.set('manual',v4(legacyManual));
      records.set('auto',v4(legacyAuto));
      const oldManual=await loadGame('manual'), oldAuto=await loadGame('auto');
      expect([oldManual.turn,iso(oldManual.state),oldManual.pendingCommands]).toEqual(
        [1,'1627-10-02',[{type:'stance',armyId:1,stance:'hold'}]]);
      expect([oldAuto.turn,iso(oldAuto.state)]).toEqual([2,'1627-10-09']);
      expect(cityById(oldManual.state,'jingshi').development?.rank).toBe('jing');
      expect(oldAuto.cityStart).toEqual({index:1,reviews:1});
      expect(queueCommand(oldAuto,{type:'build',city:'yongping',building:'walls'})).toBe(true);
      expect(beginTurn(oldAuto)).toBe(true);
      resolveTurn(oldAuto);
      finishPlayback(oldAuto);
      closeReport(oldAuto);
      expect(cityById(oldAuto.state,'yongping').development?.work?.progress).toBe(1);
      await saveGame(oldAuto,'auto');
      expect(replayTurnLog(await loadGame('auto'))).toEqual(oldAuto);
      expect(await loadGame('manual')).toEqual(oldManual);

      const start=newTurnGame(42), first=runTurns(42,1);
      for (const [slot,game] of [['manual',start],['auto',first]] as const) {
        const preSupply=encodeSave(game);
        delete preSupply.game.state.supply;
        delete preSupply.game.supplyStart;
        if (slot==='auto') preSupply.game.history[0].ruleVersion=4;
        records.set(slot,{...preSupply,version:7});
        const restored=await loadGame(slot);
        expect(restored.state.supply?.depot).toBeGreaterThan(0);
        expect([restored.turn,iso(restored.state)]).toEqual([game.turn,iso(game.state)]);
      }
      for (const version of [10,11,12,13] as const) {
        const archivedStart=newTurnGame(1627);
        if (version===10) delete archivedStart.militaryStart;
        if (version<12) delete archivedStart.troopBalanceStart;
        if (version<13) delete archivedStart.politicsStart;
        delete archivedStart.politicalReviewStart;
        const manual=replayTurnLog(archivedStart), auto=replayTurnLog(archivedStart);
        queueCommand(manual,{type:'stance',armyId:1,stance:'hold'});
        beginTurn(auto);
        auto.history[0].ruleVersion=version===10?7:version===11?8:version===12?10:11;
        resolveTurn(auto); finishPlayback(auto); closeReport(auto);
        for (const [slot,game] of [['manual',manual],['auto',auto]] as const) {
          records.set(slot,{...encodeSave(game),version});
          const restored=await loadGame(slot);
          expect([restored.turn,iso(restored.state),restored.pendingCommands]).toEqual([game.turn,iso(game.state),game.pendingCommands]);
          expect(restored.state.armies[0].comp).toEqual({regular:60_000});
          expect(restored.state.military?.rebalanced).toBe(true);
          expect(restored.state.politics?.foreign.border).toBeGreaterThan(0);
          expect(replayTurnLog(restored)).toEqual(restored);
        }
      }
      await saveGame(start);
      await saveGame(first,'auto');
      const terminal=structuredClone(first);
      endGame(terminal.state,'京师失陷');
      terminal.phase='finished';
      await saveGame(terminal,'auto');
      expect(await loadGame('manual')).toEqual(start);
      const resumed=await loadGame('auto');
      expect(resumed).toEqual(first);
      expect([resumed.turn,iso(resumed.state)]).toEqual([2,'1627-10-09']);
      await saveGame(first,'manual');
      expect(await loadGame('auto')).toEqual(resumed);
    } finally { vi.unstubAllGlobals(); }
  });
});
