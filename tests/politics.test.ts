import { expect,it } from 'vitest';
import { aiJin } from '../src/sim/ai/jin.ts';
import { B,TURN_DAYS } from '../src/sim/balance.ts';
import { applyEventOption } from '../src/sim/events.ts';
import { advanceCityWeek, cityOrderBlock, cityPeaceTarget, settleCityMonth } from '../src/sim/cityEconomy.ts';
import { battles, capture, sieges } from '../src/sim/combat.ts';
import { motionBlock, submitMotion, tallyVotes } from '../src/sim/court.ts';
import { diplomacyMonthly, diplomacyWeek, foreignOrder, peaceQuote, settlePeaceTribute, shiftBorder } from '../src/sim/diplomacy.ts';
import { monthly, settleProvincialLevies } from '../src/sim/economy.ts';
import { provinceUnrest, unrestProvince } from '../src/sim/politics.ts';
import { canEnter } from '../src/sim/pathfind.ts';
import { map } from '../src/sim/map.ts';
import { jinTruce, hostile } from '../src/sim/relations.ts';
import { random } from '../src/sim/rng.ts';
import { cityById, iso, setOwner } from '../src/sim/state.ts';
import { dayTick } from '../src/sim/tick.ts';
import { beginTurn, closeReport, finishPlayback, importTurnGame, newTurnGame, queueCommand, replayTurnLog, resolveTurn, runTurns } from '../src/sim/turns.ts';
import { encodeSave, migrateSave } from '../src/save.ts';

const seed=1627, C=B.court, D=B.diplomacy;
const silver={issue:'peace',terms:'silver'} as const;
const market={issue:'peace',terms:'market'} as const;
const calendarDay=(date:string)=>(Date.parse(date)-Date.parse(B.calendar.start))/B.calendar.dayMs;

it('表决计入党派、首辅双票、在京和任职日期，否决后独断才执行',()=>{
  const s=newTurnGame(seed).state, out=tallyVotes(s,{issue:'peace'});
  expect(out).toMatchObject({yes:1,no:4,abstain:2,passed:false});
  expect(out.votes.find(v=>v.name==='黄立极')?.weight).toBe(C.cabinetWeight);
  cityById(s,'yongping').development!.governor={id:'hanyuan',military:false};
  expect(tallyVotes(s,{issue:'peace'}).no).toBe(3);
  s.cityEconomy!.officials['test-official']={name:'在京新官',politics:40,xp:0};
  expect(tallyVotes(s,{issue:'peace'}).abstain).toBe(3);
  const previous=[s.weiwang,s.wending];
  expect(submitMotion(s,silver,true)).toBe(false);
  expect(submitMotion(s,silver)).toBe(true);
  expect(jinTruce(s)).toBe(false);
  expect([s.weiwang,s.wending]).toEqual(previous);
  expect(submitMotion(s,silver,true)).toBe(true);
  expect([s.weiwang,s.wending]).toEqual([previous[0]-C.edictPrestige-D.peacePrestige,previous[1]-C.edictStability]);
  expect(s.politics!.decisions.at(-1)?.result).toBe('forced');
  expect(jinTruce(s)).toBe(true);
  expect(submitMotion(s,silver,true)).toBe(false);
});

it('边衅满值调动同一支后金远征军，同季节不会叠加另一支',()=>{
  const s=newTurnGame(seed).state, f=s.politics!.foreign;
  s.day=calendarDay('1629-10-02');
  const existing=s.armies.length;
  shiftBorder(s,D.borderMax);
  aiJin(s);
  expect(s.jin.mode).toBe('raid');
  expect(s.jin.armies).toHaveLength(D.majorRaidArmies);
  expect(f.latestRaid).toBe(s.day);
  expect(f.border).toBe(D.borderAfterRaid);
  const orders=s.jin.armies.slice();
  shiftBorder(s,D.borderMax);
  s.day+=B.calendar.jinInterval; aiJin(s);
  expect(s.jin.armies).toEqual(orders);
  expect(s.politics!.news.filter(n=>n.title==='后金大举入寇')).toHaveLength(1);
  expect(s.armies).toHaveLength(existing);
});

it('停战使已启动的入寇撤回，期间满边衅不出兵也不攻城或交战',()=>{
  const s=newTurnGame(seed).state, peace=silver;
  s.day=calendarDay('1629-10-02');
  shiftBorder(s,D.borderMax); aiJin(s);
  expect(s.jin.mode).toBe('raid');
  submitMotion(s,peace);submitMotion(s,peace,true);
  expect(s.jin.mode).toBe('home');
  const city=cityById(s,'jingshi'), jin=s.armies.find(a=>a.own==='jin')!, guard=s.armies.find(a=>a.own==='ming')!;
  guard.hex=jin.hex=city.h;
  shiftBorder(s,D.borderMax);
  const f=s.politics!.foreign, firstRaid=f.latestRaid;
  for(s.day++;s.day<f.truceUntil;s.day++){
    aiJin(s);battles(s);sieges(s);
    expect(s.jin.mode).toBe('home');
    expect(s.bat).toHaveLength(0);
    expect(city.siege).toBe(0);
    expect(f.latestRaid).toBe(firstRaid);
  }
  expect(hostile(s,'jin','ming')).toBe(true);
});

it('招抚按明军编成与忠诚入册，周查按种子复叛并说明原因',()=>{
  const s=newTurnGame(seed).state, g=s.generals.gaoyingxiang, a=s.armies[0];
  a.own='liu';a.gen=g.id;
  const oldMoney=s.taicang;
  expect(foreignOrder(s,'pacify',a.id)).toBe(true);
  expect(s.taicang).toBeLessThan(oldMoney);
  expect(a).toMatchObject({own:'ming',comp:{regular:a.sol}});
  expect(g).toMatchObject({side:'ming',service:{loyalty:D.pacifyLoyalty}});
  const cursor=s.politics!.rng;
  s.day=TURN_DAYS;
  diplomacyWeek(s);
  expect(s.politics!.rng).toBe(cursor);
  s.arrears=1;
  s.day+=TURN_DAYS;
  let rng=0;
  while(random({rng})>=D.relapseBase+D.relapseArrears)rng++;
  s.politics!.rng=rng;
  const copy=structuredClone(s);
  diplomacyWeek(s);diplomacyWeek(copy);
  expect(copy).toEqual(s);
  expect(a.own).toBe('liu');expect(g.side).toBe('liu');
  expect(s.politics!.news.at(-1)?.detail).toContain('欠饷');
});

it('国税可经廷议生效，裁驿停办既有与新建驿站，问罪沿用下狱规则',()=>{
  const s=newTurnGame(seed).state,c=cityById(s,'yongping');
  c.development!.buildings.push('relay');
  expect(submitMotion(s,{issue:'liaoxiang'})).toBe(true);
  expect(s.dec.liaoxiang).toBe(true);
  const mid=structuredClone(s);mid.dec.liaoxiang=false;
  settleCityMonth(s);settleCityMonth(mid);
  expect(mid.cities.find(x=>x.id===c.id)!.development!.peace-c.development!.peace).toBeCloseTo(C.levies.liaoxiang.targetLoss*B.cities.peace.adjustment);
  submitMotion(s,{issue:'relay'});expect(submitMotion(s,{issue:'relay'},true)).toBe(true);
  expect(c.development!.buildings).not.toContain('relay');
  expect(cityOrderBlock(s,{type:'build',city:c.id,building:'relay'})).toContain('裁撤');
  const a=s.armies[0], action={issue:'discipline' as const,subject:a.gen!};
  const morale=a.mor;
  submitMotion(s,action);
  if(a.gen) expect(submitMotion(s,action,true)).toBe(true);
  expect(a.gen).toBeNull();
  expect(a.mor).toBeCloseTo(morale-B.military.jail.morale);
  expect(submitMotion(s,{issue:'jiaoxiang'})).toBe(true);
  expect(submitMotion(s,{issue:'lianxiang'})).toBe(true);
  monthly(s,()=>{});
  expect(s.lastInc?.add).toBe(C.levies.liaoxiang.silver+C.levies.jiaoxiang.silver+C.levies.lianxiang.silver);
  expect(s.politics!.news.some(n=>n.title==='加派辽饷月账')).toBe(true);
});

it('兵权奏折将统兵过重的主将列入廷议',()=>{
  const s=newTurnGame(seed).state, general=s.armies[0].gen!, events:string[]=[];
  monthly(s,id=>events.push(id));
  expect(events).toContain('arms-court');
  expect(events).not.toContain('military-arms');
  const docket={issue:'arms' as const,subject:general};
  expect(s.politics!.agendas).toContainEqual(docket);
  expect(submitMotion(s,docket)).toBe(true);
  expect(s.politics!.agendas).not.toContainEqual(docket);
  expect(s.politics!.decisions.at(-1)?.result).toBe('passed');
});

it('关外完工和拒绝来使引起边衅，互市分账，察哈尔按协议部署援军',()=>{
  const s=newTurnGame(seed).state,c=cityById(s,'ningyuan'), f=s.politics!.foreign;
  expect(cityOrderBlock(s,{type:'build',city:c.id,building:'walls'})).toBeUndefined();
  c.development!.work={type:'building',id:'walls',progress:B.cities.buildings.walls.weeks};
  advanceCityWeek(s);
  expect(f.border).toBe(D.borderInitial+D.borderFortify);
  f.envoyUntil=s.day+TURN_DAYS;
  expect(foreignOrder(s,'refuse')).toBe(true);
  expect(f.border).toBe(D.borderInitial+D.borderFortify+D.borderRefuse);
  expect(foreignOrder(s,'market')).toBe(true);
  expect(diplomacyMonthly(s,()=>{})).toBe(D.marketSilver);
  expect(f.jinSilver).toBe(D.jinMarketSilver);
  expect(foreignOrder(s,'patronage')).toBe(true);
  expect(foreignOrder(s,'alliance')).toBe(true);
  expect(f.chaharArmies).toHaveLength(2);
  expect(hostile(s,'mongol','jin')).toBe(true);
  const relation=f.jinMongol;
  expect(foreignOrder(s,'divideMongol')).toBe(true);
  expect(f.jinMongol).toBe(relation-D.divideMongolLoss);
  const mongol=s.armies.find(a=>a.id===f.chaharArmies[0])!, ming=s.armies[0], jin=s.armies.find(a=>a.own==='jin')!;
  const old=[mongol.sol,ming.sol];
  ming.hex=jin.hex=mongol.hex;
  battles(s);
  expect(mongol.sol).toBeLessThan(old[0]);
  expect(ming.sol).toBeLessThan(old[1]);
});

it('丙子之役实发奏折，先批后由廷议派现役明军援救朝鲜',()=>{
  const s=newTurnGame(seed).state, yizhou=cityById(s,'yizhou');
  s.day=calendarDay('1636-11-30');
  const events:string[]=[];
  expect(canEnter(s,'ming',yizhou.h)).toBe(false);
  dayTick(s,{event:id=>events.push(id)});
  expect(iso(s)).toBe('1636-12-01');
  expect(events).toContain('korea-war');
  const campaign=s.politics!.foreign.koreaWar!;
  expect(campaign.relief).toBe('waiting');
  expect(canEnter(s,'jin',yizhou.h)).toBe(true);
  expect(applyEventOption(s,'korea-war',0)).toBe(true);
  expect(s.politics!.agendas).toContainEqual({issue:'relief'});
  const before=s.armies.filter(a=>a.own==='ming').reduce((n,a)=>n+a.sol,0);
  expect(submitMotion(s,{issue:'relief'})).toBe(true);
  expect(campaign.relief).toBe('sent');
  expect(s.armies.find(a=>a.name==='援朝军')).toMatchObject({own:'ming',hex:yizhou.h,sol:D.koreaReliefTroops});
  expect(s.armies.filter(a=>a.own==='ming').reduce((n,a)=>n+a.sol,0)).toBeCloseTo(before,8);
  expect(canEnter(s,'ming',yizhou.h)).toBe(true);
  setOwner(s,yizhou.h,'jin');
  expect(hostile(s,'korea','jin')).toBe(true);
  const relief=s.armies.find(a=>a.name==='援朝军')!;
  s.day=campaign.until-1;
  dayTick(s,{event:()=>{}});
  expect(s.politics!.foreign.koreaWar).toBeUndefined();
  expect(relief.hex).toBe(relief.home);
});

it('第 12 版案卷已提交的旧周完成后才启用外交，迁移前后日志可以重放',()=>{
  const s=newTurnGame(seed).state;
  delete s.politics;
  s.fired.wei=true;
  const old=importTurnGame(s);
  expect(queueCommand(old,{type:'decree',id:'liaoxiang'})).toBe(true);
  expect(beginTurn(old)).toBe(true);
  old.history[0].ruleVersion=10;
  const game=migrateSave({...encodeSave(old),version:12});
  expect(game.state.politics).toBeUndefined();
  resolveTurn(game);expect(finishPlayback(game)).toBe(true);expect(closeReport(game)).toBe(true);
  expect(game.state.politics?.foreign.border).toBe(D.borderInitial);
  expect(game.state.dec.liaoxiang).toBe(true);
  expect(replayTurnLog(game)).toEqual(game);
});

it('后金夺城而且正在关内围攻京师时，两档条件都不能换来停战',()=>{
  const s=newTurnGame(seed).state, capital=cityById(s,'jingshi'), outskirts=cityById(s,'jizhou');
  const jin=s.armies.find(a=>a.own==='jin')!;
  s.jin={mode:'raid',last:1629,end:90,armies:[jin.id]};
  capture(s,outskirts,'jin',[jin]);
  jin.hex=capital.h;
  capital.siege=D.capitalSiegeAdvantage;
  expect(peaceQuote(s,'silver').rejection).toContain('围攻京师占优');
  expect(peaceQuote(s,'market').rejection).toContain('围攻京师占优');
  const money=s.taicang;
  expect(submitMotion(s,market)).toBe(true);
  expect(submitMotion(s,market,true)).toBe(true);
  expect(jinTruce(s)).toBe(false);
  expect(s.taicang).toBe(money);
  expect(s.politics!.review!.peaceCount).toBe(0);
  expect(s.politics!.news.at(-1)).toMatchObject({kind:'diplomacy',title:'后金拒绝议和',
    detail:expect.stringContaining('围攻京师占优')});
});

it('高边衅要求互市和更高岁币，冷却期满才能再次提出',()=>{
  const s=newTurnGame(seed).state, f=s.politics!.foreign;
  const base=peaceQuote(s,'market').annual;
  f.border=D.borderDemandAt+D.borderPriceStep;
  expect(peaceQuote(s,'silver').rejection).toContain('边衅过高');
  const annual=base+2*D.borderSurcharge;
  expect(peaceQuote(s,'market').annual).toBe(annual);
  const money=s.taicang;
  submitMotion(s,silver);submitMotion(s,silver,true);
  expect(jinTruce(s)).toBe(false);
  submitMotion(s,market);submitMotion(s,market,true);
  expect(jinTruce(s)).toBe(true);
  expect(s.taicang).toBe(money-annual);
  expect(f.marketUntil).toBe(D.marketWeeks*TURN_DAYS);
  const review=s.politics!.review!;
  s.day=f.truceUntil;
  expect(jinTruce(s)).toBe(false);
  expect(motionBlock(s,silver)).toContain('停战冷却');
  expect(submitMotion(s,silver)).toBe(false);
  s.day=review.cooldownUntil-1;
  expect(submitMotion(s,silver)).toBe(false);
  s.day++;
  expect(motionBlock(s,silver)).toBeUndefined();
  s.day=calendarDay('1628-10-01');
  const balance=s.taicang;
  expect(settlePeaceTribute(s)).toBe(annual);
  expect(s.taicang).toBe(balance-annual);
  expect(review.tributePaid).toBe(2*annual);
  expect(settlePeaceTribute(s)).toBe(0);
});

it('三次有效议和在廷议代价之外，清议和威望逐次加重',()=>{
  const s=newTurnGame(seed).state, review=s.politics!.review!;
  for(let i=0;i<3;i++){
    const before=[s.military!.qingyi,s.weiwang];
    expect(submitMotion(s,silver)).toBe(true);
    expect(submitMotion(s,silver,true)).toBe(true);
    expect(review.peaceCount).toBe(i+1);
    expect(before[0]-s.military!.qingyi).toBe(D.peaceQingyi+i*D.renewalQingyi);
    expect(before[1]-s.weiwang).toBe(C.edictPrestige+D.peacePrestige+i*D.renewalPrestige);
    s.day=review.cooldownUntil;
  }
});

it('三饷压低普通城安定目标，受灾省的流民与民变判定加倍',()=>{
  const s=newTurnGame(seed).state,c=cityById(s,'yongping'), province=unrestProvince(c.h);
  for(const issue of ['liaoxiang','jiaoxiang','lianxiang'] as const) expect(submitMotion(s,{issue})).toBe(true);
  expect(cityPeaceTarget(s,c)).toBeLessThan(30);
  s.cities=[c];
  c.development!.peace=25;
  const review=s.politics!.review!, impact=provinceUnrest(review,province), numeric=C.levyUnrest;
  impact.available=numeric.bands;
  const lowRisk=numeric.revoltChance*3, highRisk=lowRisk*numeric.disasterMultiplier;
  let cursor=0;
  while(true){
    const draw=random({rng:cursor});
    if(draw>=lowRisk&&draw<highRisk)break;
    cursor++;
  }
  review.rng=cursor;
  const storm=structuredClone(s);
  storm.cities[0].development!.disasterUntil=storm.day+TURN_DAYS;
  settleProvincialLevies(s);
  settleProvincialLevies(storm);
  const after=storm.politics!.review!.provinces[province];
  expect(impact.levyUprisings).toBe(0);
  expect(after.levyUprisings).toBe(1);
  expect(after.refugees-impact.refugees*numeric.disasterMultiplier).toBeLessThan(1.01);
  expect(after.refugees).toBeGreaterThan(impact.refugees);
});

it.runIf(map.source==='legacy')('同种子只开三饷可撑过原终局，但流寇兵力与省级民变明显增加',()=>{
  const baseline=runTurns(seed,224), taxed=runTurns(seed,224,g=>
    g.eventQueue.length?[{type:'choose',event:g.eventQueue[0].id,option:0}]:g.turn===1?
      (['liaoxiang','jiaoxiang','lianxiang'] as const).map(issue=>({type:'motion',motion:{issue}})):[]);
  const rebels=(s:typeof taxed.state)=>s.armies.filter(a=>a.own==='liu').reduce((sum,a)=>sum+a.sol,0);
  expect(iso(baseline.state)).toBe('1632-01-11');
  expect(taxed.state.over).toBe(false);
  expect(rebels(taxed.state)).toBeGreaterThan(2*rebels(baseline.state));
  expect(taxed.state.politics!.review!.levyRevenue).toBe(1071);
  expect(Object.values(taxed.state.politics!.review!.provinces).reduce((n,p)=>n+p.levyUprisings,0)).toBeGreaterThan(0);
},60_000);
