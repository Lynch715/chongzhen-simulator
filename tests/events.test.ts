import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { checkEvents, choose, events, monthlyEvents, runSchedule, type EventDefinition } from '../src/sim/events.ts';
import { map } from '../src/sim/map.ts';
import { random } from '../src/sim/rng.ts';
import { cityById, newGame, type GameState } from '../src/sim/state.ts';

const prototype = readFileSync(new URL('../legacy/index.html',import.meta.url),'utf8');
const untilUI = prototype.split('<script>')[1].split("$('#zou').addEventListener")[0];
const seedForFirstRoll = (predicate: (value: number) => boolean) => {
  for (let seed = 0;;seed++) if (predicate(random({rng:seed}))) return seed;
};
const dayOf = (date: string) => Math.round((Date.parse(date)-Date.parse('1627-10-02'))/86_400_000);

function prepare(s: GameState, e: EventDefinition) {
  s.day = dayOf(e.id === 'keju' ? '1628-04-10' : '1643-06-01');
  s.flags.pingliao = true;
  s.armies[1].gen = 'yuanchonghuan';
  s.armies.find(a => a.own === 'jin')!.hex = cityById(s,'jingshi').h;
  s.fired = Object.fromEntries(events.filter(x => x.id !== e.id && x.id !== 'keju').map(x => [x.id,true]));
  if (e.id !== 'keju') for (const d of events.find(x => x.id === 'keju')!.dates!) s.fired['keju'+d] = true;
  if (e.id === 'mutiny') s.arrears = 1;
  if (e.id === 'jingying') s.taicang = 9;
}

function legacyEffects(s: GameState, e: EventDefinition, option: number) {
  const rng = {rng:s.rng};
  const initial = JSON.parse(JSON.stringify(s)) as GameState;
  return runInNewContext(untilUI + `
    function endGame() {}
    function renderLog() {}
    document.querySelector=()=>({classList:{add(){}},focus(){}});
    newGame();
    Object.assign(g,initial);
    hexes.forEach((h,i)=>h.own=initial.owner[i]);
    for(const k in GENS) GENS[k]=initial.generals[k];
    const E=[...EV,...RAND].find(e=>e.id===id);
    g.modal=null;
    E.o[option].f();
    log('【'+E.t+'】'+E.o[option].t,'y');
    const sched=g.sched.map(x=>({d:x.d,effects:x.f==='wei2'?[{openEvent:'wei2'}]:[{spawnRebels:x.p}]}));
    JSON.stringify({taicang:g.taicang,neitang:g.neitang,minxin:g.minxin,wending:g.wending,weiwang:g.weiwang,
      flags:g.flags,fired:g.fired,shiwu:g.shiwu,armies:g.armies,generals:GENS,cities:CITIES.map(c=>[c.id,c.fort]),
      sched,log:g.log,owner:hexes.map(h=>h.own)});
    }`,{initial,id:e.id,option,document:{},Math:Object.assign(Object.create(Math),{random:()=>random(rng)})}) as string;
}

describe('奏折事件', () => {
  for (const e of events.filter(event => untilUI.includes("{id:'"+event.id+"'"))) {
    it(`${e.id} 可经正常入口触发`, () => {
      const s = newGame();
      prepare(s,e);
      if (e.id === 'wei2') {
        s.sched.push({d:s.day,effects:[{openEvent:'wei2'}]});
        runSchedule(s);
      } else if (e.monthly) {
        const seed = e.id === 'locust' ? seedForFirstRoll(x => x < .08) :
          Array.from({length:5000},(_,i)=>i).find(seed => {
            const rolls = {rng:seed};
            if (random(rolls) < .08) return false;
            if (e.id === 'jingying') return random(rolls) < .08;
            if (e.id === 'shang') return random(rolls) < .05;
            return random(rolls) >= .05 && random(rolls) < .12;
          })!;
        s.rng=seed;
        if (e.id === 'plague') s.fired.shang=false;
        monthlyEvents(s);
      } else checkEvents(s);
      expect(s.modal).toBe(e.id);
    });
    for (const [option,definition] of e.options.entries()) {
      it.runIf(map.source === 'legacy')(`${e.id} · ${definition.title} 与原型效果逐字段一致`, () => {
        const s = newGame();
        prepare(s,e);
        s.modal=e.id;
        const baseline = JSON.parse(legacyEffects(s,e,option));
        expect(choose(s,e.id,option)).toBe(true);
        const {taicang,neitang,minxin,wending,weiwang,flags,fired,shiwu,armies,generals,cities,sched,log,owner} = s;
        expect({taicang,neitang,minxin,wending,weiwang,flags,fired,shiwu,armies,generals,
          cities:cities.map(c => [c.id,c.fort]),sched,log:log.map(({d,m,c})=>({d,m,c})),owner}).toEqual(baseline);
      });
    }
  }
});
