import raw from '../data/hexes.json' with { type: 'json' };
import terrain from '../data/terrain.json' with { type: 'json' };
import southStrip from '../data/hexes-south.json' with { type: 'json' };

export const T = terrain;
export type Terrain = keyof typeof T;
export type Side = 'ming' | 'jin' | 'liu' | 'mongol' | 'korea';
export type Owner = Side | 'sea';
export interface HexRow {
  i: number; c: number; r: number; lon: number; lat: number; terrain: Terrain;
  elevMean: number | null; elevStd: number | null; river: boolean; wall: boolean;
  pass: string | null; prefecture: string | null; province: string | null; owner1627: Owner;
}
export interface MapData {
  source: string; west: number; east: number; south: number; north: number;
  edge: number; cos: number; cols: number; rows: number; hexes: HexRow[];
  cityProvinces?: Record<string,string>;
}
export interface Hex extends HexRow { x: number; y: number; n: number[]; nd: number[]; q: number }
export const SQ3 = Math.sqrt(3);
const DIRECTIONS = [
  [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]],
  [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]],
];

export function createMap(data: MapData) {
  const {edge, cos, cols, rows, west, north, south, east, source} = data;
  const idAt = (c: number, r: number) => c >= 0 && c < cols && r >= 0 && r < rows ? r * cols + c : -1;
  const project = (lon: number, lat: number): [number, number] => [(lon - west) * cos, north - lat];
  const unproject = (x: number, y: number): [number, number] => [west + x / cos, north - y];
  const center = (c: number, r: number): [number, number] => [edge * SQ3 * (c + .5 * (r & 1)) + edge * SQ3 / 2, edge * 1.5 * r + edge];
  if (data.hexes.length !== cols * rows) throw new Error('舆图的格数与行列不符');
  const hexes = data.hexes.map((row, index): Hex => {
    if (row.i !== index || idAt(row.c, row.r) !== index || !Object.hasOwn(T, row.terrain)) throw new Error(`无效舆图格：${index}`);
    const [x,y] = center(row.c, row.r);
    const nd = DIRECTIONS[row.r & 1].map(([dc,dr]) => idAt(row.c + dc, row.r + dr));
    return {...row, x, y, nd, n: nd.filter(i => i >= 0), q: row.c - ((row.r - (row.r & 1)) / 2)};
  });
  function distance(a: number, b: number): number {
    const A = hexes[a], B = hexes[b];
    return Math.max(Math.abs(A.q - B.q), Math.abs(A.r - B.r), Math.abs(A.q + A.r - B.q - B.r));
  }
  function pick(x: number, y: number): number {
    const row = Math.round((y - edge) / (1.5 * edge));
    let best = -1, error = Infinity;
    for (let r = row - 1; r <= row + 1; r++) {
      const col = Math.round((x - edge * SQ3 / 2) / (edge * SQ3) - .5 * (r & 1));
      for (let c = col - 1; c <= col + 1; c++) {
        const id = idAt(c,r);
        if (id < 0) continue;
        const h = hexes[id], delta = (h.x - x) ** 2 + (h.y - y) ** 2;
        if (delta < error) { best = id; error = delta; }
      }
    }
    return error < edge * edge * 1.2 ? best : -1;
  }
  function nearest(lon: number, lat: number, predicate = (_: Hex) => true): number {
    const [x,y] = project(lon,lat);
    let best = -1, error = Infinity;
    for (const h of hexes) {
      if (!predicate(h)) continue;
      const delta = (h.x - x) ** 2 + (h.y - y) ** 2;
      if (delta < error) { best = h.i; error = delta; }
    }
    return best;
  }
  return { source, west, east, south, north, edge, cols, rows, cityProvinces: data.cityProvinces ?? {}, hexes, project, unproject, center, pick, distance, nearest, idAt };
}

const base=raw as MapData;
export const baseHexCount=base.hexes.length;
const extend=base.source==='legacy' && base.cols===southStrip.baseCols && base.rows===southStrip.baseRows;
export const map = createMap(extend?{...base,south:southStrip.south,
  rows:base.rows+southStrip.hexes.length/base.cols,hexes:base.hexes.concat(southStrip.hexes as HexRow[])}:base);
export const atWar = (a: Owner, b: Owner): boolean =>
  (a === 'ming' && (b === 'jin' || b === 'liu')) || (b === 'ming' && (a === 'jin' || a === 'liu'));

export function provinceOf(h: Hex, owner: Owner): string {
  const {lon, lat} = h;
  if (h.terrain === 'sea') return lon > 120.5 && lat < 38.6 ? '黄海' : '渤海';
  if (h.province) return h.province;
  if (owner === 'korea') return '朝鲜';
  if (owner === 'mongol') return '漠南蒙古';
  if (owner === 'jin') return '辽东';
  if (lon > 119.6 && lat > 39.8) return '辽西';
  if (lon < 110.55) return '陕西';
  if (lon < 113.8 && lat > 35.25) return '山西';
  if (lon > 115.5 && lat < 37.6) return '山东';
  if (lat < 36.15 || (lon < 114.6 && lat < 36.35)) return '河南';
  return '北直隶';
}
