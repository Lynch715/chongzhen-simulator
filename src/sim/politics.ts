import motions from '../data/court-motions.json' with {type:'json'};
import diplomacy from '../data/diplomacy.json' with {type:'json'};
import { B, TURN_DAYS } from './balance.ts';
import { map, provinceOf } from './map.ts';
import { log, type GameState } from './state.ts';

export type MotionId=keyof typeof motions;
export type Levy='liaoxiang'|'jiaoxiang'|'lianxiang';
export type PeaceTerms=keyof typeof diplomacy.peaceTerms;
export interface Motion {issue:MotionId; subject?:string; terms?:PeaceTerms}
export type Vote=-1|0|1;
export interface Ballot {name:string;faction:string;weight:number;vote:Vote}
export interface Decision {
  motion:Motion;day:number;votes:Ballot[];yes:number;no:number;abstain:number;result:'passed'|'rejected'|'forced';
}
export interface PoliticalNote {id:number;day:number;hex?:number;kind:'court'|'diplomacy';title:string;detail:string}
export interface PacificTerms {since:number;formerGeneral?:string}
export interface JinResult {day:number;hex:number;winner:'ming'|'jin';kind:'city'|'battle'}
export interface ProvincialUnrest {refugees:number;available:number;uprisings:number;levyUprisings:number}
export interface PoliticalReview {
  rng:number; peaceCount:number; cooldownUntil:number; jinResults:JinResult[];
  tribute?:{terms:PeaceTerms;annual:number;nextMonth:string;remaining:number};
  tributePaid:number; levyRevenue:number; provinces:Record<string,ProvincialUnrest>;
}
export interface Foreign {
  border:number; jinSilver:number; chahar:number; jinMongol:number;
  truceUntil:number; marketUntil:number; allianceUntil:number; koreanAidUntil:number; nextEnvoy:number;
  envoyUntil?:number; latestRaid?:number; expeditionSeason?:number; chaharArmies:number[]; koreanAidArmy?:number;
  koreaWar?:{name:string;until:number;attackers:number;goal:number;relief:'waiting'|'sent'|'ignored';reliefArmy?:number};
}
export interface Politics {
  rng:number; foreign:Foreign;
  levies:Partial<Record<Exclude<Levy,'liaoxiang'>,true>>; relayClosed?:true;
  agendas:Motion[]; decisions:Decision[]; news:PoliticalNote[]; serial:number; review?:PoliticalReview;
}
export function enablePoliticalReview(s:GameState) {
  const p=s.politics;
  if(!p || p.review) return;
  const peaceCount=p.decisions.filter(d=>d.motion.issue==='peace' && d.result!=='rejected').length;
  p.review={rng:(p.rng^B.court.levyUnrest.seedSalt)>>>0,peaceCount,
    cooldownUntil:p.foreign.truceUntil?p.foreign.truceUntil+B.diplomacy.peaceCooldownWeeks*TURN_DAYS:0,
    jinResults:[],tributePaid:0,levyRevenue:0,provinces:{}};
}
export function enablePolitics(s:GameState) {
  if (s.politics) return;
  const D=B.diplomacy;
  s.politics={rng:(s.rng^D.seedSalt)>>>0,levies:{},agendas:[],decisions:[],news:[],serial:0,
    foreign:{border:D.borderInitial,jinSilver:0,chahar:D.chaharInitial,jinMongol:D.jinMongolInitial,
      truceUntil:0,marketUntil:0,allianceUntil:0,koreanAidUntil:0,nextEnvoy:0,chaharArmies:[],
      ...(s.jin.end>0?{expeditionSeason:s.jin.last}:{})}};
}

export function politicalNote(s:GameState,kind:PoliticalNote['kind'],title:string,detail:string,hex?:number) {
  const p=s.politics!;
  p.news.push({id:p.serial++,day:s.day,title,detail,kind,...(hex===undefined?{}:{hex})});
  if(p.news.length>B.limits.logEntries) p.news.shift();
  log(s,`${title}，${detail}。`,'',kind);
}

export function activeLevies(s:GameState):Levy[] {
  if(!s.politics) return [];
  return [...(s.dec.liaoxiang?['liaoxiang' as const]:[]),...Object.keys(s.politics.levies) as Exclude<Levy,'liaoxiang'>[]];
}
export const levyPeace=(s:GameState)=>activeLevies(s).reduce((sum,id)=>sum+B.court.levies[id].peace,0);
export const levyTargetLoss=(s:GameState)=>s.politics?.review?
  activeLevies(s).reduce((sum,id)=>sum+B.court.levies[id].targetLoss,0):0;
export const levyRevenue=(s:GameState)=>activeLevies(s).reduce((sum,id)=>sum+B.court.levies[id].silver,0);
export const otherLevySilver=(s:GameState)=>activeLevies(s).reduce((sum,id)=>sum+(id==='liaoxiang'?0:B.court.levies[id].silver),0);

export const unrestProvince=(hex:number)=>provinceOf(map.hexes[hex],map.hexes[hex].owner1627);
export function provinceUnrest(review:PoliticalReview,province:string) {
  return review.provinces[province]??={refugees:0,available:0,uprisings:0,levyUprisings:0};
}
export function recordUprising(s:GameState,hex:number,fromLevy=false) {
  const review=s.politics?.review;
  if(!review) return;
  const impact=provinceUnrest(review,unrestProvince(hex));
  impact.uprisings++;
  if(fromLevy)impact.levyUprisings++;
}
