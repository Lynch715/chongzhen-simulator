import './ui/style.css';
import { encodeSave, listSaves, loadGame, migrateSave, saveGame, type SaveSlot, type SaveSummaries } from './save.ts';
import { createMapRenderer, type Selection } from './render/map.ts';
import { createOverview } from './render/overview.ts';
import { autoAdvance, type AutoStop } from './sim/autoAdvance.ts';
import { B } from './sim/balance.ts';
import { dayLabel } from './sim/turnReport.ts';
import { map, provinceOf } from './sim/map.ts';
import { governorChoices, type CityOrder } from './sim/cityEconomy.ts';
import { armyById, cityAt, cityById, iso } from './sim/state.ts';
import { stances, type Stance } from './sim/stances.ts';
import { acknowledgeInterrupt, beginTurn, closeReport, commandPreview, finishPlayback, editCommands, newTurnGame, replayHistoryTurn, resolveTurn, reviewLetter, type TurnGame } from './sim/turns.ts';
import { bindMapInput } from './ui/input.ts';
import { element, esc, filterCities, renderGeneralResults, renderHover, renderLeft, renderLegend, renderLog, renderSelection, renderTop, waitingArmies, type DispatchFilter, type Tab } from './ui/panels.ts';
import { planCommand, planMarch } from './ui/march.ts';
import { renderArchive } from './ui/archive.ts';
import { initialRoster, rosterOrders, rosterStatuses } from './ui/roster.ts';
import { needsWeekConfirmation, readWeekConfirmation, unorderedArmies, writeWeekConfirmation } from './ui/weekConfirmation.ts';
import { cityFilters, cityTabs, type CityFilter, type CityPage } from './ui/city.ts';
import { officerActions, type OfficerAction } from './sim/officers.ts';
import { troopTypes, type Troop } from './sim/troops.ts';
import { motions } from './sim/court.ts';
import { foreignActions, peaceTerms, type ForeignAction } from './sim/diplomacy.ts';
import type { MotionId, PeaceTerms } from './sim/politics.ts';
import { courtPages, type CourtPage } from './ui/politics.ts';
import { renderPlayback, renderDraft, renderHistoryPicker, renderReportMap, renderTurnBar, renderTurnModal } from './ui/turns.ts';

const initialSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
const target=(event: Event,selector: string)=>event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
const autoReasons: Record<AutoStop,string> = {
  letters:'有待批奏折',battle:'发生交战',invasion:'敌军进入明朝地盘',arrears:'出现欠饷',
  interrupt:'收到紧急奏折',limit:'达到连推上限',unavailable:'当前指令无法提交',
};

async function start() {
  let game=newTurnGame(initialSeed());
  let draft=commandPreview(game.state,game.pendingCommands);
  const view=await createMapRenderer(element('map'));
  const overviewCanvas=element('overview-canvas') as HTMLCanvasElement;
  const overview=createOverview(overviewCanvas), overviewPanel=overviewCanvas.closest('details')!;
  const archiveFile=element('archive-file') as HTMLInputElement;
  const sel: Selection={armies:[],hex:-1};
  let intro=true, inbox=false, hover=-1, tab: Tab='chao', drawDirty=true, storageBusy=false, notice='';
  let modalKey='', historyPicker=false, historyPlayback: TurnGame | null=null;
  let reportView: {index: number; hex: number; camera: typeof view.camera; scrollTop: number; link: string} | null=null;
  let archive: 'closed'|'files'|'restart'|'settings'='closed', archiveMessage='', cityQuery='';
  let slots: SaveSummaries | null=null, archiveRequest=0, autoSaveError='';
  const roster={...initialRoster};
  let dispatch: DispatchFilter='all';
  let cityPage: CityPage='overview', lastCity=-1, cityFilter: CityFilter='all';
  let courtPage:CourtPage='government';
  let preview: ReturnType<typeof planMarch>=null;
  const noSelection: Selection={armies:[],hex:-1};
  let replayTime=0, replayLast: number | null=null, replaySpeed=1, shownDay=-1;
  let ordered=new Set<number>(), draftMoves=new Set<number>();
  let confirmWeek=readWeekConfirmation(), warningTimer=0;
  let weekWarning: {game: TurnGame; commands: TurnGame['pendingCommands']; pressedAt: number; ids: Set<number>} | null=null;
  const blocked=()=>intro || inbox || archive!=='closed' || historyPicker || historyPlayback!==null || game.phase!=='planning' || storageBusy;
  const playState=()=>historyPlayback ?? game;
  const reportFrame=()=>reportView ? playState().chronicle?.frames[reportView.index] : undefined;
  const setHover=(id: number)=>{
    if (hover!==id) {
      hover=id;
      const shown=playState();
      const frameIndex=Math.floor(replayTime/B.turns.replayDayMs)+1;
      const frame=reportFrame() ?? (shown.phase==='replay' ? shown.chronicle?.frames[frameIndex] : undefined);
      const state=historyPlayback?.state ?? draft.state;
      renderHover(frame?{...state,...frame}:state,id);
    }
    drawDirty=true;
  };
  function paint() {
    const focused=document.activeElement;
    const focusSelector=focused instanceof HTMLButtonElement && element('app').contains(focused)
      ? focused.id ? `#${CSS.escape(focused.id)}` :
        [...focused.attributes].filter(attribute=>attribute.name.startsWith('data-'))
          .map(attribute=>`[${attribute.name}="${CSS.escape(attribute.value)}"]`).join('')
      : '';
    draft=commandPreview(game.state,game.pendingCommands);
    preview=null;
    ordered=new Set(game.pendingCommands.flatMap(c=>'armyId' in c?[c.armyId]:'armyIds' in c?c.armyIds:[]));
    draftMoves=new Set(game.pendingCommands.flatMap(c=>c.type==='move'?[c.armyId]:c.type==='moveGroup'?c.armyIds:[]));
    sel.armies=sel.armies.filter(id=>armyById(draft.state,id));
    const shown=playState(), historical=historyPlayback!==null;
    const base=historical?shown.state:draft.state, frame=reportFrame();
    const display=frame?{...base,...frame}:base;
    const selection=reportView?{armies:[],hex:reportView.hex}:historical?noSelection:sel;
    renderTop(shown.state);
    (element('archive-open') as HTMLButtonElement).disabled=blocked();
    renderTurnBar(game,blocked(),draft.rejected.length>0);
    if (weekWarning && (blocked() || weekWarning.game!==game || weekWarning.commands!==game.pendingCommands)) dismissWeekWarning();
    updateWeekWarning();
    renderDraft(game,draft.state,draft.rejected,notice,blocked());
    renderLeft(display,selection,tab,historical?new Set():ordered,cityQuery,roster,cityFilter,courtPage);
    if (selection.hex!==lastCity) { lastCity=selection.hex; cityPage='overview'; }
    renderSelection(display,selection,!!reportView,cityPage); renderLog(shown.state,dispatch); renderHover(display,hover);
    renderMarch();
    const key=JSON.stringify([historyPicker,historical,shown.turn,intro,shown.phase,inbox,shown.eventQueue[0],shown.interrupts[0],
      !!reportView,archive,archive!=='closed'&&[archiveMessage,storageBusy,slots,confirmWeek]]);
    if (key!==modalKey) {
      if (reportView) element('modal').classList.remove('show');
      else if (archive!=='closed') renderArchive(archive,iso(game.state),intro,storageBusy,slots,archiveMessage,confirmWeek);
      else if (historyPicker) renderHistoryPicker(game);
      else renderTurnModal(shown,intro,inbox,historical);
      modalKey=key;
    }
    if (reportView) renderReportMap(shown,reportView.index);
    else renderPlayback(shown,replaySpeed,historical);
    const app=element('app'), wasModalOpen=app.inert;
    app.inert=element('modal').classList.contains('show');
    if (!app.inert && (wasModalOpen || (focusSelector && !focused?.isConnected))) {
      const next=app.querySelector<HTMLButtonElement>(wasModalOpen?'#end-turn':`button${focusSelector}`);
      (next && !next.disabled && next.getClientRects().length ? next : view.canvas).focus({preventScroll:true});
    }
    shownDay=-1;
    drawDirty=true;
  }
  function setPanel(name: 'map'|'left'|'right'|'dispatch') {
    element('app').dataset.panel=name;
    for (const button of element('mobile-nav').querySelectorAll<HTMLButtonElement>('button')) {
      button.setAttribute('aria-pressed',String(button.dataset.panel===name));
    }
  }
  function renderMarch() {
    const details=element('map-selection'), panel=element('march-preview');
    details.hidden=blocked() || !!preview || (sel.hex<0 && !sel.armies.length);
    details.innerHTML=details.hidden?'':'<button class="button--compact">所选军情</button>';
    panel.hidden=!preview;
    if (!preview) {
      panel.replaceChildren();
      return;
    }
    const destination=cityAt(draft.state,preview.target)?.n ?? provinceOf(map.hexes[preview.target],draft.state.owner[preview.target]);
    panel.innerHTML=`<b>拟赴${esc(destination)}</b><p class="muted">共 ${preview.armies.length} 部。青色虚线为查验路线，确认后列入本周军令。</p>
      <div class="row"><button class="button--quiet" data-march="cancel">取消</button><button class="button--primary" data-march="confirm">拟定军令</button></div>`;
  }
  async function openArchive() {
    const request=++archiveRequest;
    archive='files'; archiveMessage=autoSaveError; slots=null; paint();
    try {
      const available=await listSaves();
      if (request===archiveRequest) slots=available;
    } catch (error) {
      if (request===archiveRequest) {
        archiveMessage=error instanceof Error?error.message:'存档库暂不可用。';
        slots={manual:null,auto:null};
      }
    }
    if (request===archiveRequest && archive==='files') paint();
  }
  function exportArchive() {
    const file=new Blob([JSON.stringify(encodeSave(game))],{type:'application/json'});
    const url=URL.createObjectURL(file);
    const link=document.createElement('a');
    link.href=url; link.download=`崇祯模拟-${iso(game.state)}.json`;
    document.body.appendChild(link);
    link.click(); link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function leaveHistory() {
    historyPicker=false; historyPlayback=null; hover=-1;
    paint();
  }
  function openHistory() {
    if (!game.history.some(t=>t.completed)) return;
    historyPicker=true;
    paint();
  }
  function playHistory(readOnly: boolean) {
    const index=Number((element('history-index') as HTMLSelectElement).value);
    try {
      historyPlayback=replayHistoryTurn(game,index);
      if (readOnly) finishPlayback(historyPlayback);
      replayTime=0; replayLast=null; hover=-1;
      setPanel('map');
    } catch (error) {
      notice=error instanceof Error?error.message:'战史回放失败。';
    }
    historyPicker=false;
    paint();
  }
  function inspectReport(day: number,hex: number) {
    const shown=playState();
    if (shown.phase!=='report') return;
    const index=shown.chronicle?.frames.findIndex(frame=>frame.day===day) ?? -1;
    if (index<0) return;
    const link=`[data-review-day="${day}"]`+(hex<0?':not([data-review-hex])':`[data-review-hex="${hex}"]`);
    reportView={index,hex,camera:{...view.camera},scrollTop:element('zou').scrollTop,link};
    if (map.hexes[hex]) view.center(hex,Math.max(view.camera.z,85));
    hover=-1; setPanel('map'); paint();
    element('playback').querySelector<HTMLElement>('[data-return-report]')?.focus({preventScroll:true});
  }
  function leaveReportMap() {
    if (!reportView) return;
    const {camera,scrollTop,link}=reportView;
    Object.assign(view.camera,camera);
    reportView=null; hover=-1; setPanel('map'); paint();
    const report=element('zou');
    report.querySelector<HTMLElement>(link)?.focus({preventScroll:true});
    report.scrollTop=scrollTop;
  }
  function centerOpening(offset: boolean) {
    view.center(cityById(game.state,'jingshi').h,element('map').clientWidth>700?72:55);
    if (offset) view.camera.x+=1.2;
  }
  function restart() {
    game=newTurnGame(initialSeed()); intro=true; inbox=false; notice=''; archive='closed';
    sel.armies=[]; sel.hex=-1; hover=-1; modalKey='';
    setPanel('map');
    centerOpening(false); paint();
  }
  async function storage(action: 'save' | SaveSlot | File) {
    archiveRequest++;
    storageBusy=true; paint();
    try {
      if (action==='save') {
        await saveGame(game);
        slots=await listSaves();
        archiveMessage='手动案卷已保存。';
      }
      else {
        game=typeof action==='string' ? await loadGame(action) : migrateSave(JSON.parse(await action.text()));
        archive='closed'; intro=false;
        replayTime=0; replayLast=null;
        if (game.phase==='resolving') resolveTurn(game);
        inbox=game.phase==='planning' && game.eventQueue.length>0;
        hover=-1; sel.armies=[]; sel.hex=-1; modalKey='';
        notice='已读档。';
        setPanel('map');
      }
    } catch (error) { archiveMessage=error instanceof SyntaxError?'案卷须为有效的 JSON 文件。':
      error instanceof Error?error.message:'存档操作失败。'; }
    finally { storageBusy=false; paint(); }
  }
  const focusArmy=(id: number)=>{
    const a=armyById(draft.state,id);
    if (!a) return;
    view.center(a.hex,Math.max(view.camera.z,80));
    sel.armies=[id]; sel.hex=-1;
    setPanel('map');
  };
  function move(id: number) {
    if (blocked() || id<0) return;
    const planned=preview?.target===id?preview:planMarch(game,sel.armies,id);
    if (planned) editCommands(game,planned.commands);
    notice=planned?'':sel.armies.length?'此处无法抵达。':'';
    paint();
    if (!planned && sel.armies.length) showMarchFailure();
  }
  function showMarchFailure() {
    const panel=element('march-preview');
    element('map-selection').hidden=true;
    panel.hidden=false;
    panel.innerHTML='<p class="muted" role="status">所选部队无法抵达此格。</p>';
  }
  function previewMove(id: number) {
    if (preview?.target===id) { move(id); return; }
    preview=id<0?null:planMarch(game,sel.armies,id);
    if (!preview && id>=0) showMarchFailure();
    else renderMarch();
    drawDirty=true;
  }
  function afterSettlement() {
    if (game.phase==='replay') { replayTime=0; replayLast=null; }
    inbox=game.phase==='planning' && game.eventQueue.length>0;
    setPanel('map');
    paint();
  }
  function settle() {
    resolveTurn(game);
    afterSettlement();
  }
  function autoTurn() {
    if (blocked()) return;
    const result=autoAdvance(game);
    const count=result.advanced?`连推 ${result.advanced} 周后`:'';
    notice=`${count}已停 · ${autoReasons[result.reason]}`;
    afterSettlement();
  }
  function endTurn() {
    if (blocked() || game.eventQueue.length || draft.rejected.length) return;
    const now=performance.now(), unissued=unorderedArmies(draft.state,ordered);
    if (needsWeekConfirmation(confirmWeek,unissued,now,weekWarning?.pressedAt)) {
      dismissWeekWarning();
      weekWarning={game,commands:game.pendingCommands,pressedAt:now,ids:new Set(unissued)};
      warningTimer=window.setTimeout(dismissWeekWarning,B.turns.confirmMs);
      updateWeekWarning();
      return;
    }
    dismissWeekWarning();
    if (!beginTurn(game)) return;
    notice=''; settle();
  }
  function updateWeekWarning() {
    element('week-notice').textContent=weekWarning?`尚有 ${weekWarning.ids.size} 部未下令，三秒内再按一次可结束本周。`:'';
    drawDirty=true;
  }
  function dismissWeekWarning() {
    clearTimeout(warningTimer);
    weekWarning=null;
    updateWeekWarning();
  }
  bindMapInput(view,sel,()=>draft.state,paint,setHover,move,previewMove,blocked);
  element('archive-open').addEventListener('click',()=>{
    if (!blocked()) void openArchive();
  });
  archiveFile.addEventListener('change',()=>{
    const file=archiveFile.files?.[0];
    archiveFile.value='';
    if (file && !storageBusy && archive==='files') void storage(file);
  });
  element('mobile-nav').addEventListener('click',e=>{
    const panel=target(e,'button')?.dataset.panel;
    if (panel==='map' || panel==='left' || panel==='right' || panel==='dispatch') setPanel(panel);
  });
  element('map-selection').addEventListener('click',()=>setPanel('right'));
  element('dispatch-filters').addEventListener('click',e=>{
    const filter=target(e,'button')?.dataset.dispatch;
    if (filter==='all' || filter==='warning' || filter==='weekly' || filter==='city' || filter==='supply' ||
        filter==='officer' || filter==='court' || filter==='diplomacy') {
      dispatch=filter; renderLog(playState().state,dispatch);
    }
  });
  element('march-preview').addEventListener('click',e=>{
    const action=target(e,'button')?.dataset.march;
    if (action==='confirm' && preview) move(preview.target);
    if (action==='cancel') { preview=null; renderMarch(); drawDirty=true; }
  });
  overviewPanel.addEventListener('toggle',()=>{drawDirty=true;});
  overviewCanvas.addEventListener('click',e=>{
    [view.camera.x,view.camera.y]=overview.point(e); setHover(-1);
  });
  element('fit-map').addEventListener('click',()=>{view.fit(); overviewPanel.open=false; setHover(-1);});
  element('borders').addEventListener('click',e=>{
    const button=e.currentTarget as HTMLButtonElement, show=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(show));
    view.showControl(show); drawDirty=true;
  });
  element('supply-layer').addEventListener('click',e=>{
    const button=e.currentTarget as HTMLButtonElement, show=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(show));
    element('supply-key').hidden=!show;
    view.showSupply(show); drawDirty=true;
  });
  element('turnbar').addEventListener('click',e=>{
    if (target(e,'#end-turn')) endTurn();
    if (target(e,'#auto-turn')) autoTurn();
    if (target(e,'#history-turn') && !blocked()) openHistory();
    if (target(e,'#inbox') && !blocked() && game.eventQueue.length) { inbox=true; paint(); }
  });
  element('orders').addEventListener('click',e=>{
    const button=target(e,'button');
    if (!button || blocked()) return;
    const list=game.pendingCommands.slice();
    if (button.dataset.remove!==undefined) list.splice(Number(button.dataset.remove),1);
    if (button.dataset.up!==undefined) {
      const i=Number(button.dataset.up);
      if (i>0) [list[i-1],list[i]]=[list[i],list[i-1]];
    }
    editCommands(game,list); notice=''; paint();
  });
  element('left').addEventListener('click',e=>{
    const b=target(e,'button,[data-goto]');
    if (!b || blocked()) return;
    const {tab: next,cab,dec,gen,deputy,goto,city,officer,officerAction}=b.dataset;
    const {courtPage:page,motion:issue,subject,terms,foreign,targetArmy}=b.dataset;
    if (next) tab=next as Tab;
    if (page && Object.hasOwn(courtPages,page)) courtPage=page as CourtPage;
    if (issue && Object.hasOwn(motions,issue)) planCommand(game,{type:'motion',
      motion:{issue:issue as MotionId,...(subject?{subject}:{}),...(terms && Object.hasOwn(peaceTerms,terms)?{terms:terms as PeaceTerms}:{})},
      ...(b.dataset.force?{force:true}:{})});
    if (foreign && Object.hasOwn(foreignActions,foreign)) planCommand(game,{type:'foreign',action:foreign as ForeignAction,
      ...(targetArmy===undefined?{}:{targetArmy:Number(targetArmy)})});
    if (b.hasAttribute('data-officer-motion')) {
      const officer=(element('court-officer') as HTMLSelectElement).value;
      planCommand(game,{type:'motion',motion:{issue:'discipline',subject:officer}});
    }
    if (cab) planCommand(game,{type:'cabinet',id:cab});
    if (dec) planCommand(game,{type:'decree',id:dec});
    if (gen || deputy) {
      const id=sel.armies.find(id=>armyById(draft.state,id)?.own==='ming');
      if (id!==undefined) planCommand(game,{type:deputy?'deputy':'assign',armyId:id,general:(gen ?? deputy)!});
    }
    if (officer && officerAction && Object.hasOwn(officerActions,officerAction))
      planCommand(game,{type:'officer',general:officer,action:officerAction as OfficerAction});
    if (goto) focusArmy(Number(goto));
    if (city) {
      const c=cityById(draft.state,city);
      sel.armies=[]; sel.hex=c.h;
      view.center(c.h,Math.max(view.camera.z,80));
      setPanel('map');
    }
    if (b.hasAttribute('data-waiting')) {
      const list=waitingArmies(draft.state,ordered), current=list.findIndex(a=>a.id===sel.armies[0]);
      if (list.length) focusArmy(list[(current+1)%list.length].id);
    }
    notice=''; paint();
  });
  element('tabc').addEventListener('input',e=>{
    if (!(e.target instanceof HTMLInputElement)) return;
    if (e.target.id==='general-search') {
      roster.query=e.target.value; renderGeneralResults(draft.state,sel,roster);
    } else if (e.target.matches('.city-search')) {
      cityQuery=e.target.value; filterCities(cityQuery,cityFilter);
    }
  });
  element('tabc').addEventListener('change',e=>{
    if (!(e.target instanceof HTMLSelectElement)) return;
    const {id,value}=e.target;
    if (id==='city-filter' && Object.hasOwn(cityFilters,value)) {
      cityFilter=value as CityFilter; filterCities(cityQuery,cityFilter); return;
    }
    if (id==='general-status' && rosterStatuses.some(([key])=>key===value)) roster.status=value as typeof roster.status;
    else if (id==='general-order' && rosterOrders.some(([key])=>key===value)) roster.order=value as typeof roster.order;
    else return;
    renderGeneralResults(draft.state,sel,roster);
  });
  element('sel').addEventListener('click',e=>{
    const b=target(e,'button');
    if (!b || blocked()) return;
    if (b.dataset.cityPage && Object.hasOwn(cityTabs,b.dataset.cityPage)) {
      cityPage=b.dataset.cityPage as CityPage; paint(); return;
    }
    if (b.dataset.cityOrder) {
      planCommand(game,JSON.parse(b.dataset.cityOrder) as CityOrder); paint(); return;
    }
    if (b.hasAttribute('data-city-appoint')) {
      const c=cityAt(draft.state,sel.hex);
      const choice=(element('city-governor') as HTMLSelectElement).value;
      const person=c && governorChoices(draft.state,c).find(candidate=>candidate.id===choice);
      if (c && person) planCommand(game,{type:'governor',city:c.id,person:{id:person.id,military:person.military}});
      paint(); return;
    }
    const {a:action,stance,id:armyId}=b.dataset, id=Number(armyId);
    if (b.dataset.siteCity!==undefined) {
      sel.armies=[]; sel.hex=Number(b.dataset.siteCity);
    }
    if (b.dataset.siteArmy!==undefined) {
      sel.armies=[Number(b.dataset.siteArmy)]; sel.hex=-1;
    }
    if (stance && Object.hasOwn(stances,stance)) planCommand(game,{type:'stance',armyId:id,stance:stance as Stance});
    if (action==='forage') planCommand(game,{type:'forage',armyId:id,enabled:b.getAttribute('aria-pressed')!=='true'});
    if (action==='recruit') {
      const troop=b.dataset.troop as Troop|undefined;
      if (!troop || Object.hasOwn(troopTypes,troop)) planCommand(game,{type:'recruit',targetHex:sel.hex,troop});
    }
    if (action==='stop' || action==='cut' || action==='split' || action==='merge') {
      if (planCommand(game,{type:action,armyId:id})) {
        const created=game.pendingCommands.at(-1)?.draftArmyId;
        if (action==='split' && created!==undefined) sel.armies=[id,created];
        if (action==='merge') sel.armies=[id];
      }
    }
    notice=''; paint();
  });
  element('zou').addEventListener('click',e=>{
    const b=target(e,'button');
    if (!b) return;
    const action=b.dataset.archive;
    if (action) {
      if (storageBusy) return;
      if (action==='open') void openArchive();
      if (action==='close') { archiveRequest++; archive='closed'; setPanel('map'); paint(); }
      if (action==='save' || action==='manual' || action==='auto') void storage(action);
      if (action==='export') exportArchive();
      if (action==='import') archiveFile.click();
      if (action==='settings') { archive='settings'; paint(); }
      if (action==='back') { archive='files'; paint(); }
      if (action==='restart') { archive='restart'; paint(); }
      if (action==='start') restart();
      return;
    }
    if (b.dataset.reviewDay!==undefined) inspectReport(Number(b.dataset.reviewDay),Number(b.dataset.reviewHex ?? -1));
    else if (b.hasAttribute('data-history-open')) openHistory();
    else if (b.hasAttribute('data-history-exit')) leaveHistory();
    else if (b.hasAttribute('data-history-play') && historyPicker) playHistory(false);
    else if (b.hasAttribute('data-history-read') && historyPicker) playHistory(true);
    else if (b.hasAttribute('data-report') && closeReport(game)) {
      if (!game.state.over) {
        void saveGame(game,'auto').then(()=>{ autoSaveError=''; })
          .catch(()=>{ autoSaveError='本周自动案卷未能保存，上次已存案卷仍保留。'; });
      }
      inbox=game.phase==='planning' && game.eventQueue.length>0;
      paint();
    } else if (b.hasAttribute('data-defer')) { inbox=false; paint(); }
    else if (intro && b.hasAttribute('data-o')) { intro=false; paint(); }
    else if (game.phase==='finished' && b.hasAttribute('data-o')) restart();
    else if (b.hasAttribute('data-ack') && acknowledgeInterrupt(game)) settle();
    else if (b.dataset.review!==undefined && reviewLetter(game,Number(b.dataset.review))) {
      inbox=game.eventQueue.length>0; paint();
    }
  });
  element('zou').addEventListener('change',e=>{
    const filterIds=['report-supply-only','report-officers-only','report-politics-only'];
    if (e.target instanceof HTMLInputElement && filterIds.includes(e.target.id)) {
      if (e.target.checked) for(const id of filterIds) {
        const other=document.getElementById(id);
        if (other instanceof HTMLInputElement && other!==e.target) other.checked=false;
      }
      return;
    }
    if (e.target instanceof HTMLSelectElement && e.target.id==='report-city-filter') {
      const filter=e.target.value;
      for (const row of element('zou').querySelectorAll<HTMLElement>('[data-city-news]')) {
        row.hidden=filter!=='all' && row.dataset.cityNews!==filter;
      }
      return;
    }
    if (!(e.target instanceof HTMLInputElement) || e.target.id!=='confirm-week') return;
    confirmWeek=e.target.checked;
    writeWeekConfirmation(confirmWeek);
    dismissWeekWarning();
  });
  element('playback').addEventListener('click',e=>{
    const b=target(e,'button');
    const shown=playState();
    if (!b) return;
    if (reportView) {
      if (b.hasAttribute('data-return-report')) leaveReportMap();
      else if (b.dataset.reportStep) {
        const index=reportView.index+Number(b.dataset.reportStep);
        if (!shown.chronicle?.frames[index]) return;
        reportView.index=index; paint();
      }
      return;
    }
    if (shown.phase!=='replay') return;
    if (b.hasAttribute('data-history-exit')) { leaveHistory(); return; }
    if (b.hasAttribute('data-skip')) { finishPlayback(shown); paint(); }
    if (b.dataset.rate) {
      replaySpeed=Number(b.dataset.rate);
      renderPlayback(shown,replaySpeed,historyPlayback!==null); shownDay=-1;
      element('playback').querySelector<HTMLButtonElement>(`[data-rate="${replaySpeed}"]`)?.focus({preventScroll:true});
    }
  });
  addEventListener('keydown',e=>{
    if (e.key==='Enter' && e.repeat) { e.preventDefault(); return; }
    if (e.key==='Escape' && reportView) { leaveReportMap(); return; }
    if (blocked() || target(e,'input,textarea,select,[contenteditable]')) return;
    if (e.key==='Enter' && !target(e,'button,summary,a')) { e.preventDefault(); endTurn(); }
    if (e.key==='Escape') {
      if (!preview) { sel.armies=[]; sel.hex=-1; }
      paint();
    }
  });
  const observer=new ResizeObserver(()=>{ view.resize(); drawDirty=true; });
  observer.observe(element('map'));
  void document.fonts.ready.then(()=>{ view.refreshLabels(); drawDirty=true; });
  function frame(time: number) {
    const shown=playState(), s=historyPlayback?.state ?? draft.state;
    if (shown.phase==='replay') {
      const frames=shown.chronicle!.frames;
      if (replayLast!==null) replayTime+=Math.min(time-replayLast,100)*replaySpeed;
      replayLast=time;
      const step=replayTime/B.turns.replayDayMs, previous=frames[Math.floor(step)];
      const current=frames[Math.floor(step)+1];
      if (!current) { finishPlayback(shown); paint(); }
      else {
        if (shownDay!==current.day) {
          element('playing-date').textContent=dayLabel(current.day);
          shownDay=current.day;
        }
        const frameState={...s,...current};
        view.draw(frameState,noSelection,hover,time,undefined,{previous:previous.armies,progress:step%1});
        if (overviewPanel.open) overview.draw(frameState,view.bounds());
      }
    } else if (drawDirty || (reportFrame()?.bat ?? s.bat).length) {
      drawDirty=false;
      const inspected=reportFrame(), drawn=inspected?{...s,...inspected}:s;
      const viewSelection=reportView?{armies:[],hex:reportView.hex}:historyPlayback?noSelection:sel;
      view.draw(drawn,viewSelection,hover,time,shown.phase==='planning'?
        {draftMoves,days:game.turnDays,preview:preview??undefined,warned:weekWarning?.ids}:undefined);
      if (overviewPanel.open) overview.draw(drawn,view.bounds());
    }
    requestAnimationFrame(frame);
  }
  renderLegend(); setPanel('map'); centerOpening(true); paint(); requestAnimationFrame(frame);
}

void start().catch(error=>{
  console.error(error);
  const errorNotice=element('hint');
  errorNotice.textContent='舆图加载失败。请确认浏览器支持 WebGL，再刷新页面。';
  errorNotice.hidden=false;
});
