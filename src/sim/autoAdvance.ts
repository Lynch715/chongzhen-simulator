import { B } from './balance.ts';
import { beginTurn, closeReport, finishPlayback, resolveTurn, type TurnGame } from './turns.ts';

export type AutoStop = 'letters' | 'battle' | 'invasion' | 'arrears' | 'interrupt' | 'limit' | 'unavailable';
export interface AutoResult { advanced: number; reason: AutoStop }

export function autoAdvance(game: TurnGame): AutoResult {
  if (game.eventQueue.length) return {advanced:0,reason:'letters'};
  if (game.state.arrears>0) return {advanced:0,reason:'arrears'};
  for (let n=1;n<=B.turns.autoLimit;n++) {
    if (!beginTurn(game)) return {advanced:n-1,reason:'unavailable'};
    resolveTurn(game);
    const c=game.chronicle!;
    if (game.phase==='interrupted') return {advanced:n,reason:'interrupt'};
    if (game.eventQueue.length) return {advanced:n,reason:'letters'};
    if (c.battles.length) return {advanced:n,reason:'battle'};
    if (c.enemyEntered) return {advanced:n,reason:'invasion'};
    if (c.arrears) return {advanced:n,reason:'arrears'};
    if (n===B.turns.autoLimit) return {advanced:n,reason:'limit'};
    finishPlayback(game);
    closeReport(game);
  }
  return {advanced:0,reason:'unavailable'};
}
