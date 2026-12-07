import { execute, type Command } from './commands.ts';
import type { EventSink } from './events.ts';
import type { GameState } from './state.ts';

export type DraftCommand = Command & { draftArmyId?: number };

function mapTargets(command: DraftCommand, lookup: (id: number) => number | undefined): DraftCommand | null {
  if ('armyId' in command) {
    const armyId=lookup(command.armyId);
    return armyId===undefined?null:{...command,armyId};
  }
  if (command.type==='moveGroup') {
    const armyIds=command.armyIds.map(lookup).filter((id): id is number => id!==undefined);
    return armyIds.length===command.armyIds.length?{...command,armyIds}:null;
  }
  return command;
}

function canCreateArmy(command: Command) {
  return command.type==='split' || command.type==='recruit' || command.type==='motion' && command.motion.issue==='relief';
}

export function reserveDraftId(command: Command, existing: readonly DraftCommand[]): DraftCommand {
  if (!canCreateArmy(command)) return command;
  let low=0;
  for (const item of existing) {
    if (item.draftArmyId!==undefined) low=Math.min(low,item.draftArmyId);
    if ('armyId' in item) low=Math.min(low,item.armyId);
    if (item.type==='moveGroup') for (const id of item.armyIds) low=Math.min(low,id);
  }
  // A reference to a removed creator still reserves its number.
  return {...command,draftArmyId:low-1};
}

export function applyDraftCommands(state: GameState, commands: readonly DraftCommand[], emit?: EventSink, legacyCities=false,resolvingOrders=false) {
  const created=new Map<number,number>(), rejected: number[]=[];
  for (const [index,command] of commands.entries()) {
    const resolved=mapTargets(command,id=>id<0?created.get(id):id);
    const next=state.nid;
    if (!resolved || resolved.type==='choose' || !execute(state,resolved,emit,legacyCities,resolvingOrders)) {
      rejected.push(index);
      continue;
    }
    if (command.draftArmyId!==undefined && state.nid>next) created.set(command.draftArmyId,next);
  }
  return {created,rejected};
}

export function commandPreview(state: GameState, commands: readonly DraftCommand[], legacyCities=false) {
  if (!commands.length) return {state,rejected:[] as number[]};
  const draft=structuredClone(state);
  const {created,rejected}=applyDraftCommands(draft,commands,()=>{},legacyCities);
  const previewIds=new Map([...created].map(([temporary,real])=>[real,temporary]));
  for (const a of draft.armies) a.id=previewIds.get(a.id)??a.id;
  return {state:draft,rejected};
}

// Migrate pending v3 commands in the original draft order. Submitted history retains its original IDs.
export function migrateDraftCommands(state: GameState, commands: readonly Command[]): DraftCommand[] {
  const draft=structuredClone(state), converted: DraftCommand[]=[];
  const aliases=new Map<number,number>();
  let temporaryId=0;
  const resolve=(id: number)=>{
    if (id<state.nid) return id;
    if (!aliases.has(id)) aliases.set(id,--temporaryId);
    return aliases.get(id);
  };
  for (const command of commands) {
    const planned={...mapTargets(command,resolve)!};
    if (canCreateArmy(command)) planned.draftArmyId=--temporaryId;
    const next=draft.nid;
    if (command.type!=='choose' && execute(draft,command,()=>{}) && draft.nid>next && planned.draftArmyId!==undefined)
      aliases.set(next,planned.draftArmyId);
    converted.push(planned);
  }
  return converted;
}
