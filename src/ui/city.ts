import { B } from '../sim/balance.ts';
import {
  buildings, buildingDetails, cityFocus, cityIsDisaster, cityIsUneasy, cityOrderBlock, cityProjects,
  cityPeaceTarget, cityRank, cityRanks, cityTax, garrisonCapacity, governorChoices, governorInfo, grainCapacity, priorities,
  recruitment, workDetails, workRate, type Building, type CityOrder, type Focus, type Priority, type Project,
} from '../sim/cityEconomy.ts';
import { type City, type GameState } from '../sim/state.ts';
import { esc } from './panels.ts';
import { grainAmount, grainText } from './grain.ts';
import { troopIds, troopTypes } from '../sim/troops.ts';
import { levyTargetLoss } from '../sim/politics.ts';

export type CityPage='overview'|'build'|'governor';
export type CityFilter='all'|'vacant'|'build'|'disaster'|'uneasy';
export const cityFilters: Record<CityFilter,string>={all:'全部城池',vacant:'无知府',build:'可营建',disaster:'受灾',uneasy:'安定低'};
export const cityTabs: Record<CityPage,string>={overview:'概况',build:'营建',governor:'知府'};
const fmt=(n:number)=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});
const buildingIds=Object.keys(buildings) as Building[];
export function cityFilterTags(s:GameState,c:City) {
  if (!c.development || s.owner[c.h]!=='ming') return '';
  return [
    !governorInfo(s,c)?'vacant':'',
    buildingIds.some(building=>!cityOrderBlock(s,{type:'build',city:c.id,building}))?'build':'',
    cityIsDisaster(s,c)?'disaster':'',
    cityIsUneasy(c)?'uneasy':'',
  ].join(' ');
}
export function orderButton(s:GameState,order:CityOrder,label:string,primary=false) {
  const reason=cityOrderBlock(s,order);
  return '<button class="button--compact'+(primary?' button--primary':'')+'" data-city-order="'+esc(JSON.stringify(order))+
    '" '+(reason?'disabled':'')+'>'+esc(label)+'</button>'+(reason?'<span class="city-reason">'+esc(reason)+'</span>':'');
}
export function cityOverviewStats(s:GameState,c:City): [string,string][] {
  const d=c.development!, rank=cityRank(c), governor=governorInfo(s,c);
  return [
    ['等级',cityRanks[rank].name],
    ['丁口',fmt(d.population)+' 人'],
    ['粮储',grainAmount(d.grain)+' / '+grainText(grainCapacity(c))],
    ['安定',fmt(d.peace)+' / '+B.limits.statMax+(cityIsDisaster(s,c)?' · 正在受灾':'')],
    ...(s.owner[c.h]==='ming' && levyTargetLoss(s)?[['安定目标',fmt(cityPeaceTarget(s,c))+' / '+B.limits.statMax]] as [string,string][]:[]),
    ['月税基础',fmt(cityTax(s,c))+' 万两'],
    ['建筑栏',d.buildings.length+' / '+B.cities.ranks[rank].slots],
    ['守军上限',garrisonCapacity(c)+' 部'],
    ['知府',governor?esc(governor.name):'空缺'],
    ['定位',d.focus?cityFocus[d.focus].name:'未设置'],
  ];
}
export function renderRecruit(s:GameState,c:City) {
  const offer=recruitment(s,c);
  const label='募兵 '+fmt(offer.recruits)+' 人（'+fmt(offer.silver)+' 万两）';
  if (s.military) {
    const offers=troopIds.filter(id=>troopTypes[id].recruit).map(id=>({id,...recruitment(s,c,id)}));
    const row=({id,recruits,silver,payroll,blocked}:typeof offers[number])=>
      `<div class="recruit-option"><button class="button--compact${id==='regular'?' button--primary':''}"
        data-a="recruit" data-troop="${id}" ${blocked?'disabled':''}>募${troopTypes[id].name}</button>
        <span class="${blocked?'city-reason':'muted'}">${blocked?esc(blocked):fmt(recruits)+' 人 · '+fmt(silver)+' 万两'+
          (s.military?.rebalanced?' · 月饷 +'+fmt(payroll)+' 万两':'')}</span></div>`;
    const other=offers.filter(item=>item.id!=='regular' && item.blocked);
    return '<h4>募兵</h4>'+
      (c.development?.buildings.includes('garrisonOffice')?'<p class="muted">可募卫所军户 '+fmt(c.development.households ?? 0)+'</p>':'')+
      '<div class="recruit-list">'+offers.filter(item=>!other.includes(item)).map(row).join('')+'</div>'+
      (other.length?'<details><summary>查看其他兵种</summary><div class="recruit-list">'+other.map(row).join('')+'</div></details>':'');
  }
  return '<div class="row"><button class="button--primary" data-a="recruit" '+(offer.blocked?'disabled':'')+'>'+
    label+'</button>'+(offer.blocked?'<span class="city-reason">'+offer.blocked+'</span>':'')+'</div>';
}

export function renderCityTabs(page:CityPage) {
  return '<nav class="row city-pages" aria-label="城务分页">'+Object.entries(cityTabs).map(([id,label])=>
    '<button class="button--compact" data-city-page="'+id+'" aria-pressed="'+(page===id)+'">'+label+'</button>').join('')+'</nav>';
}
export function renderCityOverview(s:GameState,c:City) {
  if (s.owner[c.h]!=='ming') return '';
  const next=cityRanks[cityRank(c)].next;
  return renderRecruit(s,c)+'<div class="row city-action">'+(next?
    orderButton(s,{type:'cityUpgrade',city:c.id},'升为'+cityRanks[next].name):'')+
    (cityIsDisaster(s,c)||cityIsUneasy(c)?orderButton(s,{type:'cityRelief',city:c.id},
      '赈济（'+fmt(B.cities.peace.reliefSilver)+' 万两）'):'')+'</div>';
}
export function renderConstruction(s:GameState,c:City) {
  const d=c.development!, work=d.work;
  const title=work?(work.type==='building'?buildings[work.id].name:cityProjects[work.id].name):'';
  const running=work?'<div class="card"><div class="t">'+title+'<span class="tag">营建中</span></div>'+
    '<p>进度 '+fmt(work.progress)+' / '+workDetails(work).weeks+'。'+(c.siege?'围城期间暂停。':
      '每周推进 '+fmt(workRate(s,c))+'，预计还需 '+Math.max(1,Math.ceil((workDetails(work).weeks-work.progress)/workRate(s,c)))+' 周。')+'</p></div>':
    '<p class="muted">当前没有营建。</p>';
  return '<h4>营建进度</h4>'+running+'<h4>建筑</h4>'+buildingIds.map(id=>{
    const spec=buildings[id], numbers=buildingDetails(id), done=d.buildings.includes(id);
    return '<div class="card"><div class="t">'+spec.name+(done?'<span class="tag">已建成</span>':'')+'</div><p>'+
      spec.description+'</p>'+(done?'':'<p>'+numbers.silver+' 万两 · '+numbers.weeks+' 周</p><div class="row city-action">'+
        orderButton(s,{type:'build',city:c.id,building:id},'营建'+spec.name)+'</div>')+'</div>';
  }).join('')+((d.rank==='fu'||d.rank==='jing')?'<h4>城池定位</h4><p class="muted">'+
    (d.focusNext?'正在更改为'+cityFocus[d.focusNext.id].name+'。':'当前定位为'+(d.focus?cityFocus[d.focus].name:'未设置')+'。')+
    ' 更改需 '+B.cities.focus.silver+' 万两，'+B.cities.focus.weeks+' 周生效。</p>'+
    (Object.keys(cityFocus) as Focus[]).map(id=>{
      const focus=cityFocus[id];
      return '<div class="row city-action">'+orderButton(s,{type:'cityFocus',city:c.id,focus:id},'设为'+focus.name)+
        '<span class="city-reason">'+focus.description+'</span></div>';
    }).join(''):'')+
    (Object.keys(cityProjects) as Project[]).filter(id=>cityProjects[id].sites.includes(c.id)).map(id=>{
      const p=cityProjects[id], n=B.cities.projects[id];
      return '<div class="card"><div class="t">'+p.name+'</div><p>'+p.description+'</p><p>'+n.silver+
        ' 万两 · '+n.weeks+' 周</p><div class="row city-action">'+
        orderButton(s,{type:'project',city:c.id,project:id},'开工'+p.name)+'</div></div>';
    }).join('');
}

export function renderGovernance(s:GameState,c:City) {
  const d=c.development!, g=governorInfo(s,c);
  const choices=governorChoices(s,c).filter(candidate=>candidate.id!==d.governor?.id);
  const appointments=choices.length?'<div class="row governor-appointment"><select id="city-governor" aria-label="选择知府">'+
    choices.map(candidate=>'<option value="'+esc(candidate.id)+'">'+esc(candidate.name)+' · 政 '+fmt(candidate.politics)+
      (candidate.military?' · 武将':'')+'</option>').join('')+'</select><button class="button--compact" data-city-appoint '+
      (s.owner[c.h]!=='ming'||c.siege?'disabled':'')+'>任命知府</button></div>':'<p class="muted">目前没有可任命的人。</p>';
  return '<h4>本城知府</h4>'+(g?'<div class="card"><div class="t">'+esc(g.name)+'<span class="tag">'+(d.governor?.military?'武将兼任':'在任')+
    '</span></div><p>政 '+fmt(g.politics)+' · 经验 '+fmt(g.xp)+' / '+B.cities.governor.experience.level+'</p>'+
    '<div class="row city-action">'+orderButton(s,{type:'governor',city:c.id,person:null},'解除任命')+'</div></div>':
    '<p class="muted">目前没有知府。'+(d.rank==='fu'?'府城在空缺期间减产。':'')+'</p>')+
    appointments+'<h4>委政</h4><p class="muted">'+(d.priority?'当前方针为「'+priorities[d.priority].name+'」。':'目前由玩家安排营建。')+
    ' 知府只会安排本城符合条件且付得起的工程。</p><div class="row city-action">'+
    (Object.keys(priorities) as Priority[]).filter(priority=>priority!==d.priority)
      .map(priority=>orderButton(s,{type:'delegate',city:c.id,priority},'委政 · '+priorities[priority].name)).join('')+
    (d.priority?orderButton(s,{type:'delegate',city:c.id,priority:null},'收回委政'):'')+'</div>';
}
