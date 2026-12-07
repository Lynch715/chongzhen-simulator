import type { Command } from '../sim/commands.ts';
import { armyById, type Army } from '../sim/state.ts';
import { commandPreview, editCommands, queueCommand, type TurnGame } from '../sim/turns.ts';

const movement=(c: Command)=>c.type==='move' || c.type==='stop';

export function planCommand(game: TurnGame,c: Command) {
  const index='armyId' in c ? game.pendingCommands.findIndex(item=>
    'armyId' in item && item.armyId===c.armyId &&
    ((movement(c) && movement(item)) || (c.type==='stance' && item.type==='stance') ||
      (c.type==='forage' && item.type==='forage'))) : -1;
  if (index<0) return queueCommand(game,c);
  const list=game.pendingCommands.slice();
  list[index]=c;
  if (commandPreview(game.state,list).rejected.includes(index)) return false;
  return editCommands(game,list);
}

export function planMarch(game: TurnGame,ids: readonly number[],target: number) {
  const candidate={...game};
  const accepted=ids.filter(armyId=>planCommand(candidate,{type:'move',armyId,targetHex:target}));
  if (!accepted.length) return null;
  const {state}=commandPreview(candidate.state,candidate.pendingCommands);
  return {
    target,
    commands:candidate.pendingCommands,
    armies:accepted.map(id=>armyById(state,id)).filter((army): army is Army=>army!==undefined),
  };
}
