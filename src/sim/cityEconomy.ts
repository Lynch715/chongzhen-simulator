import buildingData from '../data/buildings.json' with { type:'json' };
import rankData from '../data/city-levels.json' with { type:'json' };
import governorData from '../data/city-governors.json' with { type:'json' };
import disasterData from '../data/city-disasters.json' with { type:'json' };
import focusData from '../data/city-focus.json' with { type:'json' };
import projectData from '../data/city-projects.json' with { type:'json' };
import { B, clamp, TURN_DAYS } from './balance.ts';
import { map, provinceOf, type Owner, type Side } from './map.ts';
import { random } from './rng.ts';
import { add, cityById, citySpecs, date, iso, log, mingPayroll, setOwner, spawn, type Army, type City, type GameState } from './state.ts';
import { stanceOf } from './stances.ts';
import type { CapitalRation } from './supply.ts';
import { canCommand, isLiaodongOfficer, isLiaodongPost, officerArmy, retinueLimit, whitePikePost } from './officers.ts';
import { payrollRate, troopNumbers, troopTypes, type Troop } from './troops.ts';
import { frontierFortified } from './diplomacy.ts';
import { levyPeace, levyTargetLoss, recordUprising } from './politics.ts';
import { hostile } from './relations.ts';

const C=B.cities;
export type CityRank=keyof typeof rankData;
export type Building=keyof typeof buildingData;
export type Focus=keyof typeof focusData;
export type Project=keyof typeof projectData;
export type Priority=keyof typeof governorData.priorities;
type OfficerSkill=keyof typeof C.governor.skills;
type Work={type:'building'; id:Building; progress:number}|{type:'project'; id:Project; progress:number};
interface Governor { id:string; military:boolean }
interface Official { name:string; politics:number; xp:number; available?:string }
export interface CityDevelopment {
  rank:CityRank; population:number; grain:number; peace:number; disasterUntil:number;
  buildings:Building[]; work:Work|null; focus:Focus|null; focusNext:{id:Focus; day:number}|null; focusReady:number;
  governor:Governor|null; priority:Priority|null;
  households?:number;
}
export interface CityNews { id:number; day:number; cityId:string; kind:'construction'|'promotion'|'revolt'; text:string }
export interface CityEconomy { officials:Record<string,Official>; militaryXP:Record<string,number>; projects:Project[]; news:CityNews[]; nextNews:number; monthFrom:number }
export type CityOrder =
  | {type:'build'; city:string; building:Building}
  | {type:'project'; city:string; project:Project}
  | {type:'cityFocus'; city:string; focus:Focus}
  | {type:'cityUpgrade'|'cityRelief'; city:string}
  | {type:'governor'; city:string; person:Governor|null}
  | {type:'delegate'; city:string; priority:Priority|null};

type BuildingSpec={name:string;description:string;minRank?:CityRank;anyTag?:string[];locked?:string;militaryOpen?:boolean;famineShelter?:boolean};
type BuildingNumbers={silver:number;weeks:number;fort?:number;enemyLoss?:number;grain?:number;store?:number;
  tax?:number;recruitDiscount?:number;people?:number;capacity?:number;peace?:number;candidates?:number;march?:number};
const buildingNumbers:Record<Building,BuildingNumbers>=C.buildings;
export const buildings=buildingData as Record<Building,BuildingSpec>;
export const cityRanks:Record<CityRank,{name:string;next?:CityRank}>=rankData as Record<CityRank,{name:string;next?:CityRank}>;
export const cityFocus=focusData;
export const cityProjects=projectData;
export const priorities=governorData.priorities;
const officialData:Record<string,{name:string;skill:OfficerSkill;available?:string;city?:string}>=
  governorData.officials as Record<string,{name:string;skill:OfficerSkill;available?:string;city?:string}>;
const rankOrder=Object.keys(rankData) as CityRank[];
const specs=new Map(citySpecs.map(c=>[c.id,c]));
const keys=<T extends object>(obj:T)=>Object.keys(obj) as (keyof T)[];
export const cityTags=(c:City)=>specs.get(c.id)?.tags ?? [];
export const buildingDetails=(building:Building)=>buildingNumbers[building];
export const workDetails=(work:Work)=>work.type==='building'?buildingNumbers[work.id]:C.projects[work.id];
export const cityRank=(c:City)=>c.development?.rank ?? specs.get(c.id)?.rank ?? 'xian';

export function enableCityEconomy(s:GameState) {
  if (s.cityEconomy) return;
  s.cityEconomy={officials:{},militaryXP:{},projects:[],news:[],nextNews:0,monthFrom:0};
  for (const h of map.hexes.slice(s.owner.length)) s.owner.push(h.owner1627);
  const occupied=new Set(s.cities.map(c=>c.h));
  for (const spec of citySpecs) {
    if (!spec.southern || s.cities.some(c=>c.id===spec.id) || spec.la<map.south || spec.la>map.north ||
        spec.lo<map.west || spec.lo>map.east) continue;
    const available=(cell:typeof map.hexes[number])=>cell.terrain!=='sea' && !occupied.has(cell.i);
    const province=map.cityProvinces[spec.id];
    const local=province?map.nearest(spec.lo,spec.la,cell=>available(cell)&&cell.province===province):-1;
    const h=local<0?map.nearest(spec.lo,spec.la,available):local;
    if (h<0) continue;
    const {id,n,lo,la,own,fort,tax}=spec;
    const values=C.southern[id as keyof typeof C.southern] ?? {fort,tax};
    s.cities.push({id,n,lo,la,own,h,siege:0,...values});
    occupied.add(h); setOwner(s,h,own);
  }
  for (const c of s.cities) {
    const rank=cityRank(c), population=C.ranks[rank].people;
    c.development={rank,population,grain:Math.floor(population*C.grain.storePerPerson*C.grain.initialFill),
      peace:C.peace.initial,disasterUntil:0,buildings:[],work:null,focus:null,focusNext:null,focusReady:0,
      governor:null,priority:null};
  }
  for (const [id,spec] of Object.entries(officialData)) {
    s.cityEconomy.officials[id]={name:spec.name,politics:C.governor.skills[spec.skill],xp:0,
      ...(spec.available?{available:spec.available}:{})};
    const city=spec.city && cityById(s,spec.city);
    if (city && s.owner[city.h]==='ming') city.development!.governor={id,military:false};
  }
}

function buildingSum(c:City,field:keyof Omit<BuildingNumbers,'silver'|'weeks'>) {
  return c.development?.buildings.reduce((sum,id)=>sum+(buildingNumbers[id]?.[field] ?? 0),0) ?? 0;
}
export function governorInfo(s:GameState,c:City) {
  if (s.owner[c.h]!=='ming') return null;
  const d=c.development, governor=d?.governor;
  if (!governor) return null;
  if (!governor.military) {
    const official=s.cityEconomy?.officials[governor.id];
    return official?{name:official.name,politics:official.politics,xp:official.xp}:null;
  }
  const general=s.generals[governor.id];
  if (!general || general.dead) return null;
  const xp=s.cityEconomy?.militaryXP[governor.id] ?? 0;
  return {name:general.n,politics:Math.floor(general.d*C.governor.militaryFactor)+Math.floor(xp/C.governor.experience.level),
    xp:xp%C.governor.experience.level};
}
export function governorChoices(s:GameState,c:City) {
  if (!s.cityEconomy) return [];
  const used=s.cities.filter(city=>city.id!==c.id && s.owner[city.h]==='ming').map(city=>city.development?.governor?.id);
  const officials=Object.entries(s.cityEconomy.officials).filter(([id,o])=>
    id!==s.cab && !used.includes(id) && (!o.available || iso(s)>=o.available) && !s.armies.some(a=>a.gen===id) && !s.generals[id]?.dead);
  const officers=Object.values(s.generals).filter(g=>g.side==='ming' && g.unlocked && !g.dead && !used.includes(g.id) &&
    !s.cityEconomy!.officials[g.id] && (!s.military || canCommand(s,g)));
  return officials.map(([id,o])=>({id,name:o.name,politics:o.politics,military:false})).concat(
    officers.map(g=>({id:g.id,name:g.n,politics:Math.floor(g.d*C.governor.militaryFactor)+
      Math.floor((s.cityEconomy!.militaryXP[g.id] ?? 0)/C.governor.experience.level),military:true})));
}
export const governingElsewhere=(s:GameState,id:string)=>s.cities.some(c=>s.owner[c.h]==='ming' && c.development?.governor?.id===id);
const politics=(s:GameState,c:City)=>governorInfo(s,c)?.politics ?? 0;
export const workRate=(s:GameState,c:City)=>1+politics(s,c)*C.governor.workPerPoint;
const output=(s:GameState,c:City)=>(1+C.ranks[cityRank(c)].output)*
  (1+(governorInfo(s,c)?politics(s,c)*C.governor.outputPerPoint:cityRank(c)==='fu'?C.governor.vacantFu:0));
export const grainCapacity=(c:City)=>Math.floor((c.development?.population ?? 0)*C.grain.storePerPerson*(1+buildingSum(c,'store')));
export const garrisonCapacity=(c:City)=>C.ranks[cityRank(c)].garrison+(c.development?.focus==='military'?C.focus.military.garrison:0);
export function hasCityDefense(s:GameState,c:City,a:Army) {
  if (!c.development) return true;
  const hold=stanceOf(a)==='hold';
  let ahead=0;
  for (const other of s.armies) {
    if (other.id===a.id || other.own!==a.own || other.hex!==c.h || other.routed>0) continue;
    const otherHolds=stanceOf(other)==='hold';
    if ((otherHolds && !hold) || (otherHolds===hold && other.id<a.id)) ahead++;
  }
  return ahead<garrisonCapacity(c);
}
const activeDisaster=(s:GameState,c:City)=>(c.development?.disasterUntil ?? 0)>s.day;
export function cityIsDisaster(s:GameState,c:City) {
  if (activeDisaster(s,c)) return true;
  const now=date(s);
  return now.getUTCFullYear()>=Number(B.economy.famineYear) &&
    C.grain.famineMonths.includes(now.getUTCMonth()+1) &&
    disasterData.lateDroughtRegions.includes(provinceOf(map.hexes[c.h],c.own));
}
export const cityIsUneasy=(c:City)=>(c.development?.peace ?? C.peace.initial)<C.peace.low;
export const cityTax=(s:GameState,c:City)=>!c.development?c.tax:c.tax*output(s,c)*
  (1+buildingSum(c,'tax')+(c.development.focus==='trade'?C.focus.trade.tax:0))*(cityIsUneasy(c)?C.peace.lowTax:1);
export const cityFort=(c:City)=>c.fort+(buildingSum(c,'fort')+
  (c.development?.focus==='military'?C.focus.military.fort:0))*C.fortPointFactor;
export const cityDefenseLoss=(c:City)=>buildingSum(c,'enemyLoss');
export const relayStrength=(s:GameState,c:City|undefined)=>!c || s.flags.yizhan?0:buildingSum(c,'march');
export const examBonus=(s:GameState)=>s.cities.reduce((sum,c)=>s.owner[c.h]!=='ming'?sum:
  sum+buildingSum(c,'candidates')+(c.development?.focus==='culture'?C.focus.culture.candidates:0),0);
export function registerExamOfficial(s:GameState,id:string,name:string) {
  if (s.cityEconomy) s.cityEconomy.officials[id]={name,politics:C.governor.skills.entry,xp:0};
}
export function cityDisaster(s:GameState,regions:readonly string[],relief=false) {
  if (!s.cityEconomy) return;
  for (const c of s.cities) {
    if (s.owner[c.h]!=='ming' || !regions.includes(provinceOf(map.hexes[c.h],s.owner[c.h]))) continue;
    const d=c.development!;
    if (relief) {
      d.grain=Math.min(grainCapacity(c),d.grain+C.peace.reliefGrain);
      changePeace(d,C.peace.relief);
      earn(s,c,C.governor.experience.relief);
    } else d.disasterUntil=Math.max(d.disasterUntil,s.day+C.grain.disasterWeeks*TURN_DAYS);
  }
}
export function removeCityBuilding(s:GameState,id:Building) {
  for (const c of s.cities) {
    if (!c.development?.buildings.includes(id) || s.owner[c.h]!=='ming') continue;
    c.development.buildings=c.development.buildings.filter(b=>b!==id);
    c.development.grain=Math.min(c.development.grain,grainCapacity(c));
    news(s,c,'construction',c.n+'的'+buildings[id].name+'已关闭。');
  }
}

export function recruitment(s:GameState,c:City,troop:Troop='regular') {
  const d=c.development, armies=s.armies.filter(a=>a.own==='ming' && a.hex===c.h);
  const rule=Object.hasOwn(troopTypes,troop)?troopTypes[troop].recruit:undefined;
  let existing=armies.find(a=>!a.path.length), limit:number=B.orders.recruits, requirement:string|undefined;
  if (!rule || (!s.military && troop!=='regular')) requirement='此兵种暂不可募集';
  else switch (rule.condition) {
    case 'building':
      if (!d?.buildings.includes(rule.value as Building)) requirement='需要'+buildings[rule.value as Building].name;
      break;
    case 'tag':
      if (!cityTags(c).includes(rule.value!)) requirement='只能在九边重镇募集';
      break;
    case 'liaodong':
      existing=armies.find(a=>!a.path.length && isLiaodongOfficer(a.gen) && canCommand(s,s.generals[a.gen!]));
      if (!isLiaodongPost(c.id) || !existing) requirement='须在山海关、宁远或锦州由辽东将领领兵';
      break;
    case 'retinue':
      existing=armies.find(a=>!a.path.length && a.gen && canCommand(s,s.generals[a.gen]) &&
        (s.generals[a.gen].service?.raised ?? 0)<retinueLimit(a.gen));
      if (existing?.gen) limit=retinueLimit(existing.gen)-(s.generals[existing.gen].service?.raised ?? 0);
      else requirement='需要驻城主将且家丁名额有余';
      break;
    case 'policy':
      if (!s.flags[rule.value!]) requirement='需要国策「'+rule.label+'」';
      break;
    case 'qin':
      if (!whitePikePost(c.id) || !officerArmy(s,'qinliangyu') || !canCommand(s,s.generals.qinliangyu))
        requirement='须在石砫募集，且秦良玉已领兵';
      break;
  }
  const available=troop==='guard'?d?.households ?? 0:d?.population ?? B.orders.recruits;
  const recruits=Math.min(limit,available);
  const silver=B.orders.recruitCost*(recruits/B.orders.recruits)*(1-buildingSum(c,'recruitDiscount'))*
    (rule?troopNumbers(s)[troop].cost:1);
  const blocked=s.owner[c.h]!=='ming'?'这是敌方城市':c.siege>0?'城池正在被围':requirement ??
    (d && !existing && armies.length>=garrisonCapacity(c)?'城内守军已满':recruits<=0?(troop==='guard'?'卫所军户不足':'城里没有可募丁口'):
    s.taicang<silver?'太仓银不足':undefined);
  const payroll=rule?recruits*payrollRate(s,troop)/B.economy.payrollUnit:0;
  return {recruits,silver,payroll,existing,blocked};
}

export function seedHouseholds(c:City) {
  const d=c.development;
  if (d && (cityTags(c).includes('garrison') || d.buildings.includes('garrisonOffice')))
    d.households??=B.military.households.initial;
}

export function cityOrderBlock(s:GameState,order:CityOrder,legacyCities=false): string|undefined {
  const c=cityById(s,order.city), d=c?.development;
  if (!d || s.owner[c.h]!=='ming') return '需要控制这座城';
  if (c.siege>0) return '城池正在被围';
  const cost=(silver:number)=>s.taicang<silver?'太仓银不足':undefined;
  switch (order.type) {
    case 'build': {
      if (!Object.hasOwn(buildings,order.building)) return '建筑不存在';
      if (order.building==='relay' && s.politics?.relayClosed) return '廷议已裁撤驿站';
      const spec=buildings[order.building];
      if (spec.locked && !(s.military && spec.militaryOpen)) return spec.locked;
      if (d.work) return '已有营建工程';
      if (d.buildings.includes(order.building)) return '已经建成';
      if (d.buildings.length>=C.ranks[d.rank].slots) return '建筑栏已满';
      if (spec.minRank && rankOrder.indexOf(d.rank)<rankOrder.indexOf(spec.minRank)) return '城池等级不足';
      if (spec.anyTag && !spec.anyTag.some(tag=>cityTags(c).includes(tag))) return '该城不符合建造地点要求';
      return cost(buildingNumbers[order.building].silver);
    }
    case 'project': {
      if (!Object.hasOwn(cityProjects,order.project)) return '工程不存在';
      const project=cityProjects[order.project];
      if (!project.sites.includes(c.id)) return '请在工程所在城下令';
      if (d.work) return '已有营建工程';
      if (s.cityEconomy!.projects.includes(order.project)) return '全国已经完工';
      if (s.cities.some(city=>city.development?.work?.type==='project' && city.development.work.id===order.project)) return '全国已有此工程在修';
      if (!project.sites.every(id=>{const site=cityById(s,id);return site && s.owner[site.h]==='ming' && !site.siege;})) return '需要控制未被围的全部工程城池';
      return cost(C.projects[order.project].silver);
    }
    case 'cityFocus':
      if (!Object.hasOwn(cityFocus,order.focus) || (d.rank!=='fu' && d.rank!=='jing')) return '只有府城或京城可设置定位';
      if (d.focus===order.focus) return '当前定位';
      if (d.focusNext || d.focusReady>s.day) return '定位还在更改期或冷却期';
      return cost(C.focus.silver);
    case 'cityUpgrade': {
      const rule=C.ranks[d.rank];
      if (!('upgrade' in rule) || cityTags(c).includes('pass')) return '这座城不能升级';
      const {people,buildings:required,silver}=rule.upgrade;
      if (d.population<people || d.buildings.length<required) return '需要 '+people.toLocaleString('zh-CN')+' 丁口及 '+required+' 座建筑';
      return cost(silver);
    }
    case 'governor':
      if (order.person===null) return d.governor?undefined:'目前无人任职';
      if (order.person.id===d.governor?.id || !governorChoices(s,c).some(g=>g.id===order.person?.id && g.military===order.person.military))
        return '此人当前不能任命';
      return;
    case 'delegate':
      if (!governorInfo(s,c)) return '请先任命知府';
      return order.priority===null || Object.hasOwn(priorities,order.priority)?undefined:'方针无效';
    case 'cityRelief':
      if (!(legacyCities?activeDisaster(s,c):cityIsDisaster(s,c)) && !cityIsUneasy(c)) return '城内目前不需要赈济';
      return cost(C.peace.reliefSilver);
  }
}

function changePeace(d:CityDevelopment,delta:number) {
  d.peace=clamp(d.peace+delta,0,B.limits.statMax);
}
function earn(s:GameState,c:City,xp:number) {
  const d=c.development!, g=d.governor;
  if (!g || !governorInfo(s,c)) return;
  if (g.military) {
    const experience=s.cityEconomy!.militaryXP;
    experience[g.id]=(experience[g.id] ?? 0)+xp;
    return;
  }
  const official=s.cityEconomy!.officials[g.id], level=C.governor.experience.level;
  official.xp+=xp;
  official.politics+=Math.floor(official.xp/level);
  official.xp%=level;
}
function news(s:GameState,c:City,kind:CityNews['kind'],text:string) {
  const local=s.cityEconomy!;
  local.news.push({id:local.nextNews++,day:s.day,cityId:c.id,kind,text});
  if (kind==='revolt'||relayStrength(s,c)) log(s,text,kind==='revolt'?'w':'g',kind);
}
export function executeCityOrder(s:GameState,order:CityOrder,legacyCities=false):boolean {
  if (cityOrderBlock(s,order,legacyCities)) return false;
  const c=cityById(s,order.city), d=c.development!;
  switch (order.type) {
    case 'build':
      add(s,'taicang',-buildingNumbers[order.building].silver);
      d.work={type:'building',id:order.building,progress:0};
      break;
    case 'project':
      add(s,'taicang',-C.projects[order.project].silver);
      d.work={type:'project',id:order.project,progress:0};
      break;
    case 'cityFocus':
      add(s,'taicang',-C.focus.silver);
      d.focusNext={id:order.focus,day:s.day+C.focus.weeks*TURN_DAYS};
      d.focusReady=s.day+C.focus.cooldown*TURN_DAYS;
      break;
    case 'cityUpgrade': {
      const rule=C.ranks[d.rank];
      if (!('upgrade' in rule)) return false;
      add(s,'taicang',-rule.upgrade.silver);
      d.rank=cityRanks[d.rank].next!;
      news(s,c,'promotion',c.n+'升为'+cityRanks[d.rank].name+'。');
      break;
    }
    case 'governor':
      d.governor=order.person;
      if (legacyCities && order.person?.military) changePeace(d,C.governor.militaryPeace);
      if (!order.person) d.priority=null;
      break;
    case 'delegate': d.priority=order.priority; break;
    case 'cityRelief':
      add(s,'taicang',-C.peace.reliefSilver);
      d.grain=Math.min(grainCapacity(c),d.grain+C.peace.reliefGrain);
      changePeace(d,C.peace.relief);
      earn(s,c,C.governor.experience.relief);
      break;
  }
  return true;
}
function completeWork(s:GameState,c:City,work:Work,legacyCities:boolean) {
  const d=c.development!;
  if (work.type==='building') {
    d.buildings.push(work.id);
    if (s.military && work.id==='garrisonOffice') seedHouseholds(c);
    if (legacyCities) changePeace(d,buildingNumbers[work.id].peace ?? 0);
    news(s,c,'construction',c.n+'的'+buildings[work.id].name+'已完工。');
  } else {
    s.cityEconomy!.projects.push(work.id);
    for (const id of cityProjects[work.id].sites) {
      const site=cityById(s,id), rules=C.projects[work.id];
      if ('fort' in rules) site.fort+=rules.fort*C.fortPointFactor;
      if (legacyCities && 'peace' in rules) changePeace(site.development!,rules.peace);
    }
    news(s,c,'construction',cityProjects[work.id].name+'已完工。');
  }
  d.work=null;
  frontierFortified(s,c,work);
  earn(s,c,C.governor.experience.build);
}
export function advanceCityWeek(s:GameState,legacyCities=false) {
  if (!s.cityEconomy) return;
  const reserved=legacyCities?0:mingPayroll(s);
  for (const c of s.cities) {
    const d=c.development!;
    if (s.owner[c.h]!=='ming') continue;
    if (d.governor && !governorInfo(s,c)) { d.governor=null; d.priority=null; }
    if (!c.siege) {
      if (d.focusNext && d.focusNext.day<=s.day) {
        const {id}=d.focusNext;
        if (legacyCities && id==='military') changePeace(d,C.focus.military.peace);
        d.focus=id; d.focusNext=null;
        news(s,c,'construction',c.n+'已设为'+cityFocus[id].name+'。');
      }
      const work=d.work;
      if (work && (work.type==='building' || cityProjects[work.id].sites.every(id=>{
        const site=cityById(s,id); return site && s.owner[site.h]==='ming' && !site.siege;
      }))) {
        work.progress+=workRate(s,c);
        if (work.progress>=workDetails(work).weeks) completeWork(s,c,work,legacyCities);
      }
      if (!d.work && d.priority && d.governor) {
        const order=(priorities[d.priority].order as Building[]).map(building=>({type:'build',city:c.id,building} as const))
          .find(candidate=>{
            const required=buildingNumbers[candidate.building].silver+reserved;
            // 同周多笔扣款后的浮点误差不应让恰好存足饷银的城跳过工程。
            return s.taicang+required*Number.EPSILON>=required && !cityOrderBlock(s,candidate,legacyCities);
          });
        if (order) executeCityOrder(s,order,legacyCities);
      }
    }
    if (d.peace<C.peace.revolt && !s.armies.some(a=>a.own==='liu'&&a.hex===c.h) && random(s)<C.peace.revoltChance) {
      const fighters=Math.min(d.population,C.peace.revoltSoldiers);
      if (fighters>0) {
        spawn(s,{own:'liu',name:c.n+'民变军',lo:c.lo,la:c.la,sol:fighters,q:B.economy.revoltQuality}).hex=c.h;
        d.population=Math.max(0,d.population-C.peace.revoltPeopleLoss);
        recordUprising(s,c.h);
        news(s,c,'revolt',c.n+'发生民变，城内出现流寇。');
      }
    }
  }
}
export function populationCapacity(c:City) {
  const terrain=map.hexes[c.h].terrain;
  return Math.floor(C.ranks[cityRank(c)].people*C.population.terrain[terrain]*(1+buildingSum(c,'capacity')));
}

function settlePopulation(c:City,harvest:number,upkeep:number,legacyCities:boolean) {
  const d=c.development!;
  const fromFood=Math.max(0,harvest-upkeep)*C.grain.surplusToPeople;
  const fromWork=buildingSum(c,'people');
  if (legacyCities) {
    if (!c.siege) d.population+=Math.floor(fromFood)+fromWork;
    return;
  }
  const capacity=populationCapacity(c);
  if (d.population>capacity) d.population-=Math.ceil((d.population-capacity)*C.population.excessDecline);
  else if (!c.siege) d.population+=Math.floor((fromFood+fromWork)*(1-d.population/capacity));
}

export function cityPeaceTarget(s:GameState,c:City) {
  const governor=governorInfo(s,c);
  const governance=governor?(governor.politics*C.governor.peaceTargetPerPoint+
    (c.development?.governor?.military?C.governor.militaryPeace:0)):0;
  const focus=c.development?.focus==='military'?C.focus.military.peace:0;
  const project=c.id==='jingshi' && s.cityEconomy?.projects.includes('capital')?C.projects.capital.peace:0;
  const levy=s.owner[c.h]==='ming'?levyTargetLoss(s):0;
  return clamp(C.peace.initial+buildingSum(c,'peace')+governance+focus+project-levy,0,B.limits.statMax);
}

export function cityMonthlyHarvest(s:GameState,c:City,disaster=cityIsDisaster(s,c)) {
  const d=c.development!;
  return c.siege>0?0:Math.floor((d.population*C.grain.harvestPerPerson+buildingSum(c,'grain'))*output(s,c)*
    (d.focus==='granary'?1+C.focus.granary.grain:1)*(disaster?C.grain.disasterHarvest:1));
}

export function settleCityMonth(s:GameState,legacyCities=false,capitalRation?:CapitalRation) {
  const local=s.cityEconomy;
  if (!local) return;
  const items=local.news.filter(item=>item.id>=local.monthFrom);
  if (items.length) log(s,'【城务月报】'+items.map(item=>item.text).join(' '),'','monthly');
  local.monthFrom=local.nextNews;
  // 月初保留本周消息，供尚未出炉的周报查阅。
  local.news=local.news.filter(item=>item.day>=s.day-TURN_DAYS);
  const levy=s.politics?.review?0:levyPeace(s);
  for (const c of s.cities) {
    const d=c.development!;
    if (s.military && s.owner[c.h]==='ming' && d.buildings.includes('garrisonOffice') && !c.siege) {
      seedHouseholds(c);
      d.households=Math.min(B.military.households.maximum,d.households!+B.military.households.monthly);
    }
    const disaster=legacyCities?activeDisaster(s,c):cityIsDisaster(s,c);
    const sheltered=d.buildings.some(id=>buildings[id].famineShelter);
    const harvest=cityMonthlyHarvest(s,c,disaster);
    const upkeep=Math.ceil(d.population*C.grain.foodPerPerson);
    const ration=capitalRation?.city===c.id?capitalRation:undefined;
    // 双仓月账已经把京师当月收粮计入城粮。
    const storedHarvest=ration?.cityPaid===undefined?harvest:0;
    const localUpkeep=upkeep-(ration?.paid ?? 0);
    settlePopulation(c,harvest,upkeep,legacyCities);
    if (!legacyCities) changePeace(d,(cityPeaceTarget(s,c)-d.peace)*C.peace.adjustment);
    if (levy && s.owner[c.h]==='ming') changePeace(d,-levy);
    if (c.siege>0) {
      d.population=Math.floor(d.population*(1-C.grain.siegeLoss));
      changePeace(d,C.peace.siege);
    }
    if (disaster && !sheltered) {
      d.population=Math.floor(d.population*(1-C.grain.disasterLoss));
      changePeace(d,C.peace.disaster);
    }
    if (d.grain+storedHarvest<localUpkeep && (!disaster || !sheltered || c.siege>0)) {
      d.population=Math.floor(d.population*(1-C.grain.famineLoss));
      changePeace(d,C.peace.shortage);
    }
    if (ration) {
      const civilianShort=(ration.need-ration.paid)/Math.max(1,ration.need);
      const guardShort=ration.cityPaid===undefined || ration.guardReserved===0?
        (ration.guardNeed-ration.guardReserved)/Math.max(1,ration.guardNeed):0;
      changePeace(d,-B.supply.capitalShortagePeace*Math.max(civilianShort,guardShort));
    }
    d.grain=clamp(d.grain+storedHarvest-localUpkeep,0,grainCapacity(c));
    if (legacyCities) changePeace(d,politics(s,c)*C.governor.legacyPeacePerPoint);
    earn(s,c,C.governor.experience.month);
  }
}
export function cityCaptured(s:GameState,c:City,from:Owner,to:Side) {
  const d=c.development;
  if (!d) return;
  const sack=hostile(s,from,to) && to!=='ming' && cityIsUneasy(c);
  d.population=Math.floor(d.population*(1-(sack?C.grain.sackLoss:C.grain.captureLoss)));
  d.grain=Math.min(d.grain,grainCapacity(c));
  changePeace(d,C.peace.capture-(sack?C.grain.sackPeace:0));
  d.governor=null; d.priority=null;
  d.work=null; d.focusNext=null;
  if (sack) log(s,c.n+'失陷后遭到屠城，丁口大减。','w','warning');
}
