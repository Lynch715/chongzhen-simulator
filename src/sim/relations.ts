import { atWar, type Owner } from './map.ts';
import type { GameState } from './state.ts';

const pair=(a:Owner,b:Owner,x:Owner,y:Owner)=>(a===x && b===y)||(a===y && b===x);
export const jinTruce=(s:GameState)=>s.day<(s.politics?.foreign.truceUntil ?? 0);
export const koreaUnderAttack=(s:GameState)=>s.day<(s.politics?.foreign.koreaWar?.until ?? 0);
export const chaharAllied=(s:GameState)=>s.day<(s.politics?.foreign.allianceUntil ?? 0);
export const koreaAllied=(s:GameState)=>s.day<(s.politics?.foreign.koreanAidUntil ?? 0);

export function hostile(s:GameState,a:Owner,b:Owner):boolean {
  if (pair(a,b,'ming','jin') && jinTruce(s)) return false;
  if (pair(a,b,'mongol','jin')) return chaharAllied(s);
  if (pair(a,b,'korea','jin')) return koreaUnderAttack(s) || koreaAllied(s);
  if (pair(a,b,'korea','liu')) return koreaAllied(s);
  return atWar(a,b);
}

export function canDefend(s:GameState,side:Owner,owner:Owner) {
  return side===owner || owner==='ming' && ((side==='mongol' && chaharAllied(s)) || (side==='korea' && koreaAllied(s))) ||
    owner==='korea' && side==='ming' && koreaUnderAttack(s) && s.politics?.foreign.koreaWar?.relief==='sent';
}
