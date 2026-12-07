import { hostile } from './relations.ts';
import canalGuardNames from '../data/canal-guards.json' with { type:'json' };
import { B, TURN_DAYS } from './balance.ts';
import type { Command } from './commands.ts';
import { applyEventOption, checkAcademyEvent } from './events.ts';
import { advanceCityWeek, enableCityEconomy, seedHouseholds } from './cityEconomy.ts';
import { openChronicle, recordBattle, recordDay, recordOpening, reportLines, type Chronicle } from './turnReport.ts';
import { cityById, log, ming, newGame, spawn, type Army, type Ending, type GameState } from './state.ts';
import { applyDraftCommands, commandPreview, reserveDraftId, type DraftCommand } from './turnCommands.ts';
import { dayTick } from './tick.ts';
import { advanceSupplyWeek, enableSupply, seaLiftNote, shipmentNote } from './supply.ts';
import { enableMilitary, weeklyOfficers } from './officers.ts';
import { enableTroopBalance } from './troops.ts';
import { enablePoliticalReview, enablePolitics } from './politics.ts';
import { diplomacyWeek } from './diplomacy.ts';

export { commandPreview } from './turnCommands.ts';

export type TurnPhase = 'planning' | 'resolving' | 'interrupted' | 'replay' | 'report' | 'finished';
export interface Letter { id: string; day: number }
export interface Review extends Letter { option: number }
export type Interrupt =
  | { kind: 'siege'; day: number }
  | { kind: 'armyLost'; day: number; armyId: number; name: string }
  | { kind: 'ending'; day: number; ending: Ending };
const calibratedRebelRule=10;
const currentRuleVersion = 12;
type RuleVersion=2|3|4|5|6|7|8|9|10|11|typeof currentRuleVersion;
const usesLegacyCities=(version?:RuleVersion)=>(version ?? 0)<4;
export interface TurnRecord { ruleVersion?: RuleVersion; commands: DraftCommand[]; reviews: Review[]; acknowledged: Interrupt[]; completed: boolean }
export type TurnOrigin = { seed: number; canalGuards?:true } | { checkpoint: GameState };
export interface TurnGame {
  state: GameState;
  origin: TurnOrigin;
  readonly turnDays: number;
  turn: number;
  phase: TurnPhase;
  pendingCommands: DraftCommand[];
  eventQueue: Letter[];
  reviews: Review[];
  interrupts: Interrupt[];
  capitalBesieged: boolean;
  history: TurnRecord[];
  startDay: number | null;
  chronicle: Chronicle | null;
  cityStart?: {index:number; reviews:number};
  supplyStart?: number;
  militaryStart?: {index:number; reviews:number};
  troopBalanceStart?: {index:number; reviews:number; fresh:boolean};
  politicsStart?:{index:number;reviews:number};
  politicalReviewStart?:{index:number;reviews:number};
}
export function newTurnGame(seed: number): TurnGame {
  const game=createTurnGame(newGame(seed),{seed,canalGuards:true});
  resumeWithCities(game);
  placeCanalGuards(game.state);
  resumeWithSupply(game);
  resumeWithMilitary(game);
  resumeWithTroopBalance(game,true);
  resumeWithPolitics(game);
  resumeWithPoliticalReview(game);
  return game;
}
function placeCanalGuards(s:GameState) {
  for (const id of Object.keys(canalGuardNames) as (keyof typeof canalGuardNames)[]) {
    const city=cityById(s,id);
    if (!city || s.owner[city.h]!=='ming') continue;
    const {soldiers,quality,fort}=B.canalGarrisons[id];
    city.fort=fort;
    const guard=spawn(s,{own:'ming',name:canalGuardNames[id],sol:soldiers,q:quality,lo:city.lo,la:city.la,city:id});
    guard.hex=guard.home=city.h;
    guard.stance='hold';
  }
}
// 迁移以一周为界。旧日志按旧规则重放，升级前已批奏折也按原规则执行。
export function resumeWithCities(game:TurnGame) {
  if (game.state.cityEconomy || game.phase==='finished') return;
  game.cityStart={index:game.history.length,reviews:game.reviews.length};
  if (game.phase==='planning') enableCityEconomy(game.state);
}
export function resumeWithSupply(game:TurnGame) {
  if (game.state.supply || game.phase==='finished') return;
  game.supplyStart=game.history.length;
  if (game.phase==='planning') enableSupply(game.state);
}
function enableMilitaryEconomy(s:GameState) {
  enableMilitary(s);
  for (const c of s.cities) seedHouseholds(c);
}
export function resumeWithMilitary(game:TurnGame) {
  if (game.state.military || game.phase==='finished') return;
  game.militaryStart={index:game.history.length,reviews:game.reviews.length};
  if (game.phase==='planning') enableMilitaryEconomy(game.state);
}
export function resumeWithTroopBalance(game:TurnGame,fresh=false) {
  if (game.state.military?.rebalanced || game.phase==='finished') return;
  game.troopBalanceStart={index:game.history.length,reviews:game.reviews.length,fresh};
  if (game.phase==='planning') enableTroopBalance(game.state,fresh);
}
export function resumeWithPolitics(game:TurnGame) {
  if(game.state.politics || game.phase==='finished') return;
  game.politicsStart={index:game.history.length,reviews:game.reviews.length};
  if(game.phase==='planning') enablePolitics(game.state);
}
export function resumeWithPoliticalReview(game:TurnGame) {
  if(game.state.politics?.review || game.phase==='finished') return;
  game.politicalReviewStart={index:game.history.length,reviews:game.reviews.length};
  if(game.phase==='planning') enablePoliticalReview(game.state);
}
export function importTurnGame(state: GameState): TurnGame {
  return createTurnGame(structuredClone(state),{checkpoint:structuredClone(state)});
}
function createTurnGame(state: GameState, origin: TurnOrigin): TurnGame {
  const eventQueue=state.modal && state.modal!=='end' ? [{id:state.modal,day:state.day}] : [];
  state.modal=null;
  return {state,origin,turnDays:TURN_DAYS,turn:Math.floor(state.day/TURN_DAYS)+1,phase:state.over?'finished':'planning',
    pendingCommands:[],eventQueue,reviews:[],interrupts:[],capitalBesieged:cityById(state,'jingshi').siege>0,history:[],startDay:null,chronicle:null};
}

const enqueue = (game: TurnGame) => (id: string) => game.eventQueue.push({id,day:game.state.day});

export function reviewLetter(game: TurnGame, option: number): boolean {
  const letter=game.eventQueue[0];
  if (game.phase!=='planning' || !letter || !applyEventOption(game.state,letter.id,option,enqueue(game))) return false;
  game.eventQueue.shift();
  game.reviews.push({...letter,option});
  return true;
}

export function editCommands(game: TurnGame, commands: readonly DraftCommand[]): boolean {
  if (game.phase!=='planning') return false;
  game.pendingCommands=structuredClone([...commands]);
  return true;
}
export function queueCommand(game: TurnGame, command: Command): boolean {
  if (game.phase!=='planning' || command.type==='choose') return false;
  const commands=[...game.pendingCommands,reserveDraftId(command,game.pendingCommands)];
  if (commandPreview(game.state,commands).rejected.includes(commands.length-1)) return false;
  return editCommands(game,commands);
}

export function beginTurn(game: TurnGame): boolean {
  return submitTurn(game,currentRuleVersion);
}
function submitTurn(game: TurnGame, ruleVersion?: RuleVersion): boolean {
  if (game.phase!=='planning' || game.state.over || game.eventQueue.length) return false;
  const legacyCities=usesLegacyCities(ruleVersion);
  if (commandPreview(game.state,game.pendingCommands,legacyCities).rejected.length) return false;
  game.chronicle=openChronicle(game.state);
  applyDraftCommands(game.state,game.pendingCommands,enqueue(game),legacyCities,true);
  for (const a of game.state.armies) if (a.pursuits !== undefined) a.pursuits=0;
  recordOpening(game.chronicle,game.state);
  game.history.push({commands:game.pendingCommands,reviews:game.reviews,acknowledged:[],completed:false,
    ...(ruleVersion===undefined?{}:{ruleVersion})});
  game.pendingCommands=[];
  game.reviews=[];
  game.startDay=game.state.day;
  game.phase='resolving';
  return true;
}
export const remainingDays = (game: TurnGame) => game.startDay===null || game.state.over ? 0 :
  Math.max(0,TURN_DAYS-(game.state.day-game.startDay));

export function resolveTurn(game: TurnGame): void {
  if (game.phase!=='resolving') return;
  const s=game.state, c=game.chronicle!;
  const ruleVersion=game.history.at(-1)?.ruleVersion, legacy=ruleVersion===undefined;
  const legacyCities=usesLegacyCities(ruleVersion);
  const armyLost=(a: Army)=>game.interrupts.push({kind:'armyLost',day:s.day,armyId:a.id,name:a.name});
  const legacyDepot=(ruleVersion ?? 0)<6;
  const legacyCapitalStores=(ruleVersion ?? 0)<7;
  while (remainingDays(game)>0) {
    const mainArmies=legacy?ming(s).filter(a=>a.sol>=B.turns.mainArmy):[];
    let siege=false;
    if (!dayTick(s,{
      event:enqueue(game),
      capitalSiege:()=>{siege=true;},
      battle:b=>recordBattle(c,s,b),
      mainArmyLost:legacy?undefined:armyLost,
      legacyAvoid:legacy,
      legacyCities,
      legacyDepot,
      legacyCapitalStores,
      calibratedRebels:(ruleVersion ?? 0)>=calibratedRebelRule,
      entered:(army,owner)=>{ if (owner==='ming' && hostile(s,'ming',army.own)) c.enemyEntered=true; },
    })) throw new Error('结算时日结未推进');
    const shipment=shipmentNote(s);
    if (shipment) c.supply?.push(shipment);
    const seaLift=seaLiftNote(s);
    if (seaLift) c.supply?.push(seaLift);
    if (!s.over && remainingDays(game)===0) {
      advanceCityWeek(s,legacyCities);
      if (c.supply) c.supply.push(...advanceSupplyWeek(s,legacyDepot,legacyCapitalStores));
      checkAcademyEvent(s,enqueue(game));
      weeklyOfficers(s);
      diplomacyWeek(s);
    }
    recordDay(c,s);
    if (mainArmies.length) {
      const alive=new Set(s.armies.map(a=>a.id));
      for (const a of mainArmies) if (!alive.has(a.id)) armyLost(a);
    }
    if (siege && !game.capitalBesieged) game.interrupts.push({kind:'siege',day:s.day});
    game.capitalBesieged=siege;
    if (s.why) game.interrupts.push({kind:'ending',day:s.day,ending:s.why});
    if (game.interrupts.length) { game.phase='interrupted'; return; }
  }
  game.phase='replay';
}

export function finishPlayback(game: TurnGame): boolean {
  if (game.phase!=='replay') return false;
  const c=game.chronicle!, s=game.state;
  const lines=reportLines(c,s);
  const parts=[...lines.battles,...lines.cities,...lines.enemies,...lines.local,...lines.supply,...lines.officers,...lines.politics,...lines.resources];
  log(s,`【本周军报】交战 ${lines.battles.length} 场 · 城池易手 ${lines.cities.length} 处 · 新敌军 ${lines.enemies.length} 支。 ${parts.join('；')}`,'','weekly');
  game.phase='report';
  return true;
}

export function closeReport(game: TurnGame): boolean {
  if (game.phase!=='report') return false;
  game.history.at(-1)!.completed=true;
  game.phase=game.state.over?'finished':'planning';
  game.startDay=null;
  game.chronicle=null;
  if (!game.state.over) game.turn++;
  if (game.phase==='planning' && game.cityStart?.index===game.history.length) enableCityEconomy(game.state);
  if (game.phase==='planning' && game.supplyStart===game.history.length) enableSupply(game.state);
  if (game.phase==='planning' && game.militaryStart?.index===game.history.length) enableMilitaryEconomy(game.state);
  if (game.phase==='planning' && game.troopBalanceStart?.index===game.history.length)
    enableTroopBalance(game.state,game.troopBalanceStart.fresh);
  if (game.phase==='planning' && game.politicsStart?.index===game.history.length) enablePolitics(game.state);
  if (game.phase==='planning' && game.politicalReviewStart?.index===game.history.length) enablePoliticalReview(game.state);
  return true;
}

export function acknowledgeInterrupt(game: TurnGame): boolean {
  if (game.phase!=='interrupted' || !game.interrupts.length) return false;
  game.history.at(-1)!.acknowledged.push(game.interrupts.shift()!);
  if (!game.interrupts.length) game.phase='resolving';
  return true;
}

function applyReviews(game: TurnGame, reviews: readonly Review[]) {
  for (const review of reviews) {
    const next=game.eventQueue[0];
    if (next?.id!==review.id || next.day!==review.day || !reviewLetter(game,review.option)) throw new Error('回放奏折与指令日志不符');
  }
}

// Read only the origin and journal. Drafts are restored without executing them.
export function replayTurnLog(saved: TurnGame): TurnGame {
  if (saved.turnDays!==TURN_DAYS) throw new Error('历史记录使用旧试验回合长度，无法按周重放。');
  const game='seed' in saved.origin ? createTurnGame(newGame(saved.origin.seed),saved.origin) : importTurnGame(saved.origin.checkpoint);
  const applyAt=(index:number,reviews:readonly Review[])=>{
    let reviewed=0;
    if (game.phase==='planning') {
      if (saved.cityStart?.index===index) {
        reviewed=saved.cityStart.reviews;
        applyReviews(game,reviews.slice(0,reviewed));
        enableCityEconomy(game.state);
        if (index===0 && 'seed' in saved.origin && saved.origin.canalGuards) placeCanalGuards(game.state);
      }
      if (saved.militaryStart?.index===index) {
        applyReviews(game,reviews.slice(reviewed,saved.militaryStart.reviews));
        reviewed=saved.militaryStart.reviews;
        if (saved.supplyStart===index) enableSupply(game.state);
        enableMilitaryEconomy(game.state);
      }
      if (saved.troopBalanceStart?.index===index) {
        applyReviews(game,reviews.slice(reviewed,saved.troopBalanceStart.reviews));
        reviewed=saved.troopBalanceStart.reviews;
        enableTroopBalance(game.state,saved.troopBalanceStart.fresh);
      }
      if (saved.politicsStart?.index===index) {
        applyReviews(game,reviews.slice(reviewed,saved.politicsStart.reviews));
        reviewed=saved.politicsStart.reviews;
        enablePolitics(game.state);
      }
      if (saved.politicalReviewStart?.index===index) {
        applyReviews(game,reviews.slice(reviewed,saved.politicalReviewStart.reviews));
        reviewed=saved.politicalReviewStart.reviews;
        enablePoliticalReview(game.state);
      }
    }
    applyReviews(game,reviews.slice(reviewed));
    if (saved.supplyStart===index && game.phase==='planning') enableSupply(game.state);
  };
  for (const [index,record] of saved.history.entries()) {
    applyAt(index,record.reviews);
    editCommands(game,record.commands);
    if (!submitTurn(game,record.ruleVersion)) throw new Error('回放指令无法提交');
    const pausedBeforeResolve=index===saved.history.length-1 && saved.phase==='resolving';
    if (!pausedBeforeResolve || record.acknowledged.length) resolveTurn(game);
    for (const [i,alert] of record.acknowledged.entries()) {
      const next=game.interrupts[0];
      if (next?.kind!==alert.kind || next.day!==alert.day ||
          (alert.kind==='armyLost' && (next.kind!=='armyLost' || next.armyId!==alert.armyId)) ||
          !acknowledgeInterrupt(game)) throw new Error('回放急报与指令日志不符');
      if (!pausedBeforeResolve || i<record.acknowledged.length-1) resolveTurn(game);
    }
    if (record.completed || (index===saved.history.length-1 && saved.phase==='report')) {
      if (!finishPlayback(game)) throw new Error('回放结算与指令日志不符');
    }
    if (record.completed) closeReport(game);
  }
  applyAt(saved.history.length,saved.reviews);
  editCommands(game,saved.pendingCommands);
  if (saved.cityStart) game.cityStart={...saved.cityStart};
  if (saved.supplyStart!==undefined) game.supplyStart=saved.supplyStart;
  if (saved.militaryStart) game.militaryStart={...saved.militaryStart};
  if (saved.troopBalanceStart) game.troopBalanceStart={...saved.troopBalanceStart};
  if (saved.politicsStart) game.politicsStart={...saved.politicsStart};
  if (saved.politicalReviewStart) game.politicalReviewStart={...saved.politicalReviewStart};
  return game;
}

export function replayHistoryTurn(saved: TurnGame, index: number): TurnGame {
  const record=saved.history[index];
  if (!Number.isInteger(index) || !record?.completed) throw new Error('该回合尚未结算完成。');
  const history=[...saved.history.slice(0,index),{...record,completed:false}];
  const result=replayTurnLog({...saved,history,phase:'replay',reviews:[],pendingCommands:[]});
  if (result.phase!=='replay' || !result.chronicle) throw new Error('该回合的回放记录不完整。');
  return result;
}

export type TurnPolicy = (game: Readonly<TurnGame>) => readonly Command[];
const acceptFirst: TurnPolicy = ({eventQueue}) => eventQueue.length ? [{type:'choose',event:eventQueue[0].id,option:0}] : [];
export function runTurns(seed: number, turns: number, policy: TurnPolicy=acceptFirst): TurnGame {
  if (!Number.isSafeInteger(turns) || turns<0) throw new RangeError('turns 必须是非负整数');
  const game=newTurnGame(seed);
  for (let n=0;n<turns && game.phase==='planning';n++) {
    while (game.eventQueue.length) {
      const next=game.eventQueue[0];
      const choice=policy(structuredClone(game)).find(c=>c.type==='choose' && c.event===next.id);
      if (!choice || choice.type!=='choose' || !reviewLetter(game,choice.option)) return game;
    }
    for (const command of policy(structuredClone(game))) queueCommand(game,command);
    if (!beginTurn(game)) break;
    resolveTurn(game);
    while (acknowledgeInterrupt(game)) resolveTurn(game);
    finishPlayback(game);
    closeReport(game);
  }
  return game;
}
