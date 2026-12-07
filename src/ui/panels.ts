import { type Selection } from '../render/map.ts';
import { B } from '../sim/balance.ts';
import { canDecree, decrees } from '../sim/commands.ts';
import { cityFort, cityRank, cityRanks, governingElsewhere } from '../sim/cityEconomy.ts';
import { map, provinceOf, T, type Owner } from '../sim/map.ts';
import { stanceOf, stances } from '../sim/stances.ts';
import { mayForage, supplyOf, supplyReasons } from '../sim/supply.ts';
import { dayLabel } from '../sim/turnReport.ts';
import { officerActions, officerBlock, type OfficerAction } from '../sim/officers.ts';
import { soldierRank, troopEntries, troopTypes } from '../sim/troops.ts';
import { displayGrainInText, grainAmount, grainText } from './grain.ts';
import { armyById, armyPayroll, CAB, cityAt, date, iso, ming, SIDE, type GameState } from '../sim/state.ts';
import { filterGenerals, rosterOrders, rosterStatuses, type RosterOptions } from './roster.ts';
import { cityFilters, cityFilterTags, cityOverviewStats, renderCityOverview, renderCityTabs, renderConstruction, renderGovernance,
  type CityFilter, type CityPage } from './city.ts';
import { renderGovernmentPages, type CourtPage } from './politics.ts';

export const element = (id: string) => document.getElementById(id)!;
const escapes: Record<string,string> = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
export const esc = (value: string) => value.replace(/[&<>"']/g,c=>escapes[c]);
const f1 = (value: number) => (Math.round(value*10)/10).toFixed(1);
function shortage(s:GameState,a:GameState['armies'][number]) {
  const supply=supplyOf(s,a);
  return supply?.status==='short'?'<strong class="supply-short-text"> · 断粮</strong>':'';
}
const selectedArmies = (s: GameState, sel: Selection) => sel.armies.map(id => armyById(s,id)).filter(a => a !== undefined);
const feature = (id: number) => {
  const h=map.hexes[id];
  return T[h.terrain].n + (h.river?' · 临河':'') + (h.wall?' · 长城':'');
};
const sideName = (o: Owner) => o === 'sea' ? '—' : SIDE[o].n;
function stats(entries: [string,string][]) {
  return '<dl class="stat">'+entries.map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('')+'</dl>';
}
function compositionStats(a:GameState['armies'][number]) {
  const counts=troopEntries(a.comp).map(([id,total])=>({id,total,shown:Math.floor(total)}));
  const left=Math.round(a.sol)-counts.reduce((sum,row)=>sum+row.shown,0);
  // 以最大余数分配显示的人数，确保面板兵种之和等于显示兵员。
  const byRemainder=[...counts].sort((a,b)=>(b.total-b.shown)-(a.total-a.shown));
  for (const row of byRemainder.slice(0,left)) row.shown++;
  return stats(counts.map(row=>[troopTypes[row.id].name,row.shown.toLocaleString('zh-CN')+' 人']));
}
const disabled = (condition: boolean) => condition?'disabled':'';
function era(s: GameState) {
  const year = date(s).getUTCFullYear();
  const cn=['元','二','三','四','五','六','七','八','九','十','十一','十二','十三','十四','十五','十六','十七'];
  return year<=1627 ? '天启七年' : `崇祯${cn[year-1628]}年`;
}
const note = (text: string) => `<p class="muted">${text}</p>`;
const faction = (name: string, side: keyof typeof SIDE) =>
  `<span class="faction" style="--faction-color:${SIDE[side].c}">${esc(name)}</span>`;

export function renderLegend() {
  element('map-legend').innerHTML=Object.values(SIDE).map(side=>
    `<li><span class="legend-swatch" style="--faction-color:${side.c}" aria-hidden="true"></span>${esc(side.n)}</li>`).join('');
}

export function renderTop(s: GameState) {
  const t=date(s), L=s.lastInc;
  element('date').innerHTML=`<span>${era(s)}</span><time datetime="${iso(s)}">${t.getUTCFullYear()}年${t.getUTCMonth()+1}月${t.getUTCDate()}日</time>`;
  const r=(name: string,value: string,unit='',color='',trend='')=>
    `<div class="resource"><dt>${name}</dt><dd class="${color}">${value}${unit?`<span class="resource-unit">${unit}</span>`:''}
      ${trend?`<small class="resource-trend">${trend}</small>`:''}</dd></div>`;
  element('res').innerHTML=r('太仓',f1(s.taicang),'万两',s.taicang<15?'neg':'',L?(L.net>=0?'+':'')+f1(L.net)+'/月':'')+
    r('内帑',f1(s.neitang),'万两')+r('民心',s.minxin.toFixed(0),'',s.minxin<35?'neg':'')+
    r('稳定',s.wending.toFixed(0),'',s.wending<30?'neg':'')+r('威望',s.weiwang.toFixed(0))+r('欠饷',String(s.arrears),'月',s.arrears?'neg':'pos')+
    (s.supply?r('京仓粮',grainAmount(s.supply.depot),'石',s.supply.depotArrears?'neg':''):'');
}

function government(s: GameState): string {
  const L=s.lastInc, cabinet=CAB[s.cab], d=iso(s);
  const signed=(n: number)=>(n>=0?'+':'')+f1(n);
  let html='<h3>户部钱粮（上月）</h3>'+(L?stats([
    ['田赋诸税','+'+f1(L.tax)],['加派/新政',signed(L.add)],['应发军饷',`<span class="neg">−${f1(L.up)}</span>`],
    ...(L.payrollPaid===undefined?[]:[['实发军饷',f1(L.payrollPaid)+' 万两'] as [string,string]]),
    ['宗禄官俸',`<span class="neg">−${f1(L.fixed)}</span>`],
    ...(L.tributePaid?[['岁币',`−${f1(L.tributePaid)} 万两`] as [string,string]]:[]),
    ['结余',`<span class="${L.net<0?'neg':'pos'}">${signed(L.net)} 万两</span>`],
  ]):note('下月初一结算。'));
  if (s.supply) {
    const shipment=s.supply.shipment, civilian=shipment?.capital, sea=s.supply.seaLift;
    html+='<h3>京仓与漕运</h3>'+stats([
      ['京仓余粮',grainText(s.supply.depot)],
      ['本月漕粮',shipment?grainText(shipment.received)+(shipment.blocked?' · '+esc(shipment.blocked):''):'待月初结算'],
      ...(shipment?.reopen?[['复漕条件',esc(shipment.reopen)] as [string,string]]:[]),
      ['本月拨粮',shipment?grainText(shipment.issued):'待月初结算'],
      ...(civilian?[['京师民粮',grainText(civilian.paid)+' / '+grainText(civilian.need)],
        ['京营预留',grainText(civilian.guardReserved)+' / '+grainText(civilian.guardNeed)]] as [string,string][]:[]),
      ...(civilian?.cityPaid || civilian?.cityArmyDraw?
        [['动用京师城粮',grainText((civilian.cityPaid ?? 0)+(civilian.cityArmyDraw ?? 0))] as [string,string]]:[]),
      ['辽东海运',sea?grainText(sea.received)+(sea.blocked?' · '+esc(sea.blocked):''):'待月初结算'],
      ...(sea?.arrivals.map(entry=>[esc(s.cities.find(c=>c.id===entry.city)?.n ?? entry.city),grainText(entry.received)] as [string,string]) ?? []),
    ]);
  }
  if (s.military) html+='<h3>朝廷议论</h3>'+stats([['清议',String(s.military.qingyi)]]);
  html+=`<h3>内阁首辅</h3><div class="card"><div class="t">${esc(cabinet.n)}<span class="tag">在任</span></div><p>${esc(cabinet.d)}</p></div>`;
  for (const [id,c] of Object.entries(CAB)) {
    if (id===s.cab) continue;
    const locked=Boolean(c.av && d<c.av);
    html+=`<div class="card"><div class="t">${esc(c.n)}</div><p>${esc(locked?'尚未入阁（'+c.av?.slice(0,4)+'）':c.d)}</p>
      <div class="row"><button class="button--compact" data-cab="${esc(id)}" ${disabled(locked || s.cabCd>s.day || governingElsewhere(s,id))}>
      ${governingElsewhere(s,id)?'正在担任知府':'拜为首辅（稳定 −4）'}</button></div></div>`;
  }
  html+='<h3>诏令</h3>';
  for (const decree of decrees) {
    if (s.politics && decree.id==='liaoxiang') continue;
    const active=s.dec[decree.id];
    html+=`<div class="card"><div class="t">${esc(decree.name)}<button class="button--compact" ${decree.toggle?`aria-pressed="${!!active}"`:''} data-dec="${esc(decree.id)}" ${disabled(!canDecree(s,decree))}>
      ${decree.toggle?(active?'施行中':'颁行'):'颁诏'}</button></div><p>${esc(decree.description)}</p></div>`;
  }
  return html;
}

function generalPanel(options: RosterOptions): string {
  const control=(name: string,label: string,selected: string,items: [string,string][])=>
    `<select id="${name}" aria-label="${label}">${items.map(([id,title])=>
      `<option value="${id}" ${selected===id?'selected':''}>${title}</option>`).join('')}</select>`;
  return `<h3>武将簿</h3><input id="general-search" class="city-search" type="search" aria-label="查找武将" placeholder="武将、特质或所部" value="${esc(options.query)}">
    <div class="roster-controls">${control('general-status','职守筛选',options.status,rosterStatuses)}
      ${control('general-order','武将排序',options.order,rosterOrders)}</div>
    <p class="muted" id="general-count" aria-live="polite"></p><div id="general-results"></div>`;
}

export function renderGeneralResults(s: GameState,sel: Selection,options: RosterOptions) {
  const mine=selectedArmies(s,sel).find(a=>a.own==='ming');
  const people=filterGenerals(s,options);
  element('general-count').textContent=`${people.length} 位武将 · ${mine?'授将至'+mine.name:'选中明军后可授将'}`;
  element('general-results').innerHTML=people.map(({general:g,army,status,label})=>{
    const unlock=typeof g.av==='string'?g.av:'待奏折启用';
    const f=g.service, M=B.military;
    const detail=status==='locked'?unlock:f?.captive?'被'+SIDE[f.captive.by].n+'俘获':
      f?.defected?'现属'+SIDE[g.side].n:status==='wounded'?'休养至 '+dayLabel(f!.woundedUntil!):
      army?(army.deputy===g.id?'副将 · ':'主将 · ')+army.name:'';
    const labels:Partial<Record<OfficerAction,string>>={
      comfort:`加官安抚（${M.pardon.silver} 万两、${M.pardon.prestige} 威望）`,ransom:`赎回（${M.ransom} 万两）`,
      ...(s.politics?{jail:'交廷议问罪'}:{}),
    };
    const actions:OfficerAction[]=!f || g.side!=='ming' || g.dead || !g.unlocked || f.jailed?[]:
      f.captive?['ransom','exchange']:['comfort',...(f.sword?[]:['sword'] as const),
        ...(army?.gen===g.id && !f.monitored?['monitor'] as const:[]),'jail'];
    const officerControls=actions.length?`<div class="row officer-actions">${actions.map(action=>{
      const why=officerBlock(s,g.id,action);
      return `<button class="button--compact${action==='jail'?' button--danger':''}" data-officer-action="${action}"
        data-officer="${esc(g.id)}" ${disabled(!!why)}>${labels[action] ?? officerActions[action]}</button>`;
    }).join('')}</div>`:'';
    return `<article class="card"><div class="t"><span>${esc(g.n)}</span><span class="tag">${label}</span></div>
      <p>攻 ${Number(g.a)} · 守 ${Number(g.d)}${g.tr?' · '+esc(g.tr):''}</p>${detail?`<p>${esc(detail)}</p>`:''}
      ${f && g.unlocked && !g.dead?`<p>忠诚 ${f.loyalty} · 战功 ${f.xp}/${M.officerXp.level}${f.sword?' · 尚方宝剑':''}${f.monitored?' · 有监军':''}</p>`:''}
      ${status==='available'?`<div class="row"><button class="button--compact" data-gen="${esc(g.id)}"
        ${disabled(!mine || Boolean(s.cityEconomy?.officials[g.id] && governingElsewhere(s,g.id)))}>授为主将</button>
        ${s.military?`<button class="button--compact" data-deputy="${esc(g.id)}"
          ${disabled(!mine || Boolean(s.cityEconomy?.officials[g.id] && governingElsewhere(s,g.id)))}>授为副将</button>`:''}</div>`:''}
      ${officerControls}
      ${army?`<div class="row"><button class="button--compact button--quiet" data-goto="${army.id}">定位所部</button></div>`:''}</article>`;
  }).join('') || note('没有符合条件的武将。');
}

function forces(s: GameState,ordered: ReadonlySet<number>): string {
  const mine=ming(s), others=s.armies.filter(a=>a.own!=='ming');
  const waiting=new Set(waitingArmies(s,ordered).map(a=>a.id));
  const place = (id: number) => esc(provinceOf(map.hexes[id],s.owner[id]));
  return `<h3>明军 ${mine.length} 部 · ${(mine.reduce((sum,a)=>sum+a.sol,0)/1e4).toFixed(1)} 万</h3>`+
    (waiting.size?'<div class="row force-tools"><button class="button--compact button--quiet" data-waiting>下一支待命军</button></div>':'')+
    mine.map(a=>{
      const name=cityAt(s,a.hex)?.n;
      const status=ordered.has(a.id)?'本周已下令':waiting.has(a.id)?'待命':'';

      return `<button class="card card--link" data-goto="${a.id}"><span class="t">${faction(a.name,a.own)}<span>${(a.sol/1e4).toFixed(2)}万</span></span>
      <span class="card-summary">${a.gen?esc(s.generals[a.gen].n):'无将'} · ${name?esc(name):place(a.hex)}${a.path.length?' · 行军中':''}${s.bat.includes(a.hex)?' · 交战中':''}${status?` · <strong class="order-status">${status}</strong>`:''}${shortage(s,a)}</span>
      <span class="bar" role="meter" aria-label="士气" aria-valuenow="${Math.round(a.mor*100)}" aria-valuemin="0" aria-valuemax="100"><i style="--morale:${a.mor*100}%"></i></span></button>`;
    }).join('')+'<h3>敌情</h3>'+others.map(a=>`<button class="card card--link" data-goto="${a.id}">
      <span class="t">${faction(a.name,a.own)}<span>${(a.sol/1e4).toFixed(1)}万</span></span>
      <span class="card-summary">${SIDE[a.own].n} · ${a.gen?esc(s.generals[a.gen].n):''} · ${place(a.hex)}${shortage(s,a)}</span></button>`).join('');
}
export const waitingArmies=(s: GameState,ordered: ReadonlySet<number>)=>ming(s).filter(a=>
  !ordered.has(a.id) && !cityAt(s,a.hex) && !a.path.length && !a.routed && !s.bat.includes(a.hex));

function cities(s: GameState,query: string,filter: CityFilter) {
  return `<h3>州城簿</h3><input class="city-search" type="search" aria-label="查找州城" placeholder="城名、地域或势力" value="${esc(query)}">
    <div class="roster-controls"><select id="city-filter" aria-label="筛选州城">${Object.entries(cityFilters).map(([id,name])=>
      `<option value="${id}" ${id===filter?'selected':''}>${name}</option>`).join('')}</select></div>
    <div id="city-results">${s.cities.map(c=>{
      const owner=s.owner[c.h], province=provinceOf(map.hexes[c.h],owner), side=sideName(owner);
      const level=cityRanks[cityRank(c)].name;
      return `<button class="card card--link" data-city="${esc(c.id)}" data-find="${esc(c.n+' '+province+' '+side)}" data-filters="${cityFilterTags(s,c)}">
      <span class="t">${owner==='sea'?esc(c.n):faction(c.n,owner)}<span>${level} · 城防 ${Number((cityFort(c)/B.cities.fortPointFactor).toFixed(1))}</span></span>
      <span class="card-summary">${esc(province)} · ${side}${c.siege>0?' · 被围':''}</span></button>`;
    }).join('')}</div><p id="city-empty" class="muted" hidden>没有符合条件的州城。</p>`;
}
export function filterCities(query: string,filter: CityFilter) {
  const rows=element('city-results').querySelectorAll<HTMLButtonElement>('button');
  const pattern=query.trim().split(/\s+/);
  let found=0;
  for (const row of rows) {
    row.hidden=!pattern.every(term=>row.dataset.find?.includes(term)) ||
      (filter!=='all' && !row.dataset.filters?.split(' ').includes(filter));
    if (!row.hidden) found++;
  }
  element('city-empty').hidden=found>0;
}
export type Tab = 'chao' | 'jiang' | 'jun' | 'cities';
export function renderLeft(s: GameState,sel: Selection,tab: Tab,ordered: ReadonlySet<number>,query: string,roster: RosterOptions,filter: CityFilter,
  courtPage:CourtPage='government') {
  element('tabs').innerHTML=[['chao','朝政'],['jiang','武将'],['jun','军队'],['cities','州城']].map(([id,name])=>
    `<button aria-pressed="${id===tab}" data-tab="${id}">${name}</button>`).join('');
  element('tabc').innerHTML=tab==='chao'?renderGovernmentPages(s,courtPage,()=>government(s)):
    tab==='jiang'?generalPanel(roster):tab==='jun'?forces(s,ordered):cities(s,query,filter);
  if (tab==='cities') filterCities(query,filter);
  if (tab==='jiang') renderGeneralResults(s,sel,roster);
}

function nearbyArmies(s: GameState,hex: number,selected: readonly number[]) {
  const others=s.armies.filter(a=>a.hex===hex && !selected.includes(a.id));
  if (!others.length) return '';
  return `<div class="site-roster"><h4>同格军队</h4>${others.map(a=>
    `<button class="card card--link" data-site-army="${a.id}"><span class="t">${faction(a.name,a.own)}
      <span>${Math.round(a.sol).toLocaleString()} 人</span></span></button>`).join('')}</div>`;
}

export function renderSelection(s: GameState,sel: Selection,readOnly=false,page: CityPage='overview') {
  const armies=selectedArmies(s,sel), id=sel.hex;
  let html='';
  for (const a of armies) {
    const h=map.hexes[a.hex], g=a.gen?s.generals[a.gen]:null, deputy=a.deputy?s.generals[a.deputy]:null;
    html+=`<h3>${faction(a.name,a.own)}</h3>`+stats([
      ['所属',SIDE[a.own].n],['兵员',Math.round(a.sol).toLocaleString()+' 人'],['精良',(a.q*100).toFixed(0)+'%'],
      ['士气',(a.mor*100).toFixed(0)+'%'+(a.routed>0?' · 溃退':'')],['主将',g?`${esc(g.n)}（攻${g.a} 守${g.d}）`+
        ((g.service?.woundedUntil ?? 0)>s.day?' · 养伤':g.service?.monitored?' · 有监军':''):'无'],
      ...(a.comp?[['副将',deputy?esc(deputy.n):'无'],['素质',soldierRank(a)]] as [string,string][]:[]),
      ['位置',esc(cityAt(s,a.hex)?.n ?? provinceOf(h,s.owner[a.hex]))+' · '+T[h.terrain].n],
      ['状态',s.bat.includes(a.hex)?'交战中':a.path.length?'行军，余'+a.path.length+'格':'驻扎'],
      ...(a.own==='ming'?[['月饷',f1(armyPayroll(s,a))+' 万两'] as [string,string]]:[]),
    ]);
    if (a.comp) html+='<h4>兵种构成</h4>'+compositionStats(a);
    if (a.surrendered) html+=note('新近归附，仍有复叛风险，暂缓合编。');
    if (s.supply) {
      const info=supplyOf(s,a);
      const source=info?.city?s.cities.find(c=>c.id===info.city):null;
      const sourceName=(info?.depotReceived?'京仓':'')+(source?(info?.depotReceived?' ＋ ':'')+esc(source.n):'');
      const status=info?.status==='short'?`<strong class="supply-short-text">断粮 · ${supplyReasons[info.reason!]}</strong>`:
        info?.status==='forage'?'就地取粮':info?.status==='edge'?'接近补给上限':'有补给';
      html+=`<h4>军粮</h4>`+(info?stats([
        ['周结状态',status], ['上次核查',dayLabel(s.supply.weekly!.day)],
        ['本周军粮',grainText(info.received)+' / '+grainText(info.need)],
        ...(sourceName?[['粮源与路线',sourceName+(info.cost===undefined?'':` · ${info.cost}/${info.range} 格`)],
          ['粮源余粮',grainText(info.remaining ?? 0)]] as [string,string][]:[]),
      ]):note('下次周结核查补给。'));
      if (!readOnly && (mayForage(s,a)||a.forages)) html+=`<button class="button--compact" data-a="forage"
        data-id="${a.id}" aria-pressed="${!!a.forages}">就地取粮</button>`;
    }
    if (a.own==='ming' && !readOnly) {
      const button=(type: string,label: string,condition=false)=>
        `<button class="button--compact${type==='cut'?' button--danger':''}" data-a="${type}" data-id="${a.id}" ${disabled(condition)}>${label}</button>`;
      html+='<div class="stance"><span>军令姿态</span><div class="row">'+Object.entries(stances).map(([id,stance])=>
        `<button data-stance="${id}" data-id="${a.id}" aria-pressed="${stanceOf(a)===id}" class="button--compact">${stance.name}</button>`).join('')+'</div></div>';
      html+='<div class="row">'+button('stop','停止')+button('cut','裁汰老弱')+
        button('split','分兵',a.sol<B.orders.splitMinimum)+button('merge','合并同格',!!a.surrendered ||
          !s.armies.some(b=>b.own==='ming'&&b.hex===a.hex&&b!==a) ||
          s.armies.some(b=>b.own==='ming'&&b.hex===a.hex&&b!==a&&b.surrendered))+'</div>';
    }
  }
  if (armies.length) {
    if (!readOnly) {
      const hex=armies[0].hex, city=cityAt(s,hex);
      if (city) html+=`<div class="row"><button class="button--compact button--quiet" data-site-city="${hex}">查看${esc(city.n)}城务</button></div>`;
      html+=nearbyArmies(s,hex,sel.armies)+note('点目标查验路线 · Esc 取消');
    }
  }
  else if (id>=0) {
    const h=map.hexes[id], c=cityAt(s,id), owner=s.owner[id], region=esc(provinceOf(h,owner));
    const entries: [string,string][]=[['地域',region],['地形',feature(id)],['控制',sideName(owner)]];
    if (h.prefecture) entries.push(['府州',esc(h.prefecture)]);
    if (h.pass) entries.push(['关隘',esc(h.pass)]);
    if (c) {
      if (c.development) entries.push(...cityOverviewStats(s,c),['城防',String(Number((cityFort(c)/B.cities.fortPointFactor).toFixed(1)))]);
      else entries.push(['城防',String(c.fort)],['税额',c.tax+' 万两/月']);
      entries.push(['围城',(c.siege*100).toFixed(0)+'%']);
    }
    entries.push(['防御','×'+(T[h.terrain].d+(h.river?B.combat.river:0)).toFixed(2)]);
    html=`<h3>${c?esc(c.n):region}</h3>`;
    const hasTabs=c?.development && !readOnly && owner==='ming';
    if (hasTabs) html+=renderCityTabs(page);
    if (hasTabs && page==='build') html+=renderConstruction(s,c);
    else if (hasTabs && page==='governor') html+=renderGovernance(s,c);
    else {
      html+=stats(entries);
      if (hasTabs) html+=renderCityOverview(s,c);
      if (!readOnly) html+=nearbyArmies(s,id,[]);
    }
  } else html=note('点选地图上的部队或城池查看详情。');
  element('sel').innerHTML=html;
}
export function renderHover(s: GameState,id: number) {
  const el=element('hover');
  el.hidden=id<0 || s.owner[id]===undefined;
  if (el.hidden) return;
  const h=map.hexes[id], c=cityAt(s,id), owner=s.owner[id];
  const here=s.armies.filter(a=>a.hex===id).map(a=>a.name+' '+(a.sol/1e4).toFixed(1)+'万');
  el.textContent=`${provinceOf(h,owner)} · ${feature(id)}${h.pass?' · '+h.pass:''}${owner!=='sea'?' · '+sideName(owner):''}${c?' ｜ '+c.n+' 城防'+c.fort:''}${here.length?' ｜ '+here.join('，'):''}`;
}
export type DispatchFilter = 'all'|'warning'|'weekly'|'city'|'supply'|'officer'|'court'|'diplomacy';
export function renderLog(s: GameState,filter: DispatchFilter) {
  for (const button of element('dispatch-filters').querySelectorAll<HTMLButtonElement>('button')) {
    button.setAttribute('aria-pressed',String(button.dataset.dispatch===filter));
  }
  const entries=s.log.filter(l=>filter==='all' || l.kind===filter ||
    (filter==='warning' && l.kind==='revolt') ||
    (filter==='city' && ['monthly','construction','promotion','revolt'].includes(l.kind)));
  element('log').innerHTML=entries.map(l=>
    `<div class="log-entry ${esc(l.c)}"><time datetime="${esc(l.d)}">${esc(l.d)}</time>${esc(displayGrainInText(l.m))}</div>`).join('') ||
    note(filter==='all'?'尚无邸报。':filter==='warning'?'尚无警讯。':filter==='weekly'?'尚无周报。':
      filter==='supply'?'尚无补给消息。':filter==='officer'?'尚无武将消息。':
        filter==='court'?'尚无廷议消息。':filter==='diplomacy'?'尚无四夷消息。':'尚无城务消息。');
}

const endings = {
  光复辽东:['光复辽东','沈阳、辽阳重归版图。陛下以中兴之主载入史册。'],
  熬过甲申:['国祚得延','甲申三月已过，京师犹在。大明熬过了历史上的死期。'],
  京师失陷:['煤山之恨','京师已破。社稷倾覆，陛下……'],
};
export function renderModal(s: GameState,intro: boolean) {
  const modal=element('modal'), zou=element('zou');
  if (!intro && !s.modal) { modal.classList.remove('show'); return; }
  zou.dataset.tone=s.why==='京师失陷'?'urgent':'paper';
  const option=(index: number,title: string,summary='')=>
    `<button class="button--option button--primary" data-o="${index}">${esc(title)}${summary?`<small>${esc(summary)}</small>`:''}</button>`;
  if (intro) zou.innerHTML=`<h2 id="zou-title">天启七年秋</h2><div class="d">公元1627年10月2日 · 紫禁城</div>
    <p>皇兄驾崩，陛下以信王入继大统，时年十七。辽东后金虎视，九边欠饷，关中大旱，阉党满朝。太仓所余不足百万两。</p>
    <ul><li>选军后点目标查验路线，再点一次下令。鼠标右键或拖军可直接拟令。<kbd>Shift</kbd> 可多选。</li>
    <li>敌我同格即开战，兵临无守军的敌城即自动围城。</li>
    <li>「案簿」处理朝政与任命，检索将士、州城。「军情」查看所选部队或城池，可募兵、裁汰、合并。</li>
    <li>指令先列入草案。按 Enter 或点「结束本周」提交，随后逐日结算。</li>
    <li>每月结算钱粮。太仓不足即欠饷，欠饷三月以上部队会哗变，边兵还会投入流寇。</li>
    <li>胜利条件为光复沈阳与辽阳，或撑到 1644 年 4 月 25 日京师犹在。京师陷落即败。</li></ul>
    <div class="opts">${option(0,'登基','进入规划阶段')}<button class="button--quiet" data-archive="open">读取旧卷</button></div>`;
  else if (s.over && s.why) {
    const [title,body]=endings[s.why];
    zou.innerHTML=`<h2 id="zou-title">${title}</h2><div class="d">${era(s)} · ${iso(s)}</div><p>${body}</p>
      <p>民心 ${s.minxin.toFixed(0)} · 稳定 ${s.wending.toFixed(0)} · 威望 ${s.weiwang.toFixed(0)} · 明军 ${(ming(s).reduce((sum,a)=>sum+a.sol,0)/1e4).toFixed(1)}万</p>
      <div class="opts">${option(0,'重新开始','从天启七年再来')}</div>`;
  }
  modal.classList.add('show');
  zou.querySelector('button')?.focus();
}
