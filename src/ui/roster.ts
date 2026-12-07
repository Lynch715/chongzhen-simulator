import { type GameState } from '../sim/state.ts';
import { officerArmy, officerLoyalty } from '../sim/officers.ts';

const statuses={all:'全部',available:'待任',assigned:'在任',captured:'陷敌诸将',wounded:'负伤',jailed:'下狱',locked:'未起用',dead:'已故'} as const;
const orders={status:'按职守',attack:'攻击从高到低',defense:'防御从高到低',loyalty:'忠诚从高到低'} as const;
export interface RosterOptions { query: string; status: keyof typeof statuses; order: keyof typeof orders }
export const initialRoster: RosterOptions={query:'',status:'all',order:'status'};
export const rosterStatuses=Object.entries(statuses);
export const rosterOrders=Object.entries(orders);

export function filterGenerals(state: GameState,options: RosterOptions) {
  const terms=options.query.trim().split(/\s+/);
  const list=Object.values(state.generals).filter(g=>g.side==='ming' || g.service?.defected || g.service?.captive?.by==='ming').map(general=>{
    const army=officerArmy(state,general.id), f=general.service;
    const status=general.dead?'dead':f?.defected || f?.captive?'captured':f?.jailed?'jailed':
      (f?.woundedUntil ?? 0)>state.day?'wounded':army?'assigned':general.unlocked?'available':'locked';
    const label=status==='captured'?f?.captive?'被俘':'降敌':statuses[status];
    return {general,army,status,label};
  });
  const columns=Object.keys(statuses);
  return list.filter(({general,army,status,label})=>
    (options.status==='all' || status===options.status) &&
    terms.every(term=>[general.n,general.tr,army?.name,label].join(' ').includes(term)))
    .sort((a,b)=>(options.order==='attack'?b.general.a-a.general.a:
      options.order==='defense'?b.general.d-a.general.d:
      options.order==='loyalty'?officerLoyalty(b.general)-officerLoyalty(a.general):0) ||
      columns.indexOf(a.status)-columns.indexOf(b.status) ||
      a.general.n.localeCompare(b.general.n,'zh-Hans-CN'));
}
