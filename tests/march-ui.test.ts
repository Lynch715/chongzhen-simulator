import { expect, it } from 'vitest';
import { cityById } from '../src/sim/state.ts';
import { editCommands, newTurnGame } from '../src/sim/turns.ts';
import { planMarch } from '../src/ui/march.ts';
import { mapClickAction } from '../src/ui/input.ts';
import { needsWeekConfirmation, unorderedArmies } from '../src/ui/weekConfirmation.ts';

it('查验路线不会写入军令，确认后只替换该部的旧路线',()=>{
  const game=newTurnGame(1627);
  const first=cityById(game.state,'baoding').h;
  const next=cityById(game.state,'jizhou').h;
  const existing=planMarch(game,[1],first)!;
  editCommands(game,existing.commands);
  const before=structuredClone(game);
  const candidate=planMarch(game,[1],next)!;
  expect(game).toEqual(before);
  expect(candidate.armies[0].path.at(-1)).toBe(next);
  expect(candidate.commands).toEqual([{type:'move',armyId:1,targetHex:next}]);
  expect(planMarch(game,[1],-1)).toBeNull();
  editCommands(game,candidate.commands);
  expect(game.state.day).toBe(0);
  expect(game.pendingCommands).toEqual(candidate.commands);
});

it('沈阳的驻军与城外部队同选时点沈阳会查验城外部队的路线',()=>{
  const game=newTurnGame(1627);
  const shenyang=cityById(game.state,'shenyang').h;
  const [a,b]=game.state.armies;
  a.hex=shenyang;
  const selection={armies:[a.id,b.id],hex:-1};
  expect(mapClickAction(game.state,selection,shenyang)).toBe('preview');
  expect(planMarch(game,selection.armies,shenyang)?.armies.map(army=>army.id)).toContain(b.id);
  b.hex=shenyang;
  expect(mapClickAction(game.state,selection,shenyang)).toBe('inspect');
});

it('未下令提醒排除坚守、已下令和已有路线，首次按键起三秒',()=>{
  const {state}=newTurnGame(1627);
  const [a,b,c,d]=state.armies;
  a.stance='hold'; b.path=[c.hex];
  const unissued=unorderedArmies(state,new Set([c.id]));
  expect(unissued).toContain(d.id);
  expect(unissued).not.toContain(a.id);
  expect(unissued).not.toContain(b.id);
  expect(unissued).not.toContain(c.id);
  expect(needsWeekConfirmation(true,unissued,100)).toBe(true);
  expect(needsWeekConfirmation(true,unissued,3099,100)).toBe(false);
  expect(needsWeekConfirmation(true,unissued,3101,100)).toBe(true);
  expect(needsWeekConfirmation(false,unissued,100)).toBe(false);
});
