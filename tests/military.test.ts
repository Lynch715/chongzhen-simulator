import { expect, it } from 'vitest';
import { B } from '../src/sim/balance.ts';
import { battles, power } from '../src/sim/combat.ts';
import { execute } from '../src/sim/commands.ts';
import { monthly } from '../src/sim/economy.ts';
import { advanceCityWeek, recruitment } from '../src/sim/cityEconomy.ts';
import { atWar, map } from '../src/sim/map.ts';
import { battleExperience, canCommand, combatOfficer, executeOfficer, loseOfficer, monthlyOfficers, weeklyOfficers } from '../src/sim/officers.ts';
import { canEnter } from '../src/sim/pathfind.ts';
import { random } from '../src/sim/rng.ts';
import { armyPayroll, cityById, mingPayroll, type Army } from '../src/sim/state.ts';
import { foodEquivalent, matchup, payrollRate, reinforce, resizeArmy, soldierRank, troopIds, troopShares, troopTypes } from '../src/sim/troops.ts';
import { acknowledgeInterrupt, beginTurn, closeReport, commandPreview, finishPlayback, importTurnGame, newTurnGame, queueCommand,
  replayTurnLog, resolveTurn, reviewLetter, type TurnGame } from '../src/sim/turns.ts';
import { encodeSave, migrateSave } from '../src/save.ts';
import { filterGenerals, initialRoster } from '../src/ui/roster.ts';

const M=B.military;
const rngUnder=(threshold:number)=> {
  let cursor=0;
  while (random({rng:cursor})>=threshold) cursor++;
  return cursor;
};

it('按双方编成比例计算骑兵、火器营和车营克制',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0];
  const shares=(comp:Army['comp'])=>troopShares([{...a,comp}]);
  const horse=shares({borderHorse:500,regular:500}), firearm=shares({firearm:400,regular:600}), wagon=shares({wagon:250,regular:750});
  expect(matchup(s,horse,firearm)).toBeCloseTo(1+.5*.4*M.counters.horseFirearm);
  expect(matchup(s,firearm,horse)).toBeCloseTo(1+.4*.5*M.counters.firearmInfantry);
  expect(matchup(s,wagon,horse)).toBeCloseTo(1+.25*.5*M.counters.wagonHorse);
  expect(matchup(s,shares({regular:1}),horse)).toBe(1);
});

it('骑兵只克制野外未受同部车营掩护的火器',()=>{
  const s=newTurnGame(1627).state, base=s.armies[0];
  const horse=troopShares([{...base,comp:{guanning:1000}}]);
  const guns={...base,comp:{firearm:1000}}, covered={...base,comp:{firearm:900,wagon:100}};
  expect(matchup(s,horse,troopShares([guns]))).toBeCloseTo(1+M.counters.horseFirearm);
  expect(matchup(s,horse,troopShares([guns],true))).toBe(1);
  expect(matchup(s,horse,troopShares([covered]))).toBe(1);
  expect(matchup(s,horse,troopShares([guns,covered]))).toBeCloseTo(1+M.counters.horseFirearm/2);
  expect(matchup(s,troopShares([covered]),horse)).toBeCloseTo(1+.1*M.counters.wagonHorse);
});

it('卫所兵和营兵最省银，家丁和关宁铁骑单位兵员及口粮战力最高',()=>{
  const s=newTurnGame(1627).state;
  const fees=B.orders.recruitCost*B.economy.payrollUnit/B.orders.recruits;
  const ids=troopIds.filter(id=>troopTypes[id].recruit);
  function topTwo(score:(id:typeof ids[number])=>number) {
    return [...ids].sort((a,b)=>score(b)-score(a)).slice(0,2);
  }
  const head=(id:typeof ids[number])=>(B.troops[id].attack+B.troops[id].defense)/2;
  for (const stat of ['attack','defense'] as const) {
    for (const rate of [1,1-B.cities.buildings.arsenal.recruitDiscount]) {
      const silver=(id:typeof ids[number])=>B.troops[id].cost*fees*rate+12*payrollRate(s,id);
      expect(topTwo(id=>B.troops[id][stat]/silver(id))).toEqual(['guard','regular']);
    }
  }
  expect(topTwo(head)).toEqual(['retinue','guanning']);
  expect(topTwo(id=>head(id)/B.troops[id].food)).toEqual(['retinue','guanning']);
});

it('月初按混编军饷判断欠饷，补发和实际支出使用同一笔金额',()=>{
  const s=newTurnGame(1627).state, army=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
  army.sol=100_000;
  army.comp={regular:40_000,guard:10_000,guanning:30_000,retinue:20_000};
  s.armies=[army,enemy];
  const due=17;
  expect(armyPayroll(s,army)).toBeCloseTo(due);
  expect(mingPayroll(s)).toBeCloseTo(due);
  const reference=structuredClone(s);
  monthly(reference,()=>{});
  const {tax,add,fixed}=reference.lastInc!;
  const recurring=tax+add-fixed;
  s.taicang=13-recurring;
  monthly(s,()=>{});
  expect(s.arrears).toBe(1);
  expect(s.lastInc).toMatchObject({up:due,payrollPaid:0});
  s.taicang=100;
  monthly(s,()=>{});
  expect(s.arrears).toBe(0);
  expect(s.lastInc!.payrollPaid).toBeCloseTo(due*(1+B.economy.repayRate));
});

it('交战增加部队和两名将领经验，大量补新兵后摊薄部队素质',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0], g=s.generals[a.gen!], deputy=s.generals.qinliangyu;
  deputy.unlocked=true;
  expect(execute(s,{type:'deputy',armyId:a.id,general:deputy.id})).toBe(true);
  g.service!.xp=deputy.service!.xp=M.officerXp.level-1;
  a.experience=M.ranks.trained-1;
  const oldPower=power(s,a,false,a.hex), attack=g.a;
  battleExperience(s,a,true,true,false);
  expect(soldierRank(a)).toBe('老练');
  expect(power(s,a,false,a.hex)).toBeGreaterThan(oldPower*M.ranks.trainedPower);
  expect([g.a,deputy.service!.promotions]).toEqual([attack+1,1]);
  const exp=a.experience!;
  reinforce(a,a.sol,'firearm');
  expect(a.experience).toBe(exp/2);
  expect(soldierRank(a)).toBe('新募');
  expect(a.comp).toEqual({regular:60_000,firearm:60_000});
});

it('军器局建成开放火器营，卫所兵使用军户且补粮按兵种计算',()=>{
  const s=newTurnGame(1627).state, city=cityById(s,'jingshi'), border=cityById(s,'yongping');
  expect(recruitment(s,city,'firearm').blocked).toContain('军器局');
  expect(execute(s,{type:'build',city:city.id,building:'arsenal'})).toBe(true);
  for(let i=0;i<B.cities.buildings.arsenal.weeks;i++) advanceCityWeek(s);
  expect(execute(s,{type:'recruit',targetHex:city.h,troop:'firearm'})).toBe(true);
  expect(s.armies[0].comp!.firearm).toBe(B.orders.recruits);
  border.development!.buildings.push('garrisonOffice');
  const {population,households}=border.development!;
  expect(execute(s,{type:'recruit',targetHex:border.h,troop:'guard'})).toBe(true);
  expect(border.development).toMatchObject({population,households:households!-B.orders.recruits});
  const a=s.armies[0], horse={...a,comp:{guanning:a.sol}};
  expect(foodEquivalent(s,horse)/a.sol).toBeCloseTo(B.troops.guanning.food);
  expect(foodEquivalent(s,horse)).toBeGreaterThan(foodEquivalent(s,a));
});

it('出征前不消耗武将随机游标，低忠诚拒令按日志逐字段重现，监军保底且不拒令',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0], g=s.generals[a.gen!];
  g.service!.loyalty=10;
  s.military!.rng=rngUnder(M.refuseChance);
  const game=importTurnGame(s);
  const targetHex=map.hexes[a.hex].n.find(hex=>s.owner[hex]==='ming' && canEnter(s,'ming',hex))!;
  const move={type:'move',armyId:a.id,targetHex} as const;
  expect(queueCommand(game,move)).toBe(true);
  expect(commandPreview(game.state,game.pendingCommands).state.armies[0].path).toEqual([targetHex]);
  expect(game.state.military!.rng).toBe(s.military!.rng);
  expect(beginTurn(game)).toBe(true);
  expect(game.state.armies[0].path).toEqual([]);
  expect(game.state.military!.news.at(-1)?.title).toContain('托故不进');
  expect(replayTurnLog(migrateSave(encodeSave(game)))).toEqual(game);
  const monitored=importTurnGame(s);
  queueCommand(monitored,{type:'officer',general:g.id,action:'monitor'});
  queueCommand(monitored,move);
  expect(beginTurn(monitored)).toBe(true);
  expect(monitored.state.generals[g.id].service?.loyalty).toBe(M.monitoredFloor);
  expect(monitored.state.armies[0].path).toEqual([targetHex]);
  expect(monitored.state.military!.rng).toBe(s.military!.rng);
  for (let i=0;i<50;i++) monthlyOfficers(monitored.state,()=>{},()=>true);
  expect(monitored.state.generals[g.id].service?.loyalty).toBe(M.monitoredFloor);
  expect(power(monitored.state,monitored.state.armies[0],false,a.hex)/power(s,a,false,a.hex)).toBeCloseTo(M.monitorPower);
});

it('激战覆没被俘可在武将簿查到，付银赎回后可再任命',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0], g=s.generals[a.gen!], b=s.armies.find(x=>x.own==='jin')!;
  a.hex=b.hex=cityById(s,'taiyuan').h; a.mor=.12;
  resizeArmy(a,800);
  s.armies=[a,b,...map.hexes[a.hex].n.map((hex,i)=>({...structuredClone(b),id:100+i,hex,gen:null}))];
  s.military!.rng=rngUnder(M.captureChance);
  battles(s);
  expect(s.armies).not.toContain(a);
  expect(g.service!.captive).toEqual({by:'jin',day:s.day});
  expect(filterGenerals(s,{...initialRoster,status:'captured'}).map(row=>row.general.id)).toContain(g.id);
  const money=s.taicang;
  expect(executeOfficer(s,g.id,'ransom')).toBe(true);
  expect(s.taicang).toBe(money-M.ransom);
  expect(g.service!.captive).toBeUndefined();
  expect(canCommand(s,g)).toBe(true);
});

it('俘将可交换，武将簿按忠诚排序，两名俘将回各自阵营',()=>{
  const s=newTurnGame(1627).state, g=s.generals.zhuchunchen, opponent=s.generals.amin;
  g.service!.loyalty=35;
  const roster=filterGenerals(s,{...initialRoster,order:'loyalty'});
  expect(roster.at(-1)?.general.id).toBe(g.id);
  g.service!.captive={by:'jin',day:0};
  opponent.service!.captive={by:'ming',day:0};
  const money=s.taicang;
  expect(executeOfficer(s,g.id,'exchange')).toBe(true);
  expect([g.service!.captive,opponent.service!.captive,s.taicang]).toEqual([undefined,undefined,money]);
  expect(g.side).toBe('ming');
  expect(opponent.side).toBe('jin');
});

it('战败负伤交给副将，问罪无据扣旧部士气并由副将接管',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0], g=s.generals[a.gen!], deputy=s.generals.qinliangyu;
  deputy.unlocked=true; a.deputy=deputy.id;
  s.military!.rng=rngUnder(M.woundChance);
  combatOfficer(s,a,'jin',true,false);
  expect(g.service!.woundedUntil).toBe(B.military.woundWeeks*7);
  expect(canCommand(s,g)).toBe(false);
  expect(a.gen).toBe(deputy.id);
  const previous=a.mor, qingyi=s.military!.qingyi;
  expect(executeOfficer(s,deputy.id,'jail')).toBe(true);
  expect(a.mor).toBeCloseTo(previous-M.jail.morale);
  expect(s.military!.qingyi).toBe(qingyi-M.jail.qingyi);
  expect(a.gen).toBeNull();
  expect(deputy.service!.jailed).toBe(true);
  g.dead=true;
  const peer=s.generals.wangzhichen, loyalty=peer.service!.loyalty;
  loseOfficer(s,g);
  expect(peer.service!.loyalty).toBe(loyalty-M.colleagueLoss);
});

it('月结兵权奏折、尚方剑、加官、被围投降及后金劝降使用同一武将状态',()=>{
  const s=newTurnGame(1627).state, a=s.armies[0], g=s.generals[a.gen!];
  const hearing:string[]=[];
  monthlyOfficers(s,()=>hearing.push('廷议'),()=>false);
  expect(hearing).toEqual(['廷议']);
  expect(g.service!.loyalty).toBe(M.loyalty-M.powerLoyalty);
  expect(executeOfficer(s,g.id,'sword')).toBe(true);
  monthlyOfficers(s,()=>hearing.push('廷议'),()=>false);
  expect(hearing).toHaveLength(1);
  expect(g.service!.loyalty).toBe(M.loyalty-3*M.powerLoyalty);
  expect(executeOfficer(s,g.id,'comfort')).toBe(true);
  expect(g.service!.loyalty).toBe(M.loyalty-3*M.powerLoyalty+M.pardon.loyalty);
  const jin=s.armies.find(b=>atWar(a.own,b.own))!;
  const city=cityById(s,'jingshi');
  jin.hex=a.hex=city.h; city.siege=.1; g.service!.loyalty=1;
  s.military!.rng=rngUnder(M.defectChance);
  weeklyOfficers(s);
  expect(g).toMatchObject({side:'jin',service:{defected:true}});
  expect(a.gen).toBeNull();
  expect(s.military!.news.at(-1)?.detail).toContain('被围后投降');
  const captive=s.generals.wangzhichen;
  captive.service!.captive={by:'jin',day:0};
  captive.service!.loyalty=1; s.military!.rng=rngUnder(M.persuasionChance);
  monthlyOfficers(s,()=>{},()=>false);
  expect(captive).toMatchObject({side:'jin',service:{defected:true}});
  expect(captive.service!.captive).toBeUndefined();
});

function complete(g:TurnGame) {
  resolveTurn(g);
  while(acknowledgeInterrupt(g)) resolveTurn(g);
  expect(finishPlayback(g)).toBe(true);
  expect(closeReport(g)).toBe(true);
}

it('第 10 版规划中和结算中的存档都保持旧战力与已提交历史',()=>{
  const header=newTurnGame(1627);
  delete header.militaryStart;
  delete header.troopBalanceStart;
  delete header.politicsStart;
  delete header.politicalReviewStart;
  const old=replayTurnLog(header);
  beginTurn(old); old.history[0].ruleVersion=7;
  for (const input of [old,structuredClone(old)]) {
    if(input!==old) {
      complete(input);
      reviewLetter(input,0);
    }
    const saved=migrateSave({...encodeSave(input),version:10});
    expect([saved.state.day,saved.state.log,saved.history]).toEqual([input.state.day,input.state.log,input.history]);
    expect(replayTurnLog(saved)).toEqual(saved);
    if (input.phase==='resolving') complete(saved);
    expect(saved.state.military).toBeDefined();
    expect(replayTurnLog(saved)).toEqual(saved);
    for(const army of saved.state.armies) {
      expect(Object.values(army.comp!).reduce((n,k)=>n+k,0)).toBeCloseTo(army.sol,9);
      const before=input.state.armies.find(a=>a.id===army.id);
      if (input.phase==='planning' && before) for (const defending of [false,true])
        expect(power(saved.state,army,defending,army.hex)).toBeCloseTo(power(input.state,before,defending,army.hex),9);
    }
  }
});

it('第 11 版混编部队迁移时保留战力与速度，结算到一半先完成旧周',()=>{
  const header=newTurnGame(1627);
  delete header.troopBalanceStart;
  delete header.politicsStart;
  delete header.politicalReviewStart;
  const original=replayTurnLog(header);
  const a=original.state.armies.find(a=>a.name==='关宁军')!;
  reinforce(a,4000,'firearm');
  const legacy=importTurnGame(original.state);
  const prior=legacy.state.armies.find(b=>b.id===a.id)!;
  const opening=migrateSave({...encodeSave(legacy),version:11});
  const converted=opening.state.armies.find(b=>b.id===a.id)!;
  for(const defending of [false,true])
    expect(power(opening.state,converted,defending,a.hex)).toBeCloseTo(power(legacy.state,prior,defending,a.hex),9);
  expect(converted.formationBase?.speed).toBe(prior.formationBase?.speed);
  expect(converted.comp).toEqual(prior.comp);
  expect(mingPayroll(opening.state)).toBeGreaterThan(mingPayroll(legacy.state));
  expect(replayTurnLog(opening)).toEqual(opening);

  original.state.day=29;
  original.state.fired.wei=true;
  const halfway=importTurnGame(original.state);
  expect(beginTurn(halfway)).toBe(true);
  halfway.history[0].ruleVersion=8;
  const loaded=migrateSave({...encodeSave(halfway),version:11});
  expect(loaded.state.military?.rebalanced).toBeUndefined();
  const due=mingPayroll(loaded.state);
  complete(loaded);
  expect(loaded.state.lastInc?.up).toBeCloseTo(due);
  expect(loaded.state.lastInc?.payrollPaid).toBeUndefined();
  expect(loaded.state.military?.rebalanced).toBe(true);
  expect(replayTurnLog(loaded)).toEqual(loaded);
});
