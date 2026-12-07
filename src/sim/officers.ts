import { hostile } from './relations.ts';
import metadata from '../data/officer-traits.json' with {type:'json'};
import { B, clamp, TURN_DAYS } from './balance.ts';
import { type Side } from './map.ts';
import { random } from './rng.ts';
import { add, armyOfGen, cityAt, log, SIDE, type Army, type GameState, type General } from './state.ts';
import { initializeFormation, soldierRank } from './troops.ts';

const M=B.military;
export interface OfficerService {
  loyalty:number; xp:number; promotions:number;
  woundedUntil?:number; captive?:{by:Side;day:number}; defected?:true; jailed?:true;
  sword?:true; monitored?:true; raised?:number; accused?:true; armsNotice?:true;
}
export interface OfficerNote {id:number;day:number;hex?:number;kind:'officer';title:string;detail:string}
export interface MilitaryState {rng:number; qingyi:number; serial:number; news:OfficerNote[]; rebalanced?:true}
export type OfficerAction='comfort'|'sword'|'monitor'|'jail'|'ransom'|'exchange';
export const officerActions:Record<OfficerAction,string>={comfort:'加官安抚',sword:'赐尚方宝剑',monitor:'派监军太监',jail:'下狱问罪',ransom:'赎回',exchange:'交换俘虏'};
export const officerLoyalty=(g:General)=>g.service?.loyalty ?? M.loyalty;
export const isLiaodongOfficer=(id:string|null)=>!!id && metadata.liaodongGenerals.includes(id);
export const isLiaodongPost=(id:string)=>metadata.liaodongPosts.includes(id);
export const whitePikePost=(id:string)=>metadata.whitePikeCities.includes(id);
export const retinueLimit=(id:string)=>M.retainerLimits[metadata.renownedRetinues.includes(id)?'renowned':'ordinary'];
export const initialOfficerService=():OfficerService=>({loyalty:M.loyalty,xp:0,promotions:0});
export const canCommand=(s:GameState,g:General|undefined)=>!!g && g.unlocked && !g.dead &&
  !g.service?.captive && !g.service?.jailed && (g.service?.woundedUntil ?? 0)<=s.day;
export const officerArmy=(s:GameState,id:string)=>armyOfGen(s,id) ?? s.armies.find(a=>a.deputy===id);

export function enableMilitary(s:GameState) {
  if (s.military) return;
  s.military={rng:(s.rng^M.seedSalt)>>>0,qingyi:M.qingyi,serial:0,news:[]};
  for (const g of Object.values(s.generals)) g.service??=initialOfficerService();
  for (const a of s.armies) if (!a.comp) initializeFormation(s,a,a.gen==='qinliangyu'?'pike':undefined);
}

function changeLoyalty(g:General,amount:number) {
  const service=g.service;
  if (service) service.loyalty=clamp(service.loyalty+amount,service.monitored?M.monitoredFloor:0,B.limits.statMax);
}
function note(s:GameState,title:string,detail:string,hex?:number) {
  const m=s.military!;
  m.news.push({id:m.serial++,day:s.day,title,detail,kind:'officer',...(hex===undefined?{}:{hex})});
  if (m.news.length>B.limits.logEntries) m.news.shift();
  log(s,`${title}，${detail}。`,'','officer');
}

function relieve(s:GameState,a:Army,id:string) {
  if (a.deputy===id) delete a.deputy;
  if (a.gen!==id) return;
  const deputy=a.deputy?s.generals[a.deputy]:undefined;
  a.gen=null;
  delete a.deputy;
  if (deputy && canCommand(s,deputy) && deputy.side===a.own) {
    a.gen=deputy.id; note(s,deputy.n+'接任',`副将接管${a.name}`,a.hex);
  }
}
export function loseOfficer(s:GameState,g:General) {
  if (!s.military) return;
  const post=officerArmy(s,g.id);
  if (post) relieve(s,post,g.id);
  removeGovernorship(s,g.id);
  for(const ally of Object.values(s.generals)) if (ally!==g && ally.side===g.side && canCommand(s,ally))
    changeLoyalty(ally,-M.colleagueLoss);
}
function removeGovernorship(s:GameState,id:string) {
  for (const c of s.cities) if (c.development?.governor?.id===id) c.development.governor=null;
}
export function changeCommander(s:GameState,a:Army,id:string|null) {
  if (!s.military) { a.gen=id; return; }
  if (id===null) { if(a.gen) relieve(s,a,a.gen); return; }
  const g=s.generals[id];
  if (!canCommand(s,g) || g.side!==a.own) return;
  const other=officerArmy(s,id);
  if (other && other!==a) relieve(s,other,id);
  if (a.deputy===id) delete a.deputy;
  a.gen=id;
}
function exchangeCandidate(s:GameState,g:General) {
  return Object.values(s.generals).find(enemy=>enemy.side===g.service?.captive?.by && enemy.service?.captive?.by==='ming');
}
export function officerBlock(s:GameState,id:string,action:OfficerAction):string|undefined {
  const g=s.generals[id], service=g?.service;
  if (!Object.hasOwn(officerActions,action) || !s.military || !service || !g || g.side!=='ming' || g.dead || !g.unlocked)
    return '此人当前无法处置';
  if (service.captive) {
    if (action==='ransom') return s.taicang<M.ransom?'太仓银不足':undefined;
    if (action==='exchange') return exchangeCandidate(s,g)?undefined:'没有对方可换的俘将';
    return '此人尚在敌营';
  }
  if (service.jailed || action==='ransom' || action==='exchange') return '此人当前无法处置';
  if (action==='comfort') return s.taicang<M.pardon.silver || s.weiwang<M.pardon.prestige?'银两或威望不足':undefined;
  if (action==='sword' && service.sword) return '已经受赐';
  if (action==='monitor' && (service.monitored || !armyOfGen(s,id))) return service.monitored?'已有监军':'须先领兵';
}
export function executeOfficer(s:GameState,id:string,action:OfficerAction):boolean {
  if (officerBlock(s,id,action)) return false;
  const g=s.generals[id], service=g.service!, a=officerArmy(s,id), hex=a?.hex;
  switch (action) {
    case 'comfort':
      add(s,'taicang',-M.pardon.silver);add(s,'weiwang',-M.pardon.prestige);changeLoyalty(g,M.pardon.loyalty);
      note(s,`加官安抚${g.n}`,`忠诚 +${M.pardon.loyalty}`,hex);
      break;
    case 'sword':
      service.sword=true;note(s,`赐${g.n}尚方宝剑`,'免受兵权廷议，统兵过多时忠诚扣减加倍',hex);
      break;
    case 'monitor':
      service.monitored=true;changeLoyalty(g,0);
      if(s.flags.donglin)s.military!.qingyi=clamp(s.military!.qingyi-M.donglinDiscontent,0,B.limits.statMax);
      note(s,`监军赴${g.n}部`,`忠诚至少 ${M.monitoredFloor}，所部战力下降`,hex);
      break;
    case 'jail':
      service.jailed=true; changeLoyalty(g,-M.jail.loyalty);
      if (a) relieve(s,a,id);
      removeGovernorship(s,id);
      if (!service.accused) {
        if (a) a.mor=clamp(a.mor-M.jail.morale);
        s.military!.qingyi=clamp(s.military!.qingyi-M.jail.qingyi,0,B.limits.statMax);
      }
      note(s,`${g.n}下狱`,service.accused?'已有军报为据，奉旨解职':`罪名无实据，旧部士气 −${M.jail.morale*100}，清议 −${M.jail.qingyi}`,hex);
      break;
    case 'ransom':
      add(s,'taicang',-M.ransom);delete service.captive;
      note(s,`赎回${g.n}`,`用银 ${M.ransom} 万两，回京候用`);
      break;
    case 'exchange': {
      const enemy=exchangeCandidate(s,g)!;
      delete enemy.service!.captive; delete service.captive;
      note(s,`换回${g.n}`,`以${enemy.n}交换`);
      break;
    }
  }
  return true;
}

export function refuseMarch(s:GameState,a:Army) {
  const g=a.gen?s.generals[a.gen]:undefined, f=g?.service;
  if (!s.military || !g || !canCommand(s,g) || a.own!=='ming' || !f || f.monitored || f.loyalty>=M.refuseBelow ||
      random(s.military)>=M.refuseChance) return false;
  f.accused=true;
  note(s,`${g.n}托故不进`,`忠诚 ${f.loyalty}，${a.name}未执行行军令`,a.hex);
  return true;
}

function defect(s:GameState,g:General,to:Side,a?:Army,reason='受后金劝降') {
  if (a) relieve(s,a,g.id);
  removeGovernorship(s,g.id);
  const f=g.service!;
  g.side=to; f.defected=true; delete f.captive; delete f.monitored;
  const post=s.armies.find(b=>b.own===to && (a?b.hex===a.hex:b.home===b.hex) && b.sol>=B.combat.disbandBelow && !b.deputy);
  if (post) {
    if (post.gen) post.deputy=g.id;
    else post.gen=g.id;
  }
  note(s,`${g.n}降敌`,`${reason}，忠诚 ${f.loyalty}，现属${SIDE[to].n}`,a?.hex);
}

export function combatOfficer(s:GameState,a:Army,enemy:Side,defeated:boolean,destroyed:boolean,winner=false,hex=a.hex) {
  if (!s.military) return;
  const g=a.gen?s.generals[a.gen]:undefined;
  if (!g?.service || !canCommand(s,g)) return;
  const f=g.service;
  if (winner) changeLoyalty(g,M.victoryLoyalty);
  if (!defeated) return;
  if (g.side==='ming' && f.loyalty<M.defectBelow && random(s.military)<M.defectChance) {
    defect(s,g,enemy,a,'兵败后投降'); return;
  }
  if (destroyed) {
    if (random(s.military)<M.captureChance) {
      f.captive={by:enemy,day:s.day};
      relieve(s,a,g.id);
      removeGovernorship(s,g.id);
      note(s,`${g.n}被俘`,`所部覆没，被${SIDE[enemy].n}俘获`,hex);
    } else {
      g.dead=true;loseOfficer(s,g);
      note(s,`${g.n}阵亡`,'部队覆没时身死',hex);
    }
  } else if (random(s.military)<M.woundChance) {
    f.woundedUntil=s.day+M.woundWeeks*TURN_DAYS;
    if (a.deputy) relieve(s,a,g.id);
    note(s,`${g.n}负伤`,`兵败受伤，停职 ${M.woundWeeks} 周`,hex);
  }
}

export function battleExperience(s:GameState,a:Army,first:boolean,winner:boolean,loser:boolean) {
  if (!s.military) return;
  const prev=soldierRank(a);
  const gain=(first?M.ranks.contact:0)+(winner?M.ranks.victory:0);
  a.experience=Math.min(M.ranks.maxExperience,(a.experience ?? 0)+gain);
  const rank=soldierRank(a);
  if (rank!==prev) note(s,`${a.name}升为${rank}`,'交战经验增长',a.hex);
  for (const id of [a.gen,a.deputy]) {
    const g=id?s.generals[id]:undefined;
    if (!g?.service || !canCommand(s,g)) continue;
    g.service.xp+=(first?M.officerXp.contact:0)+(winner?M.officerXp.victory:loser?M.officerXp.loss:0);
    if (g.service.xp<M.officerXp.level) continue;
    g.service.xp-=M.officerXp.level;
    const stat=g.service.promotions++%2?'d':'a';
    g[stat]+=M.officerXp.statGain;
    note(s,`${g.n}升迁`,`战功积累，${stat==='a'?'攻':'守'} +${M.officerXp.statGain}`,a.hex);
  }
}

export function weeklyOfficers(s:GameState) {
  if (!s.military) return;
  for (const a of s.armies) {
    const g=a.gen?s.generals[a.gen]:undefined, c=cityAt(s,a.hex);
    if (a.own!=='ming' || !g?.service || g.service.loyalty>=M.defectBelow || !c?.siege) continue;
    const enemy=s.armies.find(b=>b.hex===a.hex && hostile(s,a.own,b.own));
    if (enemy && random(s.military)<M.defectChance) defect(s,g,enemy.own,a,'被围后投降');
  }
}
export function monthlyOfficers(s:GameState,openArmsHearing:(general:string)=>void,isUnpaid:(a:Army)=>boolean) {
  if (!s.military) return;
  for (const g of Object.values(s.generals)) {
    const f=g.service;
    if (!f || g.dead || g.side!=='ming') continue;
    if (f.captive?.by==='jin' && f.loyalty<M.defectBelow && random(s.military)<M.persuasionChance) {
      defect(s,g,'jin');continue;
    }
    const a=officerArmy(s,g.id);
    if (!a) continue;
    if (isUnpaid(a)) changeLoyalty(g,-M.arrearsLoyalty);
    if (a.gen!==g.id || a.sol<=M.largeArmy) continue;
    changeLoyalty(g,-M.powerLoyalty*(f.sword?M.swordPowerPenalty:1));
    if (!f.sword && !f.armsNotice) {
      f.armsNotice=true;
      note(s,`${g.n}兵权过重`,`统兵 ${Math.round(a.sol)} 人，廷议留意边将兵权`,a.hex);
      openArmsHearing(g.id);
    }
  }
}
