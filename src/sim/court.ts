import agenda from '../data/court-motions.json' with {type:'json'};
import members from '../data/court-voters.json' with {type:'json'};
import { B } from './balance.ts';
import { removeCityBuilding } from './cityEconomy.ts';
import { koreaReliefBlock, makePeace, peaceBlock, peaceTerms, relieveKorea, resumeWar } from './diplomacy.ts';
import { executeOfficer, officerBlock } from './officers.ts';
import { activeLevies, levyTargetLoss, politicalNote, type Decision, type Motion, type MotionId, type Vote } from './politics.ts';
import { jinTruce } from './relations.ts';
import { add, iso, type GameState } from './state.ts';

const C=B.court;
export const factions={donglin:'东林',oldParty:'阉党余部',zhejiang:'浙党',neutral:'中立'};
type Faction=keyof typeof factions;
type Voter={id:string;name:string;available?:string;faction:Faction};
const voters:Voter[]=members as Voter[];
const knownVoters=new Set(voters.map(v=>v.id));
export const motions=agenda as Record<MotionId,{name:string;votes:Record<Faction,Vote>}>;
export const sameMotion=(a:Motion,b:Motion)=>a.issue===b.issue && a.subject===b.subject && a.terms===b.terms;
export const motionName=(s:GameState,m:Motion)=>motions[m.issue].name+(m.terms?' · '+peaceTerms[m.terms]:'')+
  (m.subject?' · '+(s.generals[m.subject]?.n ?? m.subject):'');
export const lastDecision=(s:GameState,m:Motion)=>s.politics?.decisions.slice().reverse().find(d=>sameMotion(d.motion,m));

export function fileMotion(s:GameState,m:Motion) {
  const p=s.politics;
  if(p && !p.agendas.some(item=>sameMotion(item,m))) p.agendas.push(m);
}
export function dismissMotion(s:GameState,m:Motion) {
  if(s.politics) s.politics.agendas=s.politics.agendas.filter(item=>!sameMotion(item,m));
}
export function tallyVotes(s:GameState,m:Motion) {
  const out={yes:0,no:0,abstain:0};
  const opinions=motions[m.issue].votes;
  const away=new Set(s.cities.filter(c=>c.id!=='jingshi'&&s.owner[c.h]==='ming').map(c=>c.development?.governor?.id));
  const examined=Object.entries(s.cityEconomy?.officials ?? {}).filter(([id])=>!knownVoters.has(id))
    .map(([id,o]):Voter=>({id,name:o.name,available:o.available,faction:'neutral'}));
  const votes=[...voters,...examined].filter(v=>!away.has(v.id) && (!v.available || iso(s)>=v.available)).map(v=>{
    const weight=s.cab===v.id?C.cabinetWeight:C.voteWeight;
    const vote=opinions[v.faction];
    out[vote===1?'yes':vote===-1?'no':'abstain']+=weight;
    return {name:v.name,faction:factions[v.faction],weight,vote};
  });
  return {...out,votes,passed:out.yes>out.no};
}
export function motionBlock(s:GameState,m:Motion,force=false):string|undefined {
  if(!s.politics || !Object.hasOwn(motions,m.issue)) return '廷议暂不可用';
  if(force && lastDecision(s,m)?.result!=='rejected') return '须先由廷议表决否决';
  if(force && (s.weiwang<C.edictPrestige || s.wending<C.edictStability)) return '威望或稳定不足';
  switch(m.issue){
    case 'war': return jinTruce(s)?undefined:'目前没有停战约定';
    case 'peace': return peaceBlock(s,m.terms);
    case 'relay': return s.politics.relayClosed?'驿站已经裁撤':undefined;
    case 'relief': return koreaReliefBlock(s);
    case 'discipline': return m.subject?officerBlock(s,m.subject,'jail'):'需要指定将领';
    case 'arms':
      return s.politics.agendas.some(item=>sameMotion(item,m)) && m.subject && !s.generals[m.subject]?.dead &&
        !s.generals[m.subject]?.service?.sword?undefined:'这份兵权奏折已无须处理';
    default: return undefined;
  }
}
function applyMotion(s:GameState,m:Motion) {
  const p=s.politics!;
  switch(m.issue){
    case 'peace': makePeace(s,m.terms);break;
    case 'war': resumeWar(s);break;
    case 'relay': p.relayClosed=true;removeCityBuilding(s,'relay');break;
    case 'relief': relieveKorea(s);break;
    case 'discipline': executeOfficer(s,m.subject!,'jail');break;
    case 'arms': politicalNote(s,'court',`议${s.generals[m.subject!].n}兵权`,'朝廷已记下兵员与忠诚，另有实据时可再议问罪');break;
    case 'liaoxiang':
      s.dec.liaoxiang=!s.dec.liaoxiang;
      if(s.dec.liaoxiang)s.dec.juanmian=false;
      break;
    case 'jiaoxiang':
    case 'lianxiang':
      if(p.levies[m.issue])delete p.levies[m.issue];
      else p.levies[m.issue]=true;
      break;
  }
}
export function submitMotion(s:GameState,m:Motion,force=false):boolean {
  if(motionBlock(s,m,force))return false;
  const p=s.politics!, ballot=tallyVotes(s,m);
  const result:Decision['result']=force?'forced':ballot.passed?'passed':'rejected';
  if(force){add(s,'weiwang',-C.edictPrestige);add(s,'wending',-C.edictStability);}
  const {yes,no,abstain,votes}=ballot;
  p.decisions.push({motion:{...m},day:s.day,votes,yes,no,abstain,result});
  if(p.decisions.length>B.limits.logEntries) p.decisions.shift();
  politicalNote(s,'court',motionName(s,m),force?`乾纲独断，威望 −${C.edictPrestige}、稳定 −${C.edictStability}`:
    `${result==='passed'?'表决通过':'表决否决'}，赞成 ${yes} 票、反对 ${no} 票、弃权 ${abstain} 票`);
  if(result!=='rejected'){
    applyMotion(s,m);dismissMotion(s,m);
  }
  return true;
}
export function courtMonthly(s:GameState) {
  if(!s.politics) return;
  for(const id of activeLevies(s)){
    const {silver,peace}=C.levies[id];
    politicalNote(s,'court',motions[id].name+`月账`,s.politics.review?
      `太仓入银 ${silver} 万两，三饷当前合计压低各城安定目标 ${levyTargetLoss(s)} 点`:
      `太仓入银 ${silver} 万两，明朝各城安定 −${peace}`);
  }
  if(s.politics.relayClosed) politicalNote(s,'court','裁驿月报','驿站停办，停止提供驿递加速');
}
