import { describe, expect, it, vi } from 'vitest';
import { autoAdvance } from '../src/sim/autoAdvance.ts';
import { map } from '../src/sim/map.ts';
import { movementCost } from '../src/sim/pathfind.ts';
import { cityById } from '../src/sim/state.ts';
import { newTurnGame } from '../src/sim/turns.ts';
import * as ticks from '../src/sim/tick.ts';

describe('连推至有事',()=>{
  it('发现新奏折停止，保留待批和末回合回放',()=>{
    const game=newTurnGame(1627);
    expect(autoAdvance(game)).toEqual({advanced:1,reason:'letters'});
    expect(game.phase).toBe('replay');
    expect(game.eventQueue[0].id).toBe('wei');
    expect(game.state.day).toBe(game.turnDays);
  });

  it('敌军走入明格时停止，即使行军已覆盖该格归属',()=>{
    const game=newTurnGame(1627), s=game.state, enemy=s.armies.find(a=>a.own==='jin')!;
    const target=map.hexes.find(h=>h.owner1627==='ming' && h.terrain!=='sea' && !s.cities.some(c=>c.h===h.i) &&
      h.n.some(id=>s.owner[id]==='jin'))!;
    enemy.hex=target.n.find(id=>s.owner[id]==='jin')!;
    enemy.path=[target.i]; enemy.spd=movementCost('jin',target.i);
    s.fired.wei=true; s.armies=[enemy];
    expect(autoAdvance(game)).toEqual({advanced:1,reason:'invasion'});
    expect(s.owner[target.i]).toBe('jin');
  });

  it('发生交战停止',()=>{
    const game=newTurnGame(1627),s=game.state;
    const army=s.armies[0], enemy=s.armies.find(a=>a.own==='jin')!;
    s.fired.wei=true;
    army.hex=enemy.hex=cityById(s,'taiyuan').h;
    s.armies=[army,enemy];
    expect(autoAdvance(game)).toEqual({advanced:1,reason:'battle'});
  });

  it('出现欠饷停止',()=>{
    const game=newTurnGame(1627),s=game.state;
    s.fired.wei=true; s.day=29; s.taicang=-500;
    s.generals.zhuchunchen.service!.armsNotice=true;
    expect(autoAdvance(game)).toEqual({advanced:1,reason:'arrears'});
    expect(s.arrears).toBeGreaterThan(0);
  });

  it('最多提交 52 个回合',()=>{
    const game=newTurnGame(1627);
    const quietDay=vi.spyOn(ticks,'dayTick').mockImplementation(state=>{ state.day++; return true; });
    try {
      expect(autoAdvance(game)).toEqual({advanced:52,reason:'limit'});
      expect(game.state.day).toBe(52*7);
      expect(game.history).toHaveLength(52);
      expect(game.history[50].completed).toBe(true);
    } finally {
      quietDay.mockRestore();
    }
  });
});
