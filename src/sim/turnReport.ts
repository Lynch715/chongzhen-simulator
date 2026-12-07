import { hostile } from './relations.ts';
import { B } from './balance.ts';
import { map, provinceOf, type Owner, type Side } from './map.ts';
import { cityAt, SIDE, type GameState, type Resource } from './state.ts';
import type { SupplyNote } from './supply.ts';

export interface BattleDay {
  hex: number;
  sides: [Side, Side];
  losses: [number, number];
  winner: Side | null;
}
interface ReportBattle extends BattleDay { first: number; last: number; place: string }
interface CityChange { day: number; cityId?: string; name: string; from: Owner; to: Owner }
interface NewEnemy { day: number; id: number; name: string; side: Side; soldiers: number }
type Resources = Record<Resource | 'arrears',number>;

export type TurnFrame = Pick<GameState,'day'|'armies'|'owner'|'ownerRevision'|'bat'|'cities'|'cityEconomy'|'supply'> &
  Partial<Pick<GameState,'generals'|'lastInc'|'politics'>>;
export interface Chronicle {
  frames: TurnFrame[];
  battles: ReportBattle[];
  changes: CityChange[];
  enemies: NewEnemy[];
  initialEnemies: number[];
  startResources: Resources;
  enemyEntered: boolean;
  arrears: boolean;
  localNewsFrom?: number;
  officerNewsFrom?: number;
  politicalNewsFrom?:number;
  supply?: SupplyNote[];
}

export const dayLabel = (day: number) => new Date(Date.parse(B.calendar.start)+day*B.calendar.dayMs).toISOString().slice(0,10);
const resources = (s: GameState): Resources =>
  ({taicang:s.taicang,neitang:s.neitang,minxin:s.minxin,wending:s.wending,weiwang:s.weiwang,arrears:s.arrears});

const frame = (s: GameState): TurnFrame => ({
  day:s.day,armies:structuredClone(s.armies),owner:s.owner.slice(),ownerRevision:s.ownerRevision,
  bat:s.bat.slice(),cities:structuredClone(s.cities),
  ...(s.cityEconomy?{cityEconomy:structuredClone(s.cityEconomy)}:{}),
  // 周查结果在下次周结整体替换，可以由这几日的回放帧共享。
  ...(s.supply?{supply:{...s.supply}}:{}),
  ...(s.military?{generals:structuredClone(s.generals)}:{}),
  ...(s.military?.rebalanced && s.lastInc?{lastInc:{...s.lastInc}}:{}),
  ...(s.politics?{politics:structuredClone(s.politics)}:{}),
});

export function openChronicle(s: GameState): Chronicle {
  return {frames:[],battles:[],changes:[],enemies:[],
    initialEnemies:s.armies.filter(a=>hostile(s,'ming',a.own)).map(a=>a.id),
    startResources:resources(s),enemyEntered:false,arrears:s.arrears>0,
    ...(s.cityEconomy?{localNewsFrom:s.cityEconomy.nextNews}:{}),...(s.supply?{supply:[]}:{}),
    ...(s.military?{officerNewsFrom:s.military.serial}:{}),...(s.politics?{politicalNewsFrom:s.politics.serial}:{})};
}
export function recordOpening(c: Chronicle,s: GameState): void {
  c.frames.push(frame(s));
}
export function recordBattle(c: Chronicle,s: GameState,b: BattleDay): void {
  const old=[...c.battles].reverse().find(x=>x.hex===b.hex && x.last===s.day-1 && !x.winner &&
    x.sides[0]===b.sides[0] && x.sides[1]===b.sides[1]);
  if (old) {
    old.losses[0]+=b.losses[0]; old.losses[1]+=b.losses[1];
    old.last=s.day; old.winner=b.winner;
  } else {
    const place=cityAt(s,b.hex)?.n ?? `${provinceOf(map.hexes[b.hex],s.owner[b.hex])}（${map.hexes[b.hex].lon.toFixed(2)}°E，${map.hexes[b.hex].lat.toFixed(2)}°N）`;
    c.battles.push({...b,first:s.day,last:s.day,place});
  }
}
export function recordDay(c: Chronicle,s: GameState): void {
  const previous=c.frames.at(-1)!;
  for (const city of s.cities) {
    const from=previous.owner[city.h],to=s.owner[city.h];
    if (from!==to) c.changes.push({day:s.day,cityId:city.id,name:city.n,from,to});
  }
  for (const a of s.armies) {
    if (!hostile(s,'ming',a.own) || c.initialEnemies.includes(a.id) || c.enemies.some(e=>e.id===a.id)) continue;
    c.enemies.push({day:s.day,id:a.id,name:a.name,side:a.own,soldiers:Math.round(a.sol)});
  }
  c.arrears ||= s.arrears>0;
  c.frames.push(frame(s));
}

const resourceNames: Record<keyof Resources,string> = {
  taicang:'太仓',neitang:'内帑',minxin:'民心',wending:'稳定',weiwang:'威望',arrears:'欠饷',
};
function timeSpan(start: number,end: number) {
  return start===end?dayLabel(start):`${dayLabel(start)} 至 ${dayLabel(end)}`;
}
export function reportLines(c: Chronicle,s: GameState) {
  const balances=resources(s);
  return {
    battles:c.battles.map(b=>`${timeSpan(b.first,b.last)} ${b.place} · ${b.winner?SIDE[b.winner].n+'胜':'胜负未定'} · ${SIDE[b.sides[0]].n}折损 ${Math.round(b.losses[0])} 人、${SIDE[b.sides[1]].n}折损 ${Math.round(b.losses[1])} 人`),
    cities:c.changes.map(x=>`${dayLabel(x.day)} ${x.name}${x.to==='ming'?'光复':x.from==='ming'?'失陷':'易手'} · ${x.to==='sea'?'—':SIDE[x.to].n}`),
    enemies:c.enemies.map(x=>`${dayLabel(x.day)} ${SIDE[x.side].n}「${x.name}」${x.soldiers} 人`),
    local:cityNewsForReport(c,s).map(item=>item.text),
    supply:c.supply?.map(item=>`${item.title} · ${item.detail}`) ?? [],
    officers:officerNewsForReport(c,s).map(item=>`${dayLabel(item.day)} ${item.title} · ${item.detail}`),
    politics:politicalNewsForReport(c,s).map(item=>`${dayLabel(item.day)} ${item.title} · ${item.detail}`),
    resources:Object.entries(c.startResources).map(([key,start])=>{
      const resource=key as keyof Resources, value=balances[resource], delta=Math.round((value-start)*100)/100;
      const unit=resource==='taicang'||resource==='neitang'?'万两':resource==='arrears'?'月':'';
      const shown=Math.round(value*100)/100;
      return `${resourceNames[resource]} ${shown}${unit}（${delta>0?'+':''}${delta}${unit}）`;
    }),
  };
}
export const cityNewsForReport=(c: Chronicle,s: GameState)=>
  c.localNewsFrom===undefined?[]:s.cityEconomy?.news.filter(item=>item.id>=c.localNewsFrom!) ?? [];
export const officerNewsForReport=(c: Chronicle,s: GameState)=>
  c.officerNewsFrom===undefined?[]:s.military?.news.filter(item=>item.id>=c.officerNewsFrom!) ?? [];
export const politicalNewsForReport=(c:Chronicle,s:GameState)=>
  c.politicalNewsFrom===undefined?[]:s.politics?.news.filter(item=>item.id>=c.politicalNewsFrom!) ?? [];
