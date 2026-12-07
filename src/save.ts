import { TURN_DAYS } from './sim/balance.ts';
import { eventById } from './sim/events.ts';
import { baseHexCount, map, type Owner } from './sim/map.ts';
import { CAB, type GameState } from './sim/state.ts';
import { migrateDraftCommands } from './sim/turnCommands.ts';
import { importTurnGame, resumeWithCities, resumeWithMilitary, resumeWithPoliticalReview, resumeWithPolitics, resumeWithSupply,
  resumeWithTroopBalance, type TurnGame } from './sim/turns.ts';
import { troopTypes } from './sim/troops.ts';

const storeName = 'saves';
const saveSlots=['manual','auto'] as const;
export type SaveSlot = typeof saveSlots[number];
export type SaveSummaries = Record<SaveSlot,{day: number; turn: number} | string | null>;
let autoWrite: Promise<void>=Promise.resolve();
export const SAVE_VERSION = 14;
const logKinds=new Set(['general','warning','weekly','monthly','construction','promotion','revolt','supply','officer','court','diplomacy']);
const owners = new Set<Owner>(['ming','jin','liu','mongol','korea','sea']);

function fingerprint(count=map.hexes.length): string {
  let hash = 2166136261;
  const features=map.hexes.slice(0,count).map(h=>[h.lon,h.lat,h.terrain,h.river,h.wall,h.pass,h.province,h.owner1627]);
  const input = JSON.stringify(map.source==='legacy' ? [map.source,map.edge,features] : [map.source,map.edge,features,map.cityProvinces]);
  for (let i=0;i<input.length;i++) hash = Math.imul(hash ^ input.charCodeAt(i),16777619);
  return (hash>>>0).toString(16);
}
const mapId=fingerprint();
const baseMapId=fingerprint(baseHexCount);

export type SavedGame = TurnGame;
interface TurnSaveRecord { version: 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14; mapId: string; game: TurnGame }
interface RecordV2 { version: 2; mapId: string; state: GameState }
interface RecordV1 {
  version: 1; mapId: string; state: Omit<GameState,'ownerRevision'|'battleRecords'>;
}
export function encodeSave(game: SavedGame): TurnSaveRecord {
  return structuredClone({version:SAVE_VERSION,mapId,game});
}
function migrateLog(s: GameState) {
  for (const entry of s.log) {
    if (entry.kind===undefined) entry.kind=entry.m.startsWith('【本周军报】')?'weekly':entry.c==='w'?'warning':'general';
  }
}
export function migrateSave(raw: unknown): SavedGame {
  if (!raw || typeof raw !== 'object' || !('version' in raw)) throw new Error('没有可读取的存档。');
  if (raw.version!==1 && raw.version!==2 && raw.version!==3 && raw.version!==4 && raw.version!==5 &&
      raw.version!==6 && raw.version!==7 && raw.version!==8 && raw.version!==9 && raw.version!==10 &&
      raw.version!==11 && raw.version!==12 && raw.version!==13 && raw.version!==14)
    throw new Error('此存档的版本暂不支持。');
  const record=raw as RecordV1 | RecordV2 | TurnSaveRecord;
  if (record.mapId!==mapId && (record.version>=6 || record.mapId!==baseMapId))
    throw new Error('存档所用舆图与当前舆图不同。');
  const s=record.version===1 ? {...record.state,ownerRevision:0,battleRecords:{}} :
    record.version===2 ? record.state : record.game?.state;
  const validHex=(id: unknown) => Number.isInteger(id) && Boolean(map.hexes[Number(id)]);
  const validSide=(side: Owner)=>side!=='sea' && owners.has(side);
  if (!s || !Number.isInteger(s.day) || s.day<0 || !Number.isInteger(s.rng) || !Object.hasOwn(CAB,s.cab) ||
      !Array.isArray(s.owner) || ![map.hexes.length,baseHexCount].includes(s.owner.length) || !s.owner.every(o=>owners.has(o)) ||
      !Array.isArray(s.armies) || !Array.isArray(s.cities) || !Array.isArray(s.log) || !Array.isArray(s.sched) ||
      ![s.taicang,s.neitang,s.minxin,s.wending,s.weiwang,s.arrears].every(Number.isFinite) ||
      !s.generals || !s.battleRecords || !Array.isArray(s.bat) || !s.bat.every(validHex) ||
      !s.log.every(l=>l && typeof l.d==='string' && typeof l.m==='string' && typeof l.c==='string' &&
        (logKinds.has(l.kind) || (record.version<5 && l.kind===undefined))) ||
      !s.cities.every(c=>c && typeof c.id==='string' && typeof c.n==='string' && validSide(c.own) && validHex(c.h)) ||
      !s.cities.some(c=>c.id==='jingshi') ||
      !s.armies.every(a=>a && Number.isSafeInteger(a.id) && typeof a.name==='string' && validSide(a.own) &&
        validHex(a.hex) && validHex(a.home) && Array.isArray(a.path) && a.path.every(validHex) &&
        (!a.gen || Object.hasOwn(s.generals,a.gen)) && (!a.deputy || Object.hasOwn(s.generals,a.deputy)) &&
        (!a.comp || Object.entries(a.comp).every(([type,n])=>Object.hasOwn(troopTypes,type) && Number.isFinite(n) && n>=0))) ||
      (s.modal && s.modal!=='end' && !eventById(s.modal))) throw new Error('存档内容不完整。');
  if (record.version===1 || record.version===2) {
    const copy=structuredClone(s);
    migrateLog(copy);
    const migrated=importTurnGame(copy);
    resumeWithCities(migrated);
    resumeWithSupply(migrated);
    resumeWithMilitary(migrated);
    resumeWithTroopBalance(migrated);
    resumeWithPolitics(migrated);
    resumeWithPoliticalReview(migrated);
    return migrated;
  }
  const {game}=record;
  if (game.turnDays!==TURN_DAYS) throw new Error('此存档来自非周制试验版，无法按周恢复。原档仍保留。');
  if (!Number.isSafeInteger(game.turn) || game.turn<1 ||
      !Array.isArray(game.history) || !Array.isArray(game.pendingCommands) || !game.origin ||
      !Array.isArray(game.reviews) || !Array.isArray(game.interrupts) || !Array.isArray(game.eventQueue) ||
      !game.eventQueue.every(letter=>letter && Number.isSafeInteger(letter.day) && eventById(letter.id)) ||
      (game.startDay!==null && !Array.isArray(game.chronicle?.frames)))
    throw new Error('存档缺少回合信息。');
  const copy=structuredClone(game);
  if (record.version<5) {
    migrateLog(copy.state);
    if ('checkpoint' in copy.origin) migrateLog(copy.origin.checkpoint);
  }
  if (record.version===3 && copy.phase==='planning') copy.pendingCommands=migrateDraftCommands(copy.state,copy.pendingCommands);
  if (record.version<6) resumeWithCities(copy);
  if (record.version<8) resumeWithSupply(copy);
  if (record.version<11) resumeWithMilitary(copy);
  if (record.version<12) resumeWithTroopBalance(copy);
  if (record.version<13) resumeWithPolitics(copy);
  if (record.version<14) resumeWithPoliticalReview(copy);
  return copy;
}

function connect(): Promise<IDBDatabase> {
  const previewVersion = typeof document !== 'undefined' &&
    document.querySelector<HTMLMetaElement>('meta[name="dadada-game-preview"]')?.content === 'yes'
    ? document.querySelector<HTMLMetaElement>('meta[name="dadada-game-version"]')?.content : undefined;
  const database = previewVersion ? 'chongzhen-simulator-preview-' + previewVersion : 'chongzhen-simulator';
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    request.onupgradeneeded=()=>{
      if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName);
    };
    request.onerror=()=>reject(new Error('此浏览器无法打开存档库。'));
    request.onblocked=()=>reject(new Error('存档库被另一标签页占用。'));
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}

async function writeSave(record: TurnSaveRecord,slot: SaveSlot): Promise<void> {
  const db=await connect();
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(storeName,'readwrite');
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(new Error('写入失败，原有存档未替换。'));
      tx.objectStore(storeName).put(record,slot);
    });
  } finally { db.close(); }
}
export function saveGame(game: SavedGame,slot: SaveSlot='manual'): Promise<void> {
  if (slot==='auto' && (game.state.over || game.phase!=='planning')) return Promise.resolve();
  const record=encodeSave(game);
  if (slot==='manual') return writeSave(record,slot);
  const job=autoWrite.then(()=>writeSave(record,slot));
  autoWrite=job.catch(()=>{});
  return job;
}
async function readSaves(slots: readonly SaveSlot[]): Promise<unknown[]> {
  const db=await connect();
  try {
    return await new Promise<unknown[]>((resolve,reject)=>{
      const tx=db.transaction(storeName,'readonly');
      const requests=slots.map(slot=>tx.objectStore(storeName).get(slot));
      tx.oncomplete=()=>resolve(requests.map(request=>request.result));
      tx.onabort=()=>reject(new Error('读取存档失败。'));
    });
  } finally { db.close(); }
}
export async function loadGame(slot: SaveSlot='manual'): Promise<SavedGame> {
  if (slot==='auto') await autoWrite;
  const [raw]=await readSaves([slot]);
  return migrateSave(raw);
}
export async function listSaves(): Promise<SaveSummaries> {
  await autoWrite;
  const raw=await readSaves(saveSlots);
  const slots: SaveSummaries={manual:null,auto:null};
  for (const [i,slot] of saveSlots.entries()) {
    if (raw[i]===undefined) continue;
    try {
      const game=migrateSave(raw[i]);
      slots[slot]={day:game.state.day,turn:game.turn};
    } catch (error) {
      slots[slot]=error instanceof Error?error.message:'此卷无法读取。';
    }
  }
  return slots;
}
