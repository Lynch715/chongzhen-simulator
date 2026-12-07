import { describe, expect, it } from 'vitest';
import { B, TURN_DAYS } from '../src/sim/balance.ts';
import { cityPeaceTarget, grainCapacity, settleCityMonth } from '../src/sim/cityEconomy.ts';
import { aiLiu } from '../src/sim/ai/liu.ts';
import { sieges } from '../src/sim/combat.ts';
import { execute } from '../src/sim/commands.ts';
import { moraleCap, upkeepArmies } from '../src/sim/economy.ts';
import { map } from '../src/sim/map.ts';
import { cityById, setOwner } from '../src/sim/state.ts';
import { advanceSupplyWeek, settleSupplyMonth, supplyOf, supplyRange } from '../src/sim/supply.ts';
import { beginTurn, importTurnGame, newTurnGame, queueCommand, replayTurnLog, resolveTurn } from '../src/sim/turns.ts';
import { displayGrainInText, grainText } from '../src/ui/grain.ts';

const S=B.supply;
const dayOn=(value:string)=>(Date.parse(value)-Date.parse(B.calendar.start))/B.calendar.dayMs;
function road(length:number, mountain=false) {
  for (const cell of map.hexes) {
    if (cell.c+length>map.cols) continue;
    const tiles=map.hexes.slice(cell.i,cell.i+length);
    if (tiles.length!==length || !tiles.slice(1).every(h=>h.terrain==='plain'||(mountain && h.terrain==='mount')) ||
        tiles[0].terrain!=='plain' || mountain && !tiles.slice(1).some(h=>h.terrain==='mount')) continue;
    return tiles.map(h=>h.i);
  }
  throw new Error('测试需要一条陆路');
}

function line(length:number,mountain=false) {
  const s=newTurnGame(1627).state, tiles=road(length,mountain);
  const source=cityById(s,'jingshi'), army=s.armies[0];
  s.armies=[army];
  s.cities=[source];
  source.h=tiles[0];
  s.owner=s.owner.map(own=>own==='sea'?own:'korea');
  for (const id of tiles) setOwner(s,id,'ming');
  army.hex=tiles.at(-1)!;
  army.sol=10_000;
  return {s,tiles,source,army};
}
function next(s:ReturnType<typeof line>['s']) {
  s.day+=TURN_DAYS;
  return advanceSupplyWeek(s);
}

describe('粮秣与补给',()=>{
  it('六格边界算接近上限，城粮扣除；第七格判离城太远',()=>{
    const {s,tiles,source,army}=line(S.range+2);
    army.hex=tiles[S.range];
    const before=source.development!.grain;
    next(s);
    expect(supplyOf(s,army)).toMatchObject({status:'edge',cost:S.range,city:'jingshi'});
    expect(supplyOf(s,army)?.path).toEqual(tiles.slice(0,S.range+1));
    expect(source.development!.grain).toBe(before-Math.ceil(army.sol*S.ration));
    army.hex=tiles[S.range+1];
    next(s);
    expect(supplyOf(s,army)).toMatchObject({status:'short',reason:'distance'});
  });
  it('敌军切断通路后保留本周缓存，下一周断粮而且不能恢复士气',()=>{
    const {s,tiles,army}=line(S.range);
    next(s);
    setOwner(s,tiles[2],'jin');
    expect(advanceSupplyWeek(s)).toEqual([]);
    expect(supplyOf(s,army)?.status).not.toBe('short');
    const soldiers=army.sol, morale=army.mor;
    const notes=next(s);
    expect(notes[0]).toMatchObject({kind:'supply',detail:'粮道被敌军截断'});
    expect(army.sol).toBe(soldiers*(1-S.troopLoss));
    expect(army.mor).toBeCloseTo(morale-S.moraleLoss);
    upkeepArmies(s);
    expect(army.mor).toBeCloseTo(morale-S.moraleLoss);
  });
  it('每个山地格算两格，直线可达但山路超出范围时说明原因',()=>{
    const {s,army}=line(S.range+1,true);
    next(s);
    expect(supplyOf(s,army)).toMatchObject({status:'short',reason:'mountain'});
  });
  it.runIf(map.source==='legacy')('围城或失陷都会令当月漕粮归零，运河完工让损耗减半',()=>{
    const s=newTurnGame(1627).state, huai=cityById(s,'huaian');
    settleSupplyMonth(s);
    expect(s.supply?.shipment?.received).toBe(S.shipment*(1-S.canalLoss));
    s.cityEconomy!.projects.push('canal');
    settleSupplyMonth(s);
    expect(s.supply?.shipment?.received).toBe(S.shipment*(1-S.canalLoss*S.dredgedLossFactor));
    huai.siege=.1;
    settleSupplyMonth(s);
    expect(s.supply?.shipment).toMatchObject({blocked:'淮安被围',received:0});
    huai.siege=0;
    setOwner(s,cityById(s,'linqing').h,'jin');
    settleSupplyMonth(s);
    expect(s.supply?.shipment).toMatchObject({blocked:'临清失陷',received:0,reopen:'收复临清可复漕'});
    setOwner(s,huai.h,'jin');
    settleSupplyMonth(s);
    expect(s.supply?.shipment?.reopen).toBe('收复淮安、临清可复漕');
    setOwner(s,huai.h,'ming');
    s.supply!.depot=0;
    settleSupplyMonth(s);
    s.armies[0].mor=1;
    upkeepArmies(s);
    expect(s.supply!.depotArrears).toBe(0);
    expect(s.armies[0].mor).toBe(1);
    s.cities=s.cities.filter(c=>c.id!=='linqing');
    settleSupplyMonth(s);
    expect(s.supply?.shipment).toMatchObject({blocked:'舆图缺少漕运城池',received:0});
  });
  it.runIf(map.source==='legacy')('断漕依次用京仓和京师城粮，两仓不足才扣缺粮安定并压京营士气',()=>{
    const s=newTurnGame(1627).state, gate=cityById(s,'huaian'), capital=cityById(s,'jingshi'), guard=s.armies[0];
    const depot=s.supply!, local=capital.development!;
    const need=Math.ceil(local.population*B.cities.grain.foodPerPerson);
    for(const city of s.cities) city.development!.grain=grainCapacity(city);
    capital.siege=.1;
    depot.depot=need;
    local.grain=need+1000;
    const settle=(day:string)=>{
      s.day=dayOn(day);
      const peaceWithoutShortage=local.peace+(cityPeaceTarget(s,capital)-local.peace)*B.cities.peace.adjustment+
        B.cities.peace.siege;
      settleCityMonth(s,false,settleSupplyMonth(s));
      return peaceWithoutShortage;
    };

    setOwner(s,gate.h,'jin');
    expect(settle('1627-11-01')).toBeCloseTo(local.peace);
    expect(depot.depot).toBe(0);
    expect(local.grain).toBe(need+1000);
    expect(depot.shipment?.capital?.cityPaid).toBe(0);
    expect(depot.depotArrears).toBe(0);
    expect(settle('1627-12-01')).toBeCloseTo(local.peace);
    expect(local.grain).toBeLessThan(need+1000);
    expect(depot.shipment?.capital?.cityPaid).toBeGreaterThan(0);
    expect(depot.depotArrears).toBe(0);
    expect(s.log.some(l=>l.m.includes('动用京师城粮'))).toBe(true);
    const expected=settle('1628-01-01');
    expect(depot.depot).toBe(0);
    expect(local.grain).toBe(0);
    expect(depot.depotArrears).toBe(1);
    expect(local.peace).toBeLessThan(expected);
    guard.mor=1;
    upkeepArmies(s);
    expect(guard.mor).toBe(moraleCap(depot.depotArrears));

    setOwner(s,gate.h,'ming');
    settle('1628-02-01');
    expect(depot.depot).toBeGreaterThan(0);
    expect(depot.depotArrears).toBe(0);
  });
  it('驻京兵马每周先扣京仓，京师城粮不会被重复扣除',()=>{
    const s=newTurnGame(1627).state, capital=cityById(s,'jingshi'), guard=s.armies[0];
    s.armies=[guard];
    const depot=s.supply!, before=capital.development!.grain;
    next(s);
    const need=Math.ceil(guard.sol*S.ration);
    expect(depot.depot).toBe(S.initialDepot-need);
    expect(supplyOf(s,guard)).toMatchObject({received:need,depotReceived:need,remaining:depot.depot});
    expect(capital.development!.grain).toBe(before);
    depot.depot=100;
    next(s);
    expect(depot.depot).toBe(0);
    expect(capital.development!.grain).toBe(before-(need-100));
    expect(supplyOf(s,guard)).toMatchObject({received:need,depotReceived:100,city:'jingshi',status:'fed'});
    expect(depot.capitalCityArmyDraw).toBe(need-100);
  });
  it.runIf(map.source==='legacy')('海运三月拨到宁锦，整个冬季、天津失陷或接收城落敌均停运',()=>{
    const s=newTurnGame(1627).state, ning=cityById(s,'ningyuan');
    const depot=s.supply!, tianjin=cityById(s,'tianjin'), jinzhou=cityById(s,'jinzhou');
    for (const day of ['1627-11-01','1627-12-01','1628-01-01','1628-02-01']) {
      s.day=dayOn(day); settleSupplyMonth(s);
      expect(depot.seaLift).toMatchObject({blocked:'冬季海面封冻',received:0,arrivals:[]});
    }
    s.day=dayOn('1628-03-01');
    const stock=ning.development!.grain, previous=depot.depot;
    settleSupplyMonth(s);
    expect(depot.seaLift?.arrivals).toContainEqual({city:ning.id,received:S.seaLift.quotas.ningyuan});
    expect(ning.development!.grain).toBe(stock+S.seaLift.quotas.ningyuan);
    const account=depot.shipment!;
    expect(depot.depot).toBe(previous+account.received-account.issued-account.capital!.paid-depot.seaLift!.received);
    setOwner(s,tianjin.h,'jin'); settleSupplyMonth(s);
    expect(depot.seaLift).toMatchObject({blocked:'天津失陷',received:0,arrivals:[]});
    setOwner(s,tianjin.h,'ming');setOwner(s,jinzhou.h,'jin');settleSupplyMonth(s);
    expect(depot.seaLift).toMatchObject({blocked:'锦州失陷',received:0,arrivals:[]});
  });
  it('粮数在界面乘十，旧邸报的粮数照样换算，其他单位不变',()=>{
    expect(grainText(39600)).toBe('396,000 石');
    expect(displayGrainInText('入仓 9,000 石，零发 0 石，折损 500 人')).toBe('入仓 90,000 石，零发 0 石，折损 500 人');
  });
  it.runIf(map.source==='legacy')('漕运四城开局有常驻守军，流寇在早期优先选一般城池',()=>{
    const s=newTurnGame(1627).state;
    for(const [id,rule] of Object.entries(B.canalGarrisons)) {
      const city=cityById(s,id);
      expect(city.fort).toBe(rule.fort);
      expect(s.armies.find(a=>a.hex===city.h && a.own==='ming')).toMatchObject({
        home:city.h,sol:rule.soldiers,q:rule.quality,stance:'hold',
      });
    }
    const {tiles,army,s:scenario,source:inland}=line(4);
    const canal={...cityById(s,'linqing'),h:tiles[2],tax:6,fort:3};
    inland.h=tiles[0]; inland.tax=1; inland.fort=3;
    army.own='liu';army.hex=tiles[1];army.path=[];
    scenario.cities=[inland,canal];
    setOwner(scenario,army.hex,'liu');
    const late=structuredClone(scenario);
    aiLiu(scenario);
    late.day=dayOn(B.liu.earlyCanalUntil);
    aiLiu(late);
    expect(army.path.at(-1)).toBe(inland.h);
    expect(late.armies[0].path.at(-1)).toBe(canal.h);
  });
  it('守军只扣一次粮，断粮压士气、加快攻城，解围可从邻城回补',()=>{
    const s=newTurnGame(1627).state, city=cityById(s,'jingshi'), guard=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
    const donor=cityById(s,'tongzhou');
    s.armies=[guard]; city.siege=.1; s.supply!.depot=0;
    const starting=city.development!.grain;
    next(s);
    const cost=Math.ceil(guard.sol*S.ration)+Math.ceil(B.cities.ranks.jing.garrison*S.guardsPerSlot*S.ration);
    expect(city.development!.grain).toBe(starting-cost);
    city.development!.grain=0;
    const morale=guard.mor;
    next(s);
    expect(guard.mor).toBeCloseTo(morale-S.siegeMoraleLoss);
    expect(supplyOf(s,guard)?.reason).toBe('siege');
    const dry=structuredClone(s), fed=structuredClone(s);
    for (const state of [dry,fed]) state.armies=[{...enemy,hex:city.h}];
    fed.supply!.weekly!.sieges[city.h]=false;
    sieges(dry); sieges(fed);
    expect(cityById(dry,city.id).siege-.1).toBeCloseTo((cityById(fed,city.id).siege-.1)*S.hungrySiegeSpeed);
    const before=donor.development!.grain;
    city.siege=0;
    next(s);
    expect(city.development!.grain).toBeGreaterThan(0);
    expect(donor.development!.grain).toBeLessThan(before);
  });
  it('后金入关、明军修关宁锦防线增加各自范围；就地取粮扣地方安定',()=>{
    const s=newTurnGame(1627).state, army=s.armies[0], jin=s.armies.find(a=>a.own==='jin')!;
    expect(supplyRange(s,jin)).toBe(S.range);
    jin.hex=cityById(s,'jizhou').h;
    expect(supplyRange(s,jin)).toBe(S.range+S.jinInsideBonus);
    army.hex=cityById(s,'ningyuan').h;
    s.cityEconomy!.projects.push('frontier');
    expect(supplyRange(s,army)).toBe(S.range+S.frontierBonus);
    const town=cityById(s,'guangning');
    army.hex=town.h;
    const peace=town.development!.peace;
    const liu={...army,id:s.nid++,own:'liu' as const,name:'流寇一部'};
    s.armies=[army,liu];
    expect(execute(s,{type:'forage',armyId:army.id,enabled:true})).toBe(true);
    next(s);
    expect(supplyOf(s,army)?.status).toBe('forage');
    expect(supplyOf(s,liu)?.status).toBe('forage');
    expect(town.development!.peace).toBe(peace-2*S.forageCityPeace);
  });
  it('周报逐日帧保留周查日期，补给命令和缓存可以确定性重建',()=>{
    const state=newTurnGame(1627).state, army=state.armies[0];
    state.armies=[army];
    army.hex=cityById(state,'guangning').h;
    const game=importTurnGame(state);
    expect(queueCommand(game,{type:'forage',armyId:army.id,enabled:true})).toBe(true);
    expect(beginTurn(game)).toBe(true);
    resolveTurn(game);
    expect(game.chronicle!.frames[0].supply?.weekly).toBeUndefined();
    expect(game.chronicle!.frames.at(-1)?.supply?.weekly?.day).toBe(TURN_DAYS);
    expect(supplyOf(game.state,army)?.status).toBe('forage');
    expect(replayTurnLog(game)).toEqual(game);
  });
});
