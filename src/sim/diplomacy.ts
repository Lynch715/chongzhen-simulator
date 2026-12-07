import config from '../data/diplomacy.json' with {type:'json'};
import { B, clamp, TURN_DAYS } from './balance.ts';
import type { Building, Project } from './cityEconomy.ts';
import type { EventSink } from './events.ts';
import { map, type Side } from './map.ts';
import { executeOfficer, officerBlock, officerLoyalty } from './officers.ts';
import { order } from './pathfind.ts';
import { politicalNote, unrestProvince, type Foreign, type JinResult, type PeaceTerms } from './politics.ts';
import { random } from './rng.ts';
import { chaharAllied, jinTruce, koreaAllied, koreaUnderAttack } from './relations.ts';
import { add, armyById, cityAt, cityById, date, iso, setOwner, spawn, type Army, type City, type GameState } from './state.ts';
import { dayLabel } from './turnReport.ts';
import { initializeFormation, transferFormation } from './troops.ts';

const D=B.diplomacy;
export const foreignActions=config.actions;
export const foreignParties=config.parties;
export const peaceTerms=config.peaceTerms;
export type ForeignAction=keyof typeof foreignActions;
const weeks=(s:GameState,n:number)=>s.day+n*TURN_DAYS;
const note=(s:GameState,title:string,detail:string,hex?:number)=>politicalNote(s,'diplomacy',title,detail,hex);
const canSpend=(s:GameState,silver:number)=>s.taicang>=silver;
const friendlyKoreanCity=(s:GameState)=>config.koreanLanding.map(id=>cityById(s,id)).find(c=>c && s.owner[c.h]==='korea');
const prisonExchange=(s:GameState)=>Object.values(s.generals).find(g=>g.service?.captive?.by==='jin' && !officerBlock(s,g.id,'exchange'));
export const pacificationCost=(a:Army)=>D.pacifyBase+a.sol/B.economy.payrollUnit*D.pacifyPerWan;
const sponsored=(s:GameState,cost:number)=>canSpend(s,cost)?undefined:'太仓银不足';
const ceasefire=(s:GameState)=>s.politics?.foreign.envoyUntil!==undefined && s.day<s.politics.foreign.envoyUntil;
const patrol=(s:GameState,a:Army,home:number)=>{a.path=[];a.prog=0;if(a.hex!==home) order(s,a,home);};

export function shiftBorder(s:GameState,change:number) {
  const f=s.politics?.foreign;
  if(f) f.border=clamp(f.border+change,0,D.borderMax);
}
export function frontierFortified(s:GameState,c:City,work:{type:'building';id:Building}|{type:'project';id:Project}) {
  if(!s.politics || !(work.id==='frontier' || config.beyondWall.includes(c.id) && (work.id==='walls' || work.id==='towers'))) return;
  shiftBorder(s,D.borderFortify);
  note(s,c.n+'关外筑防',`边衅升至 ${s.politics.foreign.border}`,c.h);
}
export function consumeBorderRaid(s:GameState,alreadyMarching:boolean) {
  const f=s.politics!.foreign;
  f.border=D.borderAfterRaid;
  f.latestRaid=s.day;
  note(s,alreadyMarching?'边衅升至上限':'后金大举入寇',alreadyMarching?'并入已出动的后金兵马':`后金调兵入关，边衅回落至 ${f.border}`);
}

const insideWall=(hex:number)=>map.hexes[hex].owner1627==='ming' && !['辽东','辽西'].includes(unrestProvince(hex));
const peaceWindow=D.peaceLookbackWeeks*TURN_DAYS;
export function recordJinResult(s:GameState,hex:number,winner:JinResult['winner'],kind:JinResult['kind']) {
  const review=s.politics?.review;
  if (!review) return;
  review.jinResults=review.jinResults.filter(item=>item.day>=s.day-peaceWindow);
  review.jinResults.push({day:s.day,hex,winner,kind});
}
export function peaceQuote(s:GameState,terms:PeaceTerms) {
  const p=s.politics!, review=p.review!, f=p.foreign;
  const battles=review.jinResults.filter(item=>s.day-item.day<=peaceWindow);
  const momentum=(inside:boolean)=>battles.reduce((score,item)=>score+
    (!inside || insideWall(item.hex)?(item.kind==='city'?D.cityVictoryWeight:D.battleVictoryWeight)*(item.winner==='jin'?1:-1):0),0);
  const invaders=s.jin.armies.map(id=>armyById(s,id)).filter(a=>a?.own==='jin' && a.routed<=0);
  const capital=cityById(s,config.capital);
  const pressingCapital=capital.siege>=D.capitalSiegeAdvantage && invaders.some(a=>a?.hex===capital.h);
  const inside=s.jin.mode!=='home' && invaders.some(a=>a && insideWall(a.hex));
  const higher=f.border>=D.borderDemandAt;
  const surcharge=higher?(1+Math.floor((f.border-D.borderDemandAt)/D.borderPriceStep))*D.borderSurcharge:0;
  let rejection:string|undefined;
  if (inside && (pressingCapital || momentum(true)>0)) {
    const wins=battles.filter(item=>item.winner==='jin' && insideWall(item.hex));
    rejection=pressingCapital?'入寇军仍在关内，围攻京师占优':wins.some(item=>item.kind==='city')?
      '入寇军仍在关内，近期夺城占优':'入寇军仍在关内，近期野战占优';
  } else if(terms==='silver' && (higher || momentum(false)>0)) {
    rejection=higher?'边衅过高，后金要求开互市并付更高岁币':'后金近期战果占优，要求互市加岁币';
  }
  return {annual:D.peaceTerms[terms]+surcharge,qingyi:D.peaceQingyi+review.peaceCount*D.renewalQingyi,
    prestige:D.peacePrestige+review.peaceCount*D.renewalPrestige,rejection};
}
export function peaceBlock(s:GameState,terms?:PeaceTerms):string|undefined {
  if(jinTruce(s)) return '已经停战';
  const review=s.politics?.review;
  if(!review) return undefined;
  if(s.day<review.cooldownUntil) return '停战冷却至 '+dayLabel(review.cooldownUntil);
  if(!terms || !Object.hasOwn(peaceTerms,terms)) return '请选议和条件';
  if(review.tribute?.remaining && iso(s).slice(0,7)>=review.tribute.nextMonth) return '须先补交已到期的岁币';
  if(!canSpend(s,peaceQuote(s,terms).annual)) return '太仓不足支付首年岁币';
}
function nextTributeMonth(s:GameState) {
  const t=date(s);
  return new Date(Date.UTC(t.getUTCFullYear()+1,t.getUTCMonth(),1)).toISOString().slice(0,7);
}
export function settlePeaceTribute(s:GameState):number {
  const review=s.politics?.review, obligation=review?.tribute;
  if(!review || !obligation || !obligation.remaining || iso(s).slice(0,7)<obligation.nextMonth) return 0;
  if(!canSpend(s,obligation.annual)) {
    note(s,'岁币未能交付',`太仓不足，欠后金岁币 ${obligation.annual} 万两`);
    return 0;
  }
  add(s,'taicang',-obligation.annual);
  review.tributePaid+=obligation.annual;
  obligation.remaining--;
  obligation.nextMonth=nextTributeMonth(s);
  note(s,'交付后金岁币',`太仓支出 ${obligation.annual} 万两`);
  return obligation.annual;
}
export function makePeace(s:GameState,terms?:PeaceTerms) {
  const f=s.politics!.foreign;
  const review=s.politics!.review;
  if(review) {
    const blocked=peaceBlock(s,terms);
    if(blocked) return;
    const quote=peaceQuote(s,terms!);
    if(quote.rejection) {
      note(s,'后金拒绝议和',quote.rejection);
      return;
    }
    add(s,'taicang',-quote.annual);
    add(s,'weiwang',-quote.prestige);
    review.peaceCount++;
    review.tributePaid+=quote.annual;
    review.tribute={terms:terms!,annual:quote.annual,nextMonth:nextTributeMonth(s),remaining:D.tributeInstallments-1};
    review.cooldownUntil=weeks(s,D.peaceWeeks+D.peaceCooldownWeeks);
    if(terms==='market') f.marketUntil=Math.max(f.marketUntil,weeks(s,D.marketWeeks));
    if(s.military) s.military.qingyi=clamp(s.military.qingyi-quote.qingyi,0,B.limits.statMax);
    note(s,'后金接受议和',`${peaceTerms[terms!]}，太仓首付 ${quote.annual} 万两，清议 −${quote.qingyi}、威望 −${quote.prestige}`);
  }
  f.truceUntil=weeks(s,D.peaceWeeks);
  delete f.envoyUntil;
  if(!review && s.military) s.military.qingyi=clamp(s.military.qingyi-D.peaceQingyi,0,B.limits.statMax);
  shiftBorder(s,-D.peaceBorder);
  s.jin.mode='home';s.jin.end=s.day;s.jin.armies=[];
  for(const a of s.armies) if(a.own==='jin' && a.id!==f.koreaWar?.attackers) {
    a.ai={ph:'home'}; patrol(s,a,a.home);
  }
  note(s,'后金与大明停战',review?`为期 ${D.peaceWeeks} 周，冷却至 ${dayLabel(review.cooldownUntil)}`:
    `为期 ${D.peaceWeeks} 周，清议 −${D.peaceQingyi}`);
}
export function resumeWar(s:GameState) {
  s.politics!.foreign.truceUntil=s.day;
  shiftBorder(s,D.borderWar);
  note(s,'朝廷决定主战',`停战结束，边衅升至 ${s.politics!.foreign.border}`);
}

function placeArmy(s:GameState,c:City,side:Side,name:string,soldiers:number,q:number) {
  const a=spawn(s,{own:side,name,sol:soldiers,q,lo:c.lo,la:c.la,city:c.id});
  a.hex=a.home=c.h;
  return a;
}
function switchSide(s:GameState,a:Army,side:Side) {
  a.own=side;
  a.home=a.hex;
  a.arr=s.day;
  a.path=[];a.prog=0;a.routed=0;a.ai=null;
  delete a.deputy;
  delete a.forages;
  delete a.formationBase;
  initializeFormation(s,a);
}

export function foreignBlock(s:GameState,action:ForeignAction,armyId?:number):string|undefined {
  const f=s.politics?.foreign;
  if(!f || !Object.hasOwn(foreignActions,action)) return '该项事务当前不可用';
  const a=armyId===undefined?undefined:armyById(s,armyId);
  switch(action){
    case 'market':
      return s.day<f.marketUntil?'互市已经开通':f.border>=D.envoyAt && !jinTruce(s)?'边境紧张，须先停战':undefined;
    case 'exchange': return prisonExchange(s)?undefined:'双方暂无可交换的俘将';
    case 'refuse':
    case 'killEnvoy': return ceasefire(s)?undefined:'目前没有来使';
    case 'patronage':
      return f.chahar>=B.limits.statMax?'关系已满':sponsored(s,D.patronageCost);
    case 'alliance':
      return chaharAllied(s)?'已经结盟':f.chahar<D.allianceAt?'关系不足，可先给抚赏银':
        !config.chaharPosts.some(id=>s.owner[cityById(s,id)?.h]==='ming')?'宣府、大同均已失守':sponsored(s,D.allianceCost);
    case 'divideMongol':
      return f.jinMongol===0?'后金与蒙古诸部已无来往':sponsored(s,D.divideMongolCost);
    case 'requestAid':
      return !friendlyKoreanCity(s) || s.owner[cityById(s,config.koreanAidPost).h]!=='ming'?'暂无可用的集结城':
        koreaUnderAttack(s)?'朝鲜正在自守':koreaAllied(s)?'援兵已经出发':sponsored(s,D.koreanAidCost);
    case 'ignoreKorea':
      return koreaUnderAttack(s) && f.koreaWar?.relief==='waiting'?undefined:'朝鲜暂无待答复的求援';
    case 'pacify':
      return a?.own!=='liu' || a.routed>0 || s.bat.includes(a.hex)?'需选未在交战或溃退的流寇':sponsored(s,pacificationCost(a));
    case 'divideLiu':
      return a?.own!=='liu' || (s.cool['divide-liu-'+a.id] ?? 0)>s.day?'该部暂无可用的离间机会':sponsored(s,D.divideLiuCost);
  }
}
export function foreignOrder(s:GameState,action:ForeignAction,armyId?:number):boolean {
  if(foreignBlock(s,action,armyId)) return false;
  const f=s.politics!.foreign;
  switch(action){
    case 'market':
      f.marketUntil=weeks(s,D.marketWeeks);note(s,'与后金开互市',`双方按月收取市税，为期 ${D.marketWeeks} 周`);break;
    case 'exchange':
      return executeOfficer(s,prisonExchange(s)!.id,'exchange');
    case 'refuse':
    case 'killEnvoy':
      delete f.envoyUntil;
      shiftBorder(s,action==='refuse'?D.borderRefuse:D.borderKill);
      note(s,foreignActions[action].name,`边衅升至 ${f.border}`);break;
    case 'patronage':
      add(s,'taicang',-D.patronageCost);f.chahar=clamp(f.chahar+D.patronageGain,0,B.limits.statMax);
      note(s,'给察哈尔抚赏银',`拨银 ${D.patronageCost} 万两，关系升至 ${f.chahar}`);break;
    case 'alliance':
      add(s,'taicang',-D.allianceCost);f.allianceUntil=weeks(s,D.allianceWeeks);
      f.chaharArmies=config.chaharPosts.map(id=>cityById(s,id)).filter(c=>c && s.owner[c.h]==='ming').map(c=>
        placeArmy(s,c,'mongol',c.n+'察哈尔援军',D.chaharSoldiers,D.chaharQuality).id);
      note(s,'与察哈尔结盟共守',`共 ${f.chaharArmies.length} 部蒙古援军驻守宣大，为期 ${D.allianceWeeks} 周`);break;
    case 'divideMongol':
      add(s,'taicang',-D.divideMongolCost);f.jinMongol=clamp(f.jinMongol-D.divideMongolLoss,0,B.limits.statMax);
      note(s,'离间后金与蒙古诸部',`后金与蒙古诸部关系降至 ${f.jinMongol}`);break;
    case 'requestAid': {
      const c=cityById(s,config.koreanAidPost);
      add(s,'taicang',-D.koreanAidCost);f.koreanAidUntil=weeks(s,D.koreanAidWeeks);
      f.koreanAidArmy=placeArmy(s,c,'korea','朝鲜援军',D.koreanAidSoldiers,D.koreanQuality).id;
      note(s,'朝鲜援军抵达',`${D.koreanAidSoldiers} 人协防${c.n}`,c.h);break;
    }
    case 'ignoreKorea':
      f.koreaWar!.relief='ignored';add(s,'weiwang',-D.koreaIgnorePrestige);
      note(s,'坐视朝鲜求援',`威望 −${D.koreaIgnorePrestige}`,f.koreaWar!.goal);break;
    case 'pacify': {
      const a=armyById(s,armyId!)!, g=a.gen?s.generals[a.gen]:undefined;
      const silver=pacificationCost(a);add(s,'taicang',-silver);
      switchSide(s,a,'ming');a.surrendered={since:s.day,...(g?{formerGeneral:g.id}:{})};
      if(g?.service){g.side='ming';g.service.loyalty=D.pacifyLoyalty;delete g.service.defected;}
      note(s,`招抚${a.name}`,`拨银 ${silver.toFixed(2)} 万两，${Math.round(a.sol)} 人编入明军`,a.hex);break;
    }
    case 'divideLiu': {
      const a=armyById(s,armyId!)!;
      add(s,'taicang',-D.divideLiuCost);s.cool['divide-liu-'+a.id]=weeks(s,D.divideLiuWeeks);
      a.mor=clamp(a.mor-D.divideLiuMorale);
      note(s,`离间${a.name}`,`诸部互疑，士气 −${Math.round(D.divideLiuMorale*100)}`,a.hex);break;
    }
  }
  return true;
}

function eligibleRelief(s:GameState) {
  const target=s.politics?.foreign.koreaWar?.goal;
  return s.armies.filter(a=>a.own==='ming' && a.sol>=D.koreaReliefMinimum && !a.routed && !s.bat.includes(a.hex) && !a.surrendered)
    .sort((a,b)=>(target===undefined?0:map.distance(a.hex,target)-map.distance(b.hex,target)) || b.sol-a.sol || a.id-b.id)[0];
}
export function koreaReliefBlock(s:GameState) {
  return !koreaUnderAttack(s) || s.politics?.foreign.koreaWar?.relief!=='waiting'?'朝鲜暂无待答复的求援':
    jinTruce(s)?'与后金休战中，须先廷议主战':
      !friendlyKoreanCity(s)?'已无可登陆的城池':!eligibleRelief(s)?'暂无能抽调的部队':sponsored(s,D.koreaReliefCost);
}
export function relieveKorea(s:GameState) {
  const f=s.politics!.foreign, source=eligibleRelief(s)!, city=friendlyKoreanCity(s)!;
  add(s,'taicang',-D.koreaReliefCost);
  f.koreaWar!.relief='sent';
  const relief=placeArmy(s,city,'ming','援朝军',D.koreaReliefTroops,source.q);
  f.koreaWar!.reliefArmy=relief.id;
  relief.home=source.home;relief.mor=source.mor;
  transferFormation(source,relief,relief.sol);
  note(s,'明军出兵援救朝鲜',`从${source.name}分兵 ${D.koreaReliefTroops} 人，经海路抵达${city.n}`,city.h);
}
export function startKoreanWar(s:GameState,name:string,emit:EventSink) {
  const f=s.politics?.foreign, target=friendlyKoreanCity(s);
  if(!f || !target || koreaUnderAttack(s)) return false;
  const origin=cityById(s,config.jinMuster);
  const attackers=placeArmy(s,origin,'jin','后金征朝军',D.koreaInvaders,D.koreaInvaderQuality);
  f.koreaWar={name,until:weeks(s,D.koreaWarWeeks),attackers:attackers.id,goal:target.h,relief:'waiting'};
  if(!s.armies.some(a=>a.own==='korea' && a.hex===target.h))
    placeArmy(s,target,'korea',target.n+'守军',D.koreaDefenders,D.koreanQuality);
  order(s,attackers,target.h);
  emit('korea-war');
  note(s,name,`后金征朝军向${target.n}进兵，朝鲜来使请援`,target.h);
  return true;
}
export function diplomaticDay(s:GameState,emit:EventSink) {
  const f=s.politics?.foreign;
  if(!f) return;
  const war=config.koreanWars.find(w=>w.date===iso(s));
  if(war) startKoreanWar(s,war.name,emit);
  const campaign=f.koreaWar;
  if(!campaign) return;
  const attackers=armyById(s,campaign.attackers);
  if(!koreaUnderAttack(s)) {
    if(attackers){attackers.hex=attackers.home;attackers.path=[];attackers.prog=0;attackers.ai=null;}
    const returning=s.armies.filter(a=>a.own==='ming' && (a.id===campaign.reliefArmy || s.owner[a.hex]==='korea'));
    for(const a of returning) {
      const home=s.owner[a.home]==='ming'?a.home:
        s.cities.filter(c=>s.owner[c.h]==='ming').sort((x,y)=>map.distance(x.h,a.hex)-map.distance(y.h,a.hex))[0]?.h;
      if(home===undefined) continue;
      a.hex=home;a.arr=s.day;a.path=[];a.prog=0;
    }
    delete f.koreaWar;
    note(s,`${campaign.name}结束`,returning.length?'后金征朝军撤回辽东，援朝明军返回原驻防地':'后金征朝军撤回辽东');
  } else if(attackers && !attackers.path.length && !attackers.routed && attackers.hex!==campaign.goal &&
      s.owner[campaign.goal]==='korea') order(s,attackers,campaign.goal);
}
export function diplomacyMonthly(s:GameState,emit:EventSink):number {
  const f=s.politics?.foreign;
  if(!f) return 0;
  if(f.border<D.borderMax && s.jin.mode==='home') shiftBorder(s,-D.borderCooling);
  if(f.border>=D.envoyAt && !jinTruce(s) && !ceasefire(s) && s.day>=f.nextEnvoy &&
    s.day>=(s.politics?.review?.cooldownUntil ?? 0)) {
    f.envoyUntil=weeks(s,D.envoyWeeks);f.nextEnvoy=weeks(s,D.envoyCooldownWeeks);emit('jin-envoy');
  }
  let silver=0;
  if(s.day<f.marketUntil){
    f.jinSilver+=D.jinMarketSilver;silver+=D.marketSilver;
    note(s,'互市月账',`太仓收银 ${D.marketSilver} 万两，后金收银 ${D.jinMarketSilver} 万两`);
  }
  if(date(s).getUTCMonth()===0 && friendlyKoreanCity(s) && !koreaUnderAttack(s)){
    silver+=D.tributeSilver;
    note(s,'朝鲜岁贡',`太仓收银 ${D.tributeSilver} 万两`);
  }
  return silver;
}
function withdrawAllies(s:GameState,f:Foreign) {
  const gone=f.allianceUntil<=s.day?f.chaharArmies.slice():[];
  if(gone.length) {f.chaharArmies=[];note(s,'察哈尔共守期满','蒙古援军离开宣大');}
  if(f.koreanAidArmy!==undefined && f.koreanAidUntil<=s.day) {
    gone.push(f.koreanAidArmy);delete f.koreanAidArmy;note(s,'朝鲜援兵期满','援军撤回朝鲜');
  }
  if(gone.length) s.armies=s.armies.filter(a=>!gone.includes(a.id));
}
export function diplomacyWeek(s:GameState) {
  const p=s.politics;
  if(!p) return;
  withdrawAllies(s,p.foreign);
  for(const a of s.armies){
    const terms=a.surrendered;
    if(a.own!=='ming' || !terms || s.day<=terms.since+D.pacifyGraceWeeks*TURN_DAYS) continue;
    if(s.day>=terms.since+D.pacifyRiskWeeks*TURN_DAYS){delete a.surrendered;continue;}
    const commander=a.gen?s.generals[a.gen]:undefined;
    const unpaid=s.arrears>0;
    const disloyal=!!commander && officerLoyalty(commander)<D.pacifyLoyalty;
    const risk=Math.min(D.relapseMax,D.relapseBase+(unpaid?D.relapseArrears:0)+(disloyal?D.relapseLowLoyalty:0));
    if(random(p)>=risk) continue;
    const oldGeneral=commander?.id===terms.formerGeneral?commander:undefined;
    switchSide(s,a,'liu');delete a.surrendered;a.gen=oldGeneral?.id ?? null;
    if(oldGeneral) {oldGeneral.side='liu';if(oldGeneral.service)oldGeneral.service.defected=true;}
    if(!cityAt(s,a.hex)) setOwner(s,a.hex,'liu');
    note(s,`${a.name}复叛`,unpaid?'欠饷使受抚部众再次起事':disloyal?'主将忠诚过低，带部复叛':'受抚部众离散，旧首领重新聚众',a.hex);
  }
}
