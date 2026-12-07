import type { Army } from './state.ts';

export const stances = {
  hold: {name:'坚守',mark:'守'},
  engage: {name:'遇敌即战',mark:'战'},
  avoid: {name:'避战',mark:'避'},
  pursue: {name:'追击',mark:'追'},
} as const;
export type Stance = keyof typeof stances;
export const stanceOf = (a: Army): Stance => a.own==='ming' ? (a.stance ?? 'engage') : 'engage';
