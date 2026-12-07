import art from '../../data/map-art.json' with { type: 'json' };
import { B } from '../balance.ts';
import { power } from '../combat.ts';
import { consumeBorderRaid } from '../diplomacy.ts';
import { map } from '../map.ts';
import { order } from '../pathfind.ts';
import { random } from '../rng.ts';
import { jinTruce } from '../relations.ts';
import { armyById, cityAt, cityById, date, log, ming, type Army, type GameState } from '../state.ts';

const J = B.jin;
const passes = art.raidPasses.map(name => map.hexes.find(h => h.pass === name)?.i).filter((id): id is number => id !== undefined);

function target(s: GameState, a: Army): number {
  const capital = cityById(s,'jingshi').h;
  let best = -1, score = -Infinity;
  const defenders = ming(s);
  for (const c of s.cities) {
    if (s.owner[c.h] !== 'ming') continue;
    if (s.jin.mode === 'raid' && map.distance(c.h,capital) > J.capitalRadius) continue;
    if (s.jin.mode === 'siege' && c.lo < J.siegeLongitude) continue;
    const defense = defenders.filter(b => map.distance(b.hex,c.h) <= J.defenderRadius).reduce((sum,b) => sum + power(s,b,true,b.hex),0);
    const value = c.tax * J.taxWeight + (c.id === 'jingshi' ? J.capitalBonus : 0) - map.distance(a.hex,c.h) * J.distancePenalty -
      defense / Math.max(1,power(s,a,false,a.hex)) * J.defensePenalty - c.fort;
    if (value > score) { best = c.h; score = value; }
  }
  const enemy = defenders.find(b => map.distance(a.hex,b.hex) <= J.attackRadius && power(s,a,false,a.hex) > power(s,b,true,b.hex) * J.attackRatio);
  return enemy && random(s) < J.attackChance ? enemy.hex : best;
}

export function aiJin(s: GameState): void {
  if (jinTruce(s)) return;
  const j = s.jin, t = date(s), month = t.getUTCMonth(), year = t.getUTCFullYear();
  const season = month <= J.lastWinterMonth ? year - 1 : year;
  const f=s.politics?.foreign;
  const armies = s.armies.filter(a => a.own === 'jin' && a.id!==f?.koreaWar?.attackers);
  const borderCrisis=!!f && f.border>=B.diplomacy.borderMax;
  const majorRaid=borderCrisis && f.expeditionSeason!==season;
  if (borderCrisis && j.mode!=='home') consumeBorderRaid(s,true);
  if (j.mode === 'home' && (majorRaid || ((month >= J.firstAutumnMonth || month <= J.lastWinterMonth) &&
    j.last < season && s.day > J.breather && random(s) < J.expeditionChance))) {
    if (majorRaid) consumeBorderRaid(s,false);
    if (f) f.expeditionSeason=season;
    j.last = season;
    const options = armies.filter(a => a.sol > J.minArmy).sort((a,b) => b.sol - a.sol);
    if ((majorRaid || season >= J.raidYear && random(s) < J.raidChance) && passes.length) {
      j.mode = 'raid'; j.end = s.day + J.raidDays;
      j.pass = passes[Math.floor(random(s) * passes.length)];
      const participants = options.slice(0,majorRaid?B.diplomacy.majorRaidArmies:J.raidArmies);
      j.armies = participants.map(a => a.id);
      log(s,`探报：后金${participants.map(a => a.name).join('、')}西行入蒙古，似欲绕道破${map.hexes[j.pass].pass}！`,'w');
    } else {
      j.mode = 'siege'; j.end = s.day + J.siegeDays;
      j.armies = options.slice(0,majorRaid?B.diplomacy.majorRaidArmies:J.siegeArmies).map(a => a.id);
      log(s,'探报：后金大军西渡辽河，兵锋直指宁锦！','w');
    }
    for (const id of j.armies) {
      const a = armyById(s,id)!;
      a.ai = {ph: j.mode === 'raid' ? 'pass' : 'tgt', st:a.sol};
      a.path = [];
    }
  }
  if (j.mode !== 'home' && s.day > j.end) {
    j.mode = 'home';
    for (const id of j.armies) {
      const a = armyById(s,id);
      if (a) { a.ai = {ph:'home'}; a.path = []; }
    }
    log(s,'后金大军饱掠北还。','y');
  }
  for (const a of armies) {
    if (s.bat.includes(a.hex)) continue;
    const ai = a.ai ??= {ph:'idle'};
    if (ai.ph === 'pass' && j.pass !== undefined) {
      if (map.distance(a.hex,j.pass) <= J.passRadius || (!a.path.length && !order(s,a,j.pass))) ai.ph = 'tgt';
    }
    if (ai.ph === 'tgt') {
      if (a.sol < (ai.st ?? a.start) * J.retreatStrength || a.mor < J.retreatMorale) { ai.ph = 'home'; a.path = []; }
      else if (s.owner[a.hex] === 'ming' && cityAt(s,a.hex)) a.path = [];
      else if (!a.path.length) {
        const goal = target(s,a);
        if (goal >= 0) order(s,a,goal);
      }
    }
    if (ai.ph === 'home') {
      if (a.hex === a.home) ai.ph = 'idle';
      else if (!a.path.length) order(s,a,a.home);
    }
    if (ai.ph === 'idle') {
      const enemy = s.armies.find(b => b.own === 'ming' && s.owner[b.hex] === 'jin' && map.distance(a.hex,b.hex) <= J.homeRadius &&
        power(s,a,false,a.hex) > power(s,b,true,b.hex) * J.interceptRatio);
      if (enemy) order(s,a,enemy.hex);
      else if (a.hex !== a.home && !a.path.length) order(s,a,a.home);
    }
  }
}
