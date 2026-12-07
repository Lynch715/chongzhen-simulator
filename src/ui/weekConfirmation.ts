import { B } from '../sim/balance.ts';
import { stanceOf } from '../sim/stances.ts';
import { ming, type GameState } from '../sim/state.ts';

function confirmationKey() {
  return typeof document !== 'undefined' && document.querySelector('meta[name="dadada-game-preview"][content="yes"]')
    ? 'chongzhen-confirm-unordered-preview' : 'chongzhen-confirm-unordered';
}
export function readWeekConfirmation() {
  try { return localStorage.getItem(confirmationKey())!=='off'; }
  catch { return true; }
}
export function writeWeekConfirmation(enabled: boolean) {
  try { localStorage.setItem(confirmationKey(),enabled?'on':'off'); }
  catch { /* The current session still uses the selected setting. */ }
}
export function unorderedArmies(draft: GameState,ordered: ReadonlySet<number>) {
  return ming(draft).filter(a=>!ordered.has(a.id) && !a.path.length && stanceOf(a)!=='hold').map(a=>a.id);
}
export function needsWeekConfirmation(enabled: boolean,unissued: readonly number[],now: number,pressedAt?: number) {
  return enabled && unissued.length>0 && (pressedAt===undefined || now-pressedAt>B.turns.confirmMs);
}
