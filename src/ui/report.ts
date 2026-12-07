import { SIDE, type GameState } from '../sim/state.ts';
import { cityNewsForReport, dayLabel, officerNewsForReport, politicalNewsForReport, type Chronicle } from '../sim/turnReport.ts';
import type { CityNews } from '../sim/cityEconomy.ts';
import { displayGrainInText } from './grain.ts';

export interface ReportRow { title: string; detail: string; day: number; first?: number; hex?: number;
  kind?: CityNews['kind']|'supply'|'officer'|'court'|'diplomacy' }
export const cityNewsLabels:Record<CityNews['kind'],string>={construction:'营建',promotion:'升级',revolt:'民变'};

export function reportRows(c: Chronicle,s: GameState) {
  const battles: ReportRow[]=c.battles.map(b=>({
    title:`${b.place} · ${b.winner?SIDE[b.winner].n+'胜':'胜负未定'}`,
    detail:b.sides.map((side,i)=>`${SIDE[side].n}折损 ${Math.round(b.losses[i]).toLocaleString('zh-CN')} 人`).join(' · '),
    day:b.last,
    first:b.first,
    hex:b.hex,
  }));
  const cities: ReportRow[]=c.changes.map(x=>({
    title:x.name+(x.to==='ming'?'光复':x.from==='ming'?'失陷':'易手'),
    detail:`${x.from==='sea'?'无人控制':SIDE[x.from].n} → ${x.to==='sea'?'无人控制':SIDE[x.to].n}`,
    day:x.day,
    hex:s.cities.find(city=>x.cityId===undefined?city.n===x.name:city.id===x.cityId)?.h,
  }));
  const enemies: ReportRow[]=c.enemies.map(x=>({
    title:`${SIDE[x.side].n} · ${x.name}`,
    detail:`${x.soldiers.toLocaleString('zh-CN')} 人`,
    day:x.day,
    hex:c.frames.find(frame=>frame.day===x.day)?.armies.find(a=>a.id===x.id)?.hex,
  }));
  const local:ReportRow[]=cityNewsForReport(c,s).map(item=>({title:item.text,day:item.day,kind:item.kind,
    detail:cityNewsLabels[item.kind],hex:s.cities.find(city=>city.id===item.cityId)?.h}));
  const supply=(c.supply ?? []).map(note=>({...note,detail:displayGrainInText(note.detail)}));
  return {battles,cities,enemies,local,supply,officers:officerNewsForReport(c,s),politics:politicalNewsForReport(c,s)};
}

export function reportDate(day: number,firstDay: number) {
  return day===firstDay ? `${dayLabel(day)} · 周初` : dayLabel(day);
}
