import { type Command, decrees } from '../sim/commands.ts';
import { buildings, cityFocus, cityProjects, priorities } from '../sim/cityEconomy.ts';
import { eventById } from '../sim/events.ts';
import { map, provinceOf } from '../sim/map.ts';
import { armyById, CAB, cityAt, type GameState } from '../sim/state.ts';
import { stances } from '../sim/stances.ts';
import { dayLabel, reportLines } from '../sim/turnReport.ts';
import { remainingDays, type TurnGame } from '../sim/turns.ts';
import { element, esc, renderModal } from './panels.ts';
import { cityNewsLabels, reportDate, reportRows, type ReportRow } from './report.ts';
import { officerActions } from '../sim/officers.ts';
import { troopTypes } from '../sim/troops.ts';
import { motionName } from '../sim/court.ts';
import { foreignActions } from '../sim/diplomacy.ts';

const disabled = (value: boolean) => value?'disabled':'';

export function describeCommand(c: Command,s: GameState,draft: GameState) {
  const army=(id: number)=>armyById(draft,id)?.name ?? armyById(s,id)?.name ?? (id<0?'未编成部队':`军队 ${id}`);
  const site=(id: number)=>cityAt(s,id)?.n ?? (map.hexes[id] ? provinceOf(map.hexes[id],s.owner[id]) : '未知地点');
  const town='city' in c?(draft.cities.find(city=>city.id===c.city)?.n ?? c.city):'';
  switch (c.type) {
    case 'build': return town+'营建'+(buildings[c.building]?.name ?? c.building);
    case 'project': return '开工'+(cityProjects[c.project]?.name ?? c.project);
    case 'cityFocus': return town+'设为'+(cityFocus[c.focus]?.name ?? c.focus);
    case 'cityUpgrade': return town+'升级';
    case 'cityRelief': return town+'赈济';
    case 'governor': return c.person?'为'+town+'任命知府':town+'解除知府任命';
    case 'delegate': return town+(c.priority?'委政 · '+(priorities[c.priority]?.name ?? c.priority):'收回委政');
    case 'move': return `${army(c.armyId)}开赴${site(c.targetHex)}`;
    case 'moveGroup': return `${c.armyIds.map(army).join('、')}开赴${site(c.targetHex)}`;
    case 'recruit': return `${site(c.targetHex)}募集${c.troop?troopTypes[c.troop].name:'营兵'}`;
    case 'cabinet': return `拜${CAB[c.id]?.n ?? c.id}为首辅`;
    case 'decree': return decrees.find(d=>d.id===c.id)?.name ?? c.id;
    case 'assign': return `以${draft.generals[c.general]?.n ?? c.general}统${army(c.armyId)}`;
    case 'deputy': return `任${draft.generals[c.general]?.n ?? c.general}为${army(c.armyId)}副将`;
    case 'officer': return `${draft.generals[c.general]?.n ?? c.general} · ${officerActions[c.action]}`;
    case 'motion': return `${c.force?'乾纲独断':'交廷议'} · ${motionName(draft,c.motion)}`;
    case 'foreign': return foreignActions[c.action].name+(c.targetArmy===undefined?'':' · '+army(c.targetArmy));
    case 'stance': return `${army(c.armyId)} · ${stances[c.stance].name}`;
    case 'forage': return `${army(c.armyId)} · ${c.enabled?'就地取粮':'停止就地取粮'}`;
    case 'stop': return `${army(c.armyId)}停止行军`;
    case 'cut': return `${army(c.armyId)}裁汰老弱`;
    case 'split': return `${army(c.armyId)}分兵`;
    case 'merge': return `${army(c.armyId)}合并同格`;
    case 'choose': return '批阅奏折';
  }
}

export function renderTurnBar(g: TurnGame, locked: boolean, invalid: boolean) {
  const ready=g.phase==='planning' && !locked;
  element('turnbar').innerHTML=`<div class="turn-group"><span class="turn-number">第 ${g.turn} 周</span>
    <button id="end-turn" class="button--primary" aria-keyshortcuts="Enter" title="Enter" ${disabled(!ready || !!g.eventQueue.length || invalid)}>结束本周</button>
    <button id="auto-turn" ${disabled(!ready || !!g.eventQueue.length || invalid)}>连推至有事</button></div>
    <div class="turn-group"><button class="button--quiet" id="history-turn" ${disabled(!ready || !g.history.some(t=>t.completed))}>战史回放</button>
    <button class="button--quiet" id="inbox" ${disabled(!ready || !g.eventQueue.length)}>奏折匣 · ${g.eventQueue.length} 件未批</button></div>
    <span id="week-notice" role="status"></span>`;
}

export function renderDraft(g: TurnGame, draft: GameState, rejected: number[], notice: string, locked: boolean) {
  const items=g.pendingCommands.map((c,i)=>{
    const name=esc(describeCommand(c,g.state,draft));
    return `<li><span class="order-text">${name}${rejected.includes(i)?' <b class="neg">条件不符</b>':''}</span>
      <button class="button--compact button--quiet" data-up="${i}" aria-label="上移${name}" ${disabled(locked || i===0)}>上移</button>
      <button class="button--compact button--quiet button--danger" data-remove="${i}" aria-label="撤销${name}" ${disabled(locked)}>撤销</button></li>`;
  });
  element('orders').innerHTML=`<h3>待提交指令 <span class="order-count">${items.length}</span></h3>
    ${items.length?`<ol class="orders">${items.join('')}</ol>`:'<p class="muted">规划期间日期静止。</p>'}
    ${notice?`<p class="notice" role="status">${esc(notice)}</p>`:''}`;
}

export function showScroll(title: string, subtitle: string, body: string, buttons: string, tone: 'paper'|'urgent'='paper') {
  const zou=element('zou');
  zou.dataset.tone=tone;
  zou.innerHTML=`<h2 id="zou-title">${esc(title)}</h2><div class="d">${esc(subtitle)}</div>${body}<div class="opts">${buttons}</div>`;
  element('modal').classList.add('show');
  zou.scrollTop=0;
  (zou.querySelector<HTMLButtonElement>('.opts .button--primary:enabled') ??
    zou.querySelector<HTMLButtonElement>('.opts button:enabled'))?.focus({preventScroll:true});
}
export function renderHistoryPicker(g: TurnGame) {
  const day='checkpoint' in g.origin?g.origin.checkpoint.day:0;
  const firstTurn=Math.floor(day/g.turnDays)+1;
  const options=g.history.flatMap((record,index)=>{
    if (!record.completed) return [];
    const start=day+index*g.turnDays, end=Math.min(start+g.turnDays,g.state.day);
    return [`<option value="${index}">第 ${firstTurn+index} 周 · ${dayLabel(start+1)} 至 ${dayLabel(end)}</option>`];
  }).reverse().join('');
  showScroll('战史回放','已结算回合',
    `<label class="history-control" for="history-index">选择回合</label><select id="history-index">${options}</select>`,
    '<button class="button--primary" data-history-play>播放所选回合</button>'+
    '<button data-history-read>直接阅军报</button><button class="button--quiet" data-history-exit>返回游戏</button>');
}

export function renderTurnModal(g: TurnGame, intro: boolean, inbox: boolean, historical=false) {
  const s=g.state;
  if (intro || g.phase==='finished') {
    renderModal(g.phase==='finished'?{...s,modal:'end'}:s,intro);
    if (!intro && g.history.some(t=>t.completed)) {
      const button=document.createElement('button');
      button.dataset.historyOpen='';
      button.className='button--quiet';
      button.textContent='战史回放';
      element('zou').querySelector('.opts')?.append(button);
    }
    return;
  }
  if (g.phase==='report' && g.chronicle) {
    const c=g.chronicle, lines=reportLines(c,s), rows=reportRows(c,s);
    const section=(title: string,items: ReportRow[],empty: string,topic?:'supply'|'officer'|'politics')=>
      `<section class="military-section"${topic?` data-report-topic="${topic}"`:''}><h3>${title}${items.length?` <span class="report-count">${items.length}</span>`:''}</h3>
        ${items.length?`<ul class="report-list">${items.map(r=>`<li ${r.kind==='supply' || r.kind==='officer' || r.kind==='court' || r.kind==='diplomacy'?
          `data-kind="${r.kind}"`:r.kind?`data-city-news="${r.kind}"`:''}>
          <div><b>${esc(r.title)}</b><small>${r.first!==undefined && r.first!==r.day?`${dayLabel(r.first)} 至 `:''}
            <time datetime="${dayLabel(r.day)}">${dayLabel(r.day)}</time> · ${esc(r.detail)}</small></div>
          ${r.hex===undefined?'':`<button class="button--quiet" data-review-day="${r.day}" data-review-hex="${r.hex}" aria-label="在舆图查看${esc(r.title)}">定位</button>`}
        </li>`).join('')}</ul>`:`<p>${empty}</p>`}</section>`;
    const title=historical?`第 ${g.turn} 周军报`:'本周军报';
    const resources=`<section class="military-section"><h3>国势</h3><ul class="report-resources">
      ${lines.resources.map(line=>`<li>${esc(line)}</li>`).join('')}</ul></section>`;
    const local=rows.local.length?`<div class="city-report-filter"><label for="report-city-filter">筛选城务</label>
      <select id="report-city-filter"><option value="all">全部</option>${Object.entries(cityNewsLabels).map(([key,name])=>
      `<option value="${key}">${name}</option>`).join('')}</select></div>`+section('城务',rows.local,''):'';
    const supplyFilter=rows.supply.length?'<label class="report-supply-filter"><input type="checkbox" id="report-supply-only">只看补给</label>':'';
    const officerFilter=rows.officers.length?'<label class="report-supply-filter"><input type="checkbox" id="report-officers-only">只看武将与兵种</label>':'';
    const politicsFilter=rows.politics.length?'<label class="report-supply-filter"><input type="checkbox" id="report-politics-only">只看廷议与四夷</label>':'';
    showScroll(title,`${dayLabel(c.frames[0].day+1)} 至 ${dayLabel(s.day)}`,
      supplyFilter+officerFilter+politicsFilter+section('交战',rows.battles,'本周无交战。')+section('城池易手',rows.cities,'本周无城池易手。')+
      section('新敌军',rows.enemies,'本周未见新敌军。')+local+
      (rows.supply.length?section('粮秣与补给',rows.supply,'','supply'):'')+
      (rows.officers.length?section('武将与兵种',rows.officers,'','officer'):'')+
      (rows.politics.length?section('廷议与四夷',rows.politics,'','politics'):'')+resources,
      (historical?'<button class="button--primary" data-history-exit>返回游戏</button>':
        `<button class="button--primary" data-report>${s.over?'查看终局':'进入下一周'}</button>`)+
        `<button class="button--quiet" data-review-day="${s.day}">逐日查图</button>`);
    return;
  }
  const urgency=g.interrupts[0];
  if (g.phase==='interrupted' && urgency) {
    const title=urgency.kind==='siege'?'京师告围':urgency.kind==='armyLost'?'主力覆没':urgency.ending;
    const body=urgency.kind==='siege'?'敌军已在京师开始围城。':urgency.kind==='armyLost'?`「${urgency.name}」全军覆没。`:
      urgency.ending==='京师失陷'?'京师已破，社稷倾覆。':urgency.ending==='光复辽东'?'沈阳、辽阳重归版图。':'甲申三月已过，京师犹在。';
    showScroll(title,`紧急奏折 · ${dayLabel(urgency.day)}`,`<p>${esc(body)}</p>`,
      `<button class="button--primary" data-ack>${remainingDays(g)?`批阅并继续结算（余 ${remainingDays(g)} 日）`:'批阅急报'}</button>`,'urgent');
    return;
  }
  const letter=inbox && g.eventQueue[0];
  if (g.phase==='planning' && letter) {
    const e=eventById(letter.id)!;
    showScroll(e.title,`奏折匣 · 尚余 ${g.eventQueue.length} 件 · ${dayLabel(letter.day)}`,
      (e.subtitle?`<p class="dispatch-source">${esc(e.subtitle)}</p>`:'')+`<p>${esc(e.text)}</p>`,
      e.options.map((o,i)=>{
        const summary=(s.military && o.militarySummary) || o.summary;
        return `<button class="button--option" data-review="${i}">${esc(o.title)}${summary?`<small>${esc(summary)}</small>`:''}</button>`;
      }).join('')+
      '<button class="button--quiet" data-defer>稍后批阅</button>');
    return;
  }
  element('modal').classList.remove('show');
}

export function renderPlayback(g: TurnGame,speed: number,historical=false) {
  const bar=element('playback');
  bar.hidden=g.phase!=='replay';
  if (bar.hidden) return;
  bar.innerHTML=`<span id="playing-date">${dayLabel(g.chronicle!.frames[0].day)}</span>
    <span>${historical?`战史 · 第 ${g.turn} 周`:'结算回放'}</span>${[1,2,4].map(n=>`<button data-rate="${n}" aria-pressed="${n===speed}" class="button--compact">${n}x</button>`).join('')}
    <button class="button--compact button--quiet" data-skip>跳过回放</button>${historical?'<button class="button--quiet" data-history-exit>返回游戏</button>':''}`;
}

export function renderReportMap(g: TurnGame,index: number) {
  const frames=g.chronicle!.frames, day=frames[index].day, bar=element('playback');
  bar.hidden=false;
  bar.innerHTML=`<span id="playing-date" aria-live="polite">${reportDate(day,frames[0].day)}</span><span>第 ${g.turn} 周查图</span>
    <button class="button--compact" data-report-step="-1" ${disabled(index===0)}>前一日</button>
    <button class="button--compact" data-report-step="1" ${disabled(index+1===frames.length)}>后一日</button>
    <button class="button--compact button--quiet" data-return-report>返回军报</button>`;
}
