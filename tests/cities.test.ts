import { describe, expect, it } from 'vitest';
import { B, TURN_DAYS } from '../src/sim/balance.ts';
import {
  advanceCityWeek, cityFort, cityIsDisaster, cityOrderBlock, cityPeaceTarget, cityRank, cityTax, executeCityOrder,
  garrisonCapacity, governorInfo, hasCityDefense, populationCapacity, recruitment, relayStrength, settleCityMonth, workRate,
} from '../src/sim/cityEconomy.ts';
import { execute } from '../src/sim/commands.ts';
import { applyEventOption, fire } from '../src/sim/events.ts';
import { cityById, date, iso, ming, mingPayroll, setOwner } from '../src/sim/state.ts';
import { acknowledgeInterrupt, beginTurn, closeReport, finishPlayback, newTurnGame, queueCommand, replayTurnLog,
  resolveTurn, reviewLetter, runTurns } from '../src/sim/turns.ts';
import { map, provinceOf } from '../src/sim/map.ts';

describe('州城经营',()=>{
  const setup=()=>newTurnGame(1627).state;
  it('两京与府州按数据开局，只有部分府城已有知府',()=>{
    const s=setup();
    expect(cityRank(cityById(s,'jingshi'))).toBe('jing');
    if (map.source==='legacy') expect(cityRank(cityById(s,'nanjing'))).toBe('jing');
    expect(cityRank(cityById(s,'jizhou'))).toBe('zhou');
    expect(cityRank(cityById(s,'yongping'))).toBe('fu');
    expect(governorInfo(s,cityById(s,'jingshi'))?.name).toBe('顺天府尹');
    expect(governorInfo(s,cityById(s,'yongping'))).toBeNull();
  });
  it('县升州要求丁口、完工建筑和银两，关隘永久锁定',()=>{
    const s=setup(), city=cityById(s,'luoyang'), d=city.development!;
    const upgrade={type:'cityUpgrade',city:city.id} as const;
    expect(executeCityOrder(s,upgrade)).toBe(false);
    d.population=B.cities.ranks.xian.upgrade.people;
    expect(executeCityOrder(s,upgrade)).toBe(false);
    d.buildings=['walls','granary'];
    s.taicang=B.cities.ranks.xian.upgrade.silver-1;
    expect(executeCityOrder(s,upgrade)).toBe(false);
    s.taicang++;
    expect(executeCityOrder(s,upgrade)).toBe(true);
    expect([d.rank,garrisonCapacity(city),s.taicang]).toEqual(['zhou',2,0]);
    expect(cityOrderBlock(s,{type:'cityUpgrade',city:'shanhai'})).toContain('不能升级');
    settleCityMonth(s);
    expect(s.log.find(x=>x.kind==='monthly')?.m).toContain('洛阳升为州');
  });
  it('建筑检查栏位、等级、地点、前置、重复与银两，城防完工生效',()=>{
    const s=setup(), city=cityById(s,'yongping'), before=cityFort(city);
    expect(cityOrderBlock(s,{type:'build',city:'luoyang',building:'taxOffice'})).toMatch(/等级/);
    expect(cityOrderBlock(s,{type:'build',city:'yongping',building:'canalToll'})).toMatch(/地点/);
    expect(cityOrderBlock(s,{type:'build',city:'yongping',building:'towers'})).toMatch(/西洋火器/);
    expect(executeCityOrder(s,{type:'build',city:city.id,building:'walls'})).toBe(true);
    expect(executeCityOrder(s,{type:'build',city:city.id,building:'fields'})).toBe(false);
    for (let i=0;i<B.cities.buildings.walls.weeks-1;i++) advanceCityWeek(s);
    expect(cityFort(city)).toBe(before);
    advanceCityWeek(s);
    expect(cityFort(city)-before).toBe(B.cities.buildings.walls.fort*B.cities.fortPointFactor);
    expect(cityOrderBlock(s,{type:'build',city:city.id,building:'walls'})).toMatch(/建成/);
    cityById(s,'luoyang').development!.buildings=['walls','granary'];
    expect(cityOrderBlock(s,{type:'build',city:'luoyang',building:'relay'})).toMatch(/满/);
  });
  it('知府按治理提高收入、营建和安定，委政遵循方针并尊重预算',()=>{
    const s=setup(), city=cityById(s,'yongping'), d=city.development!;
    const prefs=B.cities.governor;
    expect(cityTax(s,city)).toBeCloseTo(city.tax*(1+B.cities.ranks.fu.output)*(1+prefs.vacantFu));
    expect(executeCityOrder(s,{type:'delegate',city:city.id,priority:'farm'})).toBe(false);
    expect(executeCityOrder(s,{type:'governor',city:city.id,person:{id:'hanyuan',military:false}})).toBe(true);
    expect(workRate(s,city)).toBeCloseTo(1+prefs.skills.senior*prefs.workPerPoint);
    const prev=d.peace;
    settleCityMonth(s);
    expect(d.peace).toBeCloseTo(prev+prefs.skills.senior*prefs.peaceTargetPerPoint*B.cities.peace.adjustment);
    expect(governorInfo(s,city)?.xp).toBe(prefs.experience.month);
    expect(executeCityOrder(s,{type:'delegate',city:city.id,priority:'farm'})).toBe(true);
    s.taicang=0;
    advanceCityWeek(s);
    expect(d.work).toBeNull();
    s.taicang=B.cities.buildings.fields.silver;
    advanceCityWeek(s);
    expect(d.work).toBeNull();
    s.taicang+=mingPayroll(s);
    advanceCityWeek(s);
    expect(d.work).toMatchObject({id:'fields',progress:0});
    expect(s.taicang).toBeCloseTo(mingPayroll(s));
  });
  it('武将以守值折半治理，低安定减税，围城粮储只出不进',()=>{
    const s=setup(), c=cityById(s,'yongping'), d=c.development!, id=s.armies[0].gen!;
    const peace=d.peace, stock=d.grain, pop=d.population;
    expect(executeCityOrder(s,{type:'governor',city:c.id,person:{id,military:true}})).toBe(true);
    expect(governorInfo(s,c)?.politics).toBe(Math.floor(s.generals[id].d*B.cities.governor.militaryFactor));
    expect(d.peace).toBe(peace);
    expect(cityPeaceTarget(s,c)).toBeCloseTo(peace+B.cities.governor.militaryPeace+
      governorInfo(s,c)!.politics*B.cities.governor.peaceTargetPerPoint);
    const regular=cityTax(s,c);
    d.peace=B.cities.peace.low-1;
    expect(cityTax(s,c)).toBeCloseTo(regular*B.cities.peace.lowTax);
    c.siege=.2;
    settleCityMonth(s);
    expect(d.grain).toBeLessThan(stock);
    expect(d.population).toBeLessThan(pop);
  });
  it.each([['farm','fields'],['army','walls'],['trade','taxOffice']] as const)(
    '委政 %s 遵循对应优先顺序，跳过地点不合的项目', (priority,building)=>{
      const s=setup(), city=cityById(s,'yongping');
      expect(executeCityOrder(s,{type:'governor',city:city.id,person:{id:'hanyuan',military:false}})).toBe(true);
      expect(executeCityOrder(s,{type:'delegate',city:city.id,priority})).toBe(true);
      advanceCityWeek(s);
      expect(city.development?.work?.id).toBe(building);
    },
  );
  it('丁口不足时按剩余丁口募兵，按比例收银，空城满额仍受守军栏限制',()=>{
    const s=setup(), c=cityById(s,'luoyang'), d=c.development!, treasury=s.taicang;
    d.population=600;
    expect(recruitment(s,c).recruits).toBe(600);
    expect(execute(s,{type:'recruit',targetHex:c.h})).toBe(true);
    expect(d.population).toBe(0);
    expect(s.taicang).toBeCloseTo(treasury-B.orders.recruitCost*600/B.orders.recruits);
    expect(s.armies.find(a=>a.hex===c.h)?.sol).toBe(600);
    expect(execute(s,{type:'recruit',targetHex:c.h})).toBe(false);
    d.population=1000;
    s.armies.find(a=>a.hex===c.h)!.path=[map.hexes[c.h].n[0]];
    expect(recruitment(s,c).blocked).toBe('城内守军已满');
  });
  it('坚守部队优先占驻防名额，溃军腾出名额，裁驿取消行军加成',()=>{
    const s=setup(), c=cityById(s,'luoyang');
    const [field,guard]=s.armies.filter(a=>a.own==='ming');
    field.hex=guard.hex=c.h;
    guard.stance='hold';
    expect(hasCityDefense(s,c,guard)).toBe(true);
    expect(hasCityDefense(s,c,field)).toBe(false);
    guard.routed=1;
    expect(hasCityDefense(s,c,field)).toBe(true);
    c.development!.buildings=['relay'];
    expect(relayStrength(s,c)).toBe(B.cities.buildings.relay.march);
    s.flags.yizhan=true;
    expect(relayStrength(s,c)).toBe(0);
  });
  it('地方定位满两周生效，朝廷大工程全国只可完成一次',()=>{
    const s=setup(), c=cityById(s,'jingshi'), d=c.development!, wall=cityFort(c);
    expect(executeCityOrder(s,{type:'cityFocus',city:c.id,focus:'military'})).toBe(true);
    s.day=TURN_DAYS;
    advanceCityWeek(s); expect(d.focus).toBeNull();
    s.day+=TURN_DAYS;
    advanceCityWeek(s); expect(d.focus).toBe('military');
    expect(garrisonCapacity(c)).toBe(B.cities.ranks.jing.garrison+1);
    expect(cityOrderBlock(s,{type:'cityFocus',city:c.id,focus:'trade'})).toMatch(/冷却/);
    const issue={type:'project',city:c.id,project:'capital'} as const;
    expect(executeCityOrder(s,issue)).toBe(true);
    for (let i=0;i<B.cities.projects.capital.weeks;i++) advanceCityWeek(s);
    expect(cityFort(c)).toBe(wall+(B.cities.focus.military.fort+B.cities.projects.capital.fort)*B.cities.fortPointFactor);
    expect(executeCityOrder(s,issue)).toBe(false);
    setOwner(s,c.h,'jin');
    expect(cityOrderBlock(s,issue)).toMatch(/控制/);
  });
  it('历史灾害与预备仓、本地赈济和科举候选联动',()=>{
    const s=setup(), c=cityById(s,'yanan'), d=c.development!, before=d.population;
    d.buildings=['granary','academy'];
    fire(s,'drought');
    expect(cityIsDisaster(s,c)).toBe(true);
    settleCityMonth(s);
    expect(d.population).toBeGreaterThanOrEqual(before);
    expect(applyEventOption(s,'drought',0)).toBe(true);
    expect(applyEventOption(s,'keju',0)).toBe(true);
    expect(Object.keys(s.cityEconomy!.officials).filter(id=>id.startsWith('civil-exam-'))).toHaveLength(2);
  });
  it('超出承载上限缓慢回落，安定从高处回落、仍照常承受围城和灾害的扣减',()=>{
    const s=setup(), city=cityById(s,'jingshi'), d=city.development!;
    const {peace,governor,population}=B.cities;
    d.buildings=['academy'];
    d.focus='military';
    d.peace=90;
    const excess=10_000, capacity=populationCapacity(city);
    d.population=capacity+excess;
    const goal=peace.initial+B.cities.buildings.academy.peace+B.cities.focus.military.peace+
      governor.skills.capital*governor.peaceTargetPerPoint;
    expect(cityPeaceTarget(s,city)).toBeCloseTo(goal);
    settleCityMonth(s);
    expect(d.population).toBe(capacity+excess-Math.ceil(excess*population.excessDecline));
    expect(d.peace).toBeCloseTo(90+(goal-90)*peace.adjustment);
    d.peace=40;
    d.disasterUntil=TURN_DAYS;
    city.siege=.1;
    settleCityMonth(s);
    expect(d.peace).toBeCloseTo(40+(goal-40)*peace.adjustment+peace.siege+peace.disaster);
  });
  it('三城按太仓余量委政 12 周，留足当前明军的下月饷银',()=>{
    const g=newTurnGame(1627), s=g.state;
    const appointments=[['yongping','hanyuan'],['datong','zhouyanru'],['jizhou','wentiren']] as const;
    // 去掉查抄入账，让三城第一周开工后恰好只剩一月饷银。
    s.fired.wei=true;
    const budget=mingPayroll(s);
    expect(budget).toBeGreaterThan(ming(s).reduce((total,a)=>total+a.sol,0)/B.economy.payrollUnit);
    s.taicang=budget+appointments.length*B.cities.buildings.fields.silver;
    for (const [city,id] of appointments) {
      expect(queueCommand(g,{type:'governor',city,person:{id,military:false}})).toBe(true);
      expect(queueCommand(g,{type:'delegate',city,priority:'farm'})).toBe(true);
    }
    for (let week=0;week<12;week++) {
      while (g.eventQueue.length) expect(reviewLetter(g,0)).toBe(true);
      expect(beginTurn(g)).toBe(true);
      resolveTurn(g);
      while (acknowledgeInterrupt(g)) resolveTurn(g);
      if (week===0) {
        expect(s.taicang).toBeCloseTo(mingPayroll(s));
        for (const [city] of appointments) expect(cityById(s,city).development?.work?.id).toBe('fields');
      }
      expect(s.arrears).toBe(0);
      expect(finishPlayback(g)).toBe(true);
      expect(closeReport(g)).toBe(true);
    }
    expect(s.day).toBe(12*TURN_DAYS);
    for (const [city] of appointments) {
      const d=cityById(s,city).development!;
      expect(d.buildings).toEqual(['fields']);
      expect(d.work).toBeNull();
    }
    expect(s.log.some(entry=>entry.m.includes('九边欠饷已'))).toBe(false);
  });
  it.runIf(map.source==='legacy')('城务单独跑至 1644 年，北直隶在 ±20%，陕晋受灾城净减，营建城多约五成',()=>{
    const passive=setup(), developed=setup(), town=cityById(developed,'yongping');
    expect(executeCityOrder(developed,{type:'build',city:town.id,building:'fields'})).toBe(true);
    const endingDay=(Date.parse(B.calendar.end)-Date.parse(B.calendar.start))/B.calendar.dayMs;
    const ranDrought=new Set<string>();
    for (const s of [passive,developed]) {
      while (s.day<endingDay) {
        s.day++;
        if (date(s).getUTCDate()===1) {
          settleCityMonth(s);
          if (iso(s)==='1628-03-01') fire(s,'drought');
          if (s===passive) for (const c of s.cities) if (cityIsDisaster(s,c)) ranDrought.add(c.id);
        }
        if (s.day%TURN_DAYS) continue;
        if (s.modal==='drought') expect(applyEventOption(s,'drought',0)).toBe(true);
        advanceCityWeek(s);
        if (s===developed && !town.development!.work &&
            town.development!.buildings.length===1)
          expect(executeCityOrder(s,{type:'build',city:town.id,building:'granary'})).toBe(true);
      }
      expect(iso(s)).toBe(B.calendar.end);
    }
    const inRegions=(...names:string[])=>passive.cities.filter(c=>names.includes(provinceOf(map.hexes[c.h],c.own)));
    for (const c of inRegions('北直隶')) {
      const d=c.development!, ratio=d.population/B.cities.ranks[d.rank].people;
      expect(ratio,c.n).toBeGreaterThanOrEqual(.8);
      expect(ratio,c.n).toBeLessThanOrEqual(1.2);
    }
    for (const c of inRegions('陕西','山西')) {
      expect(ranDrought.has(c.id),c.n).toBe(true);
      expect(c.development!.population,c.n).toBeLessThan(B.cities.ranks[c.development!.rank].people);
    }
    expect(town.development!.buildings).toEqual(['fields','granary']);
    const ratio=town.development!.population/B.cities.ranks.fu.people;
    expect(ratio).toBeGreaterThanOrEqual(1.45);
    expect(ratio).toBeLessThanOrEqual(1.55);
  });
  it('委政连续十二周确定性推进，并逐字段重放城务',()=>{
    const policy:Parameters<typeof runTurns>[2]=g=>g.eventQueue.length?
      [{type:'choose',event:g.eventQueue[0].id,option:0}]:g.turn===1?
      [{type:'governor',city:'yongping',person:{id:'hanyuan',military:false}},
        {type:'delegate',city:'yongping',priority:'farm'}]:[];
    const g=runTurns(1627,12,policy);
    expect(g.state.day).toBe(12*TURN_DAYS);
    expect(cityById(g.state,'yongping').development!.buildings).toContain('fields');
    expect(g.state.taicang).toBeGreaterThanOrEqual(0);
    expect(replayTurnLog(g)).toEqual(g);
    expect(runTurns(1627,12,policy)).toEqual(g);
  });
});
