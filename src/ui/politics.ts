import { B } from '../sim/balance.ts';
import { lastDecision, motionBlock, motionName, motions } from '../sim/court.ts';
import { foreignActions, foreignBlock, foreignParties, pacificationCost, peaceQuote, peaceTerms, type ForeignAction } from '../sim/diplomacy.ts';
import { officerBlock } from '../sim/officers.ts';
import { activeLevies, type Motion, type MotionId, type PeaceTerms } from '../sim/politics.ts';
import { type GameState } from '../sim/state.ts';
import { dayLabel } from '../sim/turnReport.ts';
import { esc } from './panels.ts';

export const courtPages={government:'政务',court:'廷议',foreign:'四夷'} as const;
export type CourtPage=keyof typeof courtPages;
const number=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});

function motionButtons(s:GameState,motion:Motion,label?:string) {
  const result=lastDecision(s,motion);
  const subject=motion.subject? ` data-subject="${esc(motion.subject)}"`:'';
  const issue=`data-motion="${motion.issue}"${subject}${motion.terms?` data-terms="${motion.terms}"`:''}`;
  const normal=motionBlock(s,motion)?'':`<button class="button--compact" ${issue}>${esc(label ?? '交廷议')}</button>`;
  const force=result?.result==='rejected' && !motionBlock(s,motion,true)?
    `<button class="button--compact button--danger" ${issue} data-force="1">乾纲独断</button>`:'';
  return normal+force;
}
const statusText={passed:'通过',rejected:'否决',forced:'独断'} as const;
function motionCard(s:GameState,m:Motion,detail='') {
  const result=lastDecision(s,m);
  const actions=motionButtons(s,m);
  const reason=motionBlock(s,m,result?.result==='rejected');
  return `<article class="card"><div class="t">${esc(motionName(s,m))}${result?`<span class="tag">${statusText[result.result]}</span>`:''}</div>
    ${detail?`<p>${esc(detail)}</p>`:''}
    ${result?`<p>赞成 ${result.yes} · 反对 ${result.no} · 弃权 ${result.abstain} · ${dayLabel(result.day)}</p>
      <details><summary>查看各官表决</summary><ul class="vote-list">${result.votes.map(v=>
        `<li>${esc(v.name)} · ${esc(v.faction)} · ${v.vote===1?'赞成':v.vote===-1?'反对':'弃权'} ${v.weight} 票</li>`).join('')}</ul></details>`:''}
    ${actions?`<div class="row">${actions}</div>`:reason && result?.result!=='passed' && result?.result!=='forced'?
      `<p>${esc(reason)}</p>`:''}</article>`;
}
const pageNav=(page:CourtPage)=>`<nav class="row city-pages" aria-label="朝政分页">${Object.entries(courtPages).map(([key,title])=>
  `<button class="button--compact" data-court-page="${key}" aria-pressed="${key===page}">${title}</button>`).join('')}</nav>`;
export function renderGovernmentPages(s:GameState,page:CourtPage,government:()=>string) {
  if(!s.politics)return government();
  return pageNav(page)+(page==='government'?government():page==='court'?renderCourt(s):renderForeign(s));
}
function peaceCards(s:GameState) {
  const p=s.politics!, review=p.review;
  if(!review) return motionBlock(s,{issue:'peace'})?'':motionCard(s,{issue:'peace'});
  if(s.day<p.foreign.truceUntil) return '';
  if(s.day<review.cooldownUntil) return `<p>停战冷却至 ${dayLabel(review.cooldownUntil)}</p>`;
  return (Object.keys(peaceTerms) as PeaceTerms[]).map(terms=>{
    const offer=peaceQuote(s,terms);
    const price=`每年 ${offer.annual} 万两，签约即付首年。清议 −${offer.qingyi}，威望 −${offer.prestige}。`;
    return motionCard(s,{issue:'peace',terms},price+(offer.rejection?` 当前后金立场：${offer.rejection}。`:''));
  }).join('');
}

function renderCourt(s:GameState) {
  const p=s.politics!, levies=activeLevies(s);
  const {edictPrestige,edictStability}=B.court;
  const taxes=(Object.keys(B.court.levies) as (keyof typeof B.court.levies)[]).map(id=>{
    const rule=B.court.levies[id];
    return motionCard(s,{issue:id},`${levies.includes(id)?'已开征 · 再议可停征':'未开征'}。每月太仓 +${rule.silver} 万两，`+
      (p.review?`各城安定目标 −${rule.targetLoss}，增加流民与民变风险`:`全境安定 −${rule.peace}`));
  }).join('');
  const eligible=Object.values(s.generals).filter(g=>!officerBlock(s,g.id,'jail'));
  return `<h3>廷议</h3><p class="muted">在京官员各一票，首辅两票。独断耗 ${edictPrestige} 威望、${edictStability} 稳定。</p>
    ${p.agendas.map(item=>motionCard(s,item)).join('')}
    ${(['war','relief'] as MotionId[]).filter(issue=>!motionBlock(s,{issue}) && !p.agendas.some(item=>item.issue===issue))
      .map(issue=>motionCard(s,{issue})).join('')}
    ${peaceCards(s)}
    ${taxes}${motionCard(s,{issue:'relay'},p.relayClosed?'驿站已停办':'全境撤销驿站，停用驿卒加速')}
    ${eligible.length?`<article class="card"><div class="t">问罪将领</div><div class="row">
      <select id="court-officer" aria-label="选问罪将领">${eligible.map(g=>`<option value="${esc(g.id)}">${esc(g.n)}</option>`).join('')}</select>
      <button class="button--compact" data-officer-motion>交廷议</button></div></article>`:''}
    ${p.decisions.filter((d,i)=>d.motion.issue==='discipline' && p.decisions.findIndex(x=>x.motion.issue==='discipline' &&
      x.motion.subject===d.motion.subject)===i).map(d=>motionCard(s,d.motion)).join('')}`;
}
const byParty=Object.keys(foreignActions) as ForeignAction[];
function foreignButton(s:GameState,id:ForeignAction,army?:number) {
  if(foreignBlock(s,id,army))return '';
  return `<button class="button--compact${id==='killEnvoy'?' button--danger':''}" data-foreign="${id}"${army===undefined?'':` data-target-army="${army}"`}>${foreignActions[id].name}</button>`;
}
function renderForeign(s:GameState) {
  const f=s.politics!.foreign;
  const review=s.politics!.review, tribute=review?.tribute;
  const active=(until:number)=>s.day<until;
  const until=(day:number)=>active(day)?'至 '+dayLabel(day):'未生效';
  const actions=(party:keyof typeof foreignParties)=> byParty.filter(id=>foreignActions[id].party===party)
    .map(id=>foreignButton(s,id)).join('');
  const d=B.diplomacy;
  const card=(party:keyof typeof foreignParties,stats:string,buttons:string,extra='')=>
    `<article class="card foreign-card"><div class="t">${foreignParties[party]}</div><p>${stats}</p>
      ${buttons?`<div class="row">${buttons}</div>`:''}${extra}</article>`;
  const liu=s.armies.filter(a=>a.own==='liu').map(a=>{
    const buttons=foreignButton(s,'pacify',a.id)+foreignButton(s,'divideLiu',a.id);
    return buttons?`<div class="foreign-army"><p>${esc(a.name)} · ${Math.round(a.sol).toLocaleString('zh-CN')} 人</p>
      <p>招抚 ${number(pacificationCost(a))} 万两 · 离间 ${d.divideLiuCost} 万两</p><div class="row">${buttons}</div></div>`:'';
  }).join('');
  return '<h3>四夷</h3>'+
    card('jin',`边衅 ${f.border}/${d.borderMax} · ${active(f.truceUntil)?'停战 '+until(f.truceUntil):'交战中'}<br>
      互市 ${until(f.marketUntil)} · 后金市税 ${number(f.jinSilver)} 万两${f.envoyUntil && active(f.envoyUntil)?'<br>后金有使者等候答复':''}
      ${tribute?.remaining?`<br>${tribute.nextMonth} 应交岁币 ${tribute.annual} 万两`:''}`,
      (active(f.truceUntil)?motionButtons(s,{issue:'war'},'廷议主战'):
        review?'':motionButtons(s,{issue:'peace'},'廷议议和'))+actions('jin'),
      review?peaceCards(s):'')+
    card('mongol',`察哈尔关系 ${f.chahar}/100 · 后金与蒙古诸部关系 ${f.jinMongol}/100<br>
      共守 ${until(f.allianceUntil)} · 抚赏 ${d.patronageCost} 万两 · 结盟 ${d.allianceCost} 万两`,actions('mongol'))+
    card('korea',`藩属 · 岁贡 ${d.tributeSilver} 万两 · 援兵 ${until(f.koreanAidUntil)}
      ${f.koreaWar?'<br>'+esc(f.koreaWar.name)+' · '+(f.koreaWar.relief==='sent'?'援朝军已抵达':f.koreaWar.relief==='ignored'?'已决定坐视':'朝鲜请求援救'):''}`,
      motionButtons(s,{issue:'relief'},'廷议援朝')+actions('korea'))+
    card('liu',liu?'招抚后数周内仍有复叛风险。':'暂无可招抚或离间的部队','',liu);
}
