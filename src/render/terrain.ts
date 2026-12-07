import { Container, Sprite, Texture } from 'pixi.js';
import art from '../data/map-art.json' with { type: 'json' };
import riversGeoJSON from '../../scripts/geo/ming_rivers.geojson?raw';
import wallGeoJSON from '../../scripts/geo/ming_wall.geojson?raw';
import { clamp } from '../sim/balance.ts';
import { map, SQ3, T, type Hex, type Owner } from '../sim/map.ts';
import { cartography as C } from './theme.ts';
import { SIDE } from '../sim/state.ts';

const resolution = 150;
const tilePixels = 1024;
const tileSide = tilePixels / resolution;
const E = [[1,2],[0,1],[5,0],[4,5],[3,4],[2,3]];
const detail = map.edge / .16;
const vertices = Array.from({length:6},(_,i) => {
  const angle = (-90 + 60*i) * Math.PI / 180;
  return [Math.cos(angle),Math.sin(angle)];
});
export const hexVertices = (x: number,y: number,scale: number) =>
  vertices.flatMap(([vx,vy]) => [x+vx*scale,y+vy*scale]);
function hexPath(c: CanvasRenderingContext2D, h: Hex, scale: number) {
  c.beginPath();
  for (const [vx,vy] of vertices) c.lineTo(h.x+vx*scale,h.y+vy*scale);
  c.closePath();
}
function noise(i: number): number {
  const n = Math.sin(i*127.1+311.7)*43758.5453;
  return n - Math.floor(n);
}
function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1),16);
  return 'rgb(' + [n>>16,n>>8&255,n&255].map(v => clamp(v+amount,0,255)|0).join(',') + ')';
}

function terrainIcon(c: CanvasRenderingContext2D,h: Hex) {
  const offset = (noise(h.i)-.5)*.04;
  c.save();
  c.translate(h.x,h.y);
  c.scale(detail,detail);
  if (h.terrain === 'mount' || h.terrain === 'plateau') {
    for (const [dx,size] of [[-.045,.07],[.04,.055]]) {
      const x = dx+offset, y = .035, top = y-size*1.25;
      c.beginPath(); c.moveTo(x-size,y); c.lineTo(x,top); c.lineTo(x+size,y); c.closePath();
      c.fillStyle = '#8c7550'; c.fill();
      c.beginPath(); c.moveTo(x,top); c.lineTo(x+size,y); c.lineTo(x+size*.2,y); c.closePath();
      c.fillStyle = '#6e5a3c'; c.fill();
      c.lineWidth = .006; c.strokeStyle = '#5a4830';
      c.beginPath(); c.moveTo(x-size,y); c.lineTo(x,top); c.lineTo(x+size,y); c.stroke();
      c.lineWidth=.004; c.strokeStyle='#423a2a80';
      c.beginPath();
      c.moveTo(x-size*.44,y-size*.11); c.lineTo(x-size*.08,top+size*.26); c.lineTo(x+size*.26,y-size*.16);
      c.moveTo(x+size*.43,y-size*.11); c.lineTo(x+size*.22,top+size*.48);
      c.stroke();
    }
  } else if (h.terrain === 'hill') {
    c.lineWidth=.007; c.strokeStyle='#8f7748';
    for (const dx of [-.04,.035]) {
      c.beginPath(); c.arc(dx+offset,.03,.035,Math.PI*1.1,Math.PI*1.9); c.stroke();
    }
  } else if (h.terrain === 'steppe') {
    c.lineWidth=.005; c.strokeStyle='#7f8a55';
    for (const [dx,dy] of [[-.05,0],[0,.04],[.05,-.01]]) {
      c.beginPath(); c.moveTo(dx+offset-.01,dy); c.lineTo(dx+offset,dy-.025); c.lineTo(dx+offset+.01,dy); c.stroke();
    }
  } else if (h.terrain === 'desert') {
    c.fillStyle='#b99a5c';
    for (let k=0;k<5;k++) {
      c.beginPath(); c.arc((noise(h.i+k)-.5)*.16,(noise(h.i*7+k)-.5)*.14,.006,0,Math.PI*2); c.fill();
    }
  }
  c.restore();
}

const outline = (c: CanvasRenderingContext2D, points: number[][], width: number, color: string, dash: number[] = []) => {
  c.beginPath();
  for (const [x,y] of points) c.lineTo(x,y);
  c.lineWidth=width; c.strokeStyle=color; c.setLineDash(dash); c.lineJoin='round'; c.lineCap='round'; c.stroke(); c.setLineDash([]);
};
const projected = (line: number[][]) => line.map(([lon,lat]) => map.project(lon,lat));
export const sheetWidth = (map.cols+1)*map.edge*SQ3;
export const sheetHeight = (map.rows*1.5+1)*map.edge;
const w=sheetWidth, h=sheetHeight;

interface LineFeature {properties: {kind?: string}; geometry: {coordinates: number[][]}}
const readLines = (source: string): LineFeature[] => JSON.parse(source).features;
const realRivers = readLines(riversGeoJSON).map(f=>({points:projected(f.geometry.coordinates),canal:f.properties.kind==='canal'}));
const realWall = projected(readLines(wallGeoJSON)[0].geometry.coordinates);

function drawTerrain(c: CanvasRenderingContext2D, hexes: Hex[]) {
  const sea = c.createLinearGradient(0,0,w,h);
  sea.addColorStop(0,C.waterLight); sea.addColorStop(1,C.waterDark);
  c.fillStyle=sea; c.fillRect(0,0,w,h);
  for (const cell of hexes) {
    hexPath(c,cell,map.edge*1.01);
    c.fillStyle=shade(T[cell.terrain].c,(noise(cell.i*3)-.5)*14);
    c.fill();
  }
  c.lineWidth=.004*detail; c.strokeStyle=C.gridInk;
  for (const cell of hexes) { hexPath(c,cell,map.edge); c.stroke(); }
  c.lineWidth=.016*detail; c.strokeStyle=C.coastInk; c.lineCap='round';
  c.beginPath();
  for (const cell of hexes) {
    const points=hexVertices(cell.x,cell.y,map.edge);
    for (const [index,[a,b]] of E.entries()) {
      if (map.hexes[cell.nd[index]]?.terrain!=='sea') continue;
      c.moveTo(points[2*a],points[2*a+1]); c.lineTo(points[2*b],points[2*b+1]);
    }
  }
  c.stroke();
  for (const cell of hexes) terrainIcon(c,cell);
  if (map.source==='gis') {
    for (const {points,canal} of realRivers) {
      outline(c,points,canal?.02:.035,canal?C.canal:C.river,canal?[.05,.035]:[]);
    }
  } else {
    outline(c,projected(art.yellow),.05,C.river);
    outline(c,projected(art.liao),.035,C.river);
    outline(c,projected(art.wei),.03,C.river);
    outline(c,projected(art.canal),.02,C.canal,[.05,.035]);
  }
  const wall=map.source==='gis'?realWall:projected(art.wall);
  outline(c,wall,.032,C.wallInk); outline(c,wall,.016,C.wallHighlight);
  c.fillStyle=C.wallInk;
  for (let i=1;i<wall.length;i++) {
    const [a,b]=wall[i-1],[x,y]=wall[i], n=Math.floor(Math.hypot(x-a,y-b)/.09);
    for (let k=0;k<n;k++) c.fillRect(a+(x-a)*k/n-.011,b+(y-b)*k/n-.03,.022,.022);
  }
}

interface TileLayer { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; sprite: Sprite }
interface Tile { x: number; y: number; hexes: Hex[]; base: TileLayer; top: TileLayer }
export function createTerrainLayers() {
  const terrain = new Container(), control = new Container(), tiles: Tile[] = [];
  let previous: Owner[] = [];
  const makeLayer = (container: Container,x: number,y: number,width: number,height: number): TileLayer => {
    const canvas = document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const context=canvas.getContext('2d')!;
    context.setTransform(resolution,0,0,resolution,-x*resolution,-y*resolution);
    const sprite=new Sprite(Texture.from(canvas));
    sprite.position.set(x,y);
    sprite.scale.set(1/resolution);
    container.addChild(sprite);
    return {canvas,context,sprite};
  };
  const land = map.hexes.filter(cell => cell.terrain !== 'sea');
  for (let y=0;y<h;y+=tileSide) for (let x=0;x<w;x+=tileSide) {
    const width=Math.min(tilePixels,Math.ceil((w-x)*resolution)),height=Math.min(tilePixels,Math.ceil((h-y)*resolution));
    const margin = map.edge*1.3;
    const hexes=land.filter(cell => cell.x>=x-margin && cell.x<=x+tileSide+margin && cell.y>=y-margin && cell.y<=y+tileSide+margin);
    const base=makeLayer(terrain,x,y,width,height);
    drawTerrain(base.context,hexes);
    tiles.push({x,y,hexes,base,top:makeLayer(control,x,y,width,height)});
  }

  function repaint(owners: Owner[]) {
    for (const {x,y,hexes,top} of tiles) {
      if (previous.length && !hexes.some(cell => previous[cell.i] !== owners[cell.i] || cell.n.some(n => previous[n] !== owners[n]))) continue;
      const c=top.context;
      c.clearRect(x,y,top.canvas.width/resolution,top.canvas.height/resolution);
      for (const cell of hexes) {
        const owner=owners[cell.i];
        if (!owner || owner==='sea') continue;
        hexPath(c,cell,map.edge*1.01);
        c.fillStyle=SIDE[owner].c+'31'; c.fill();
      }
      c.lineCap='round';
      c.lineWidth=.028*detail;
      for (const cell of hexes) {
        const owner=owners[cell.i];
        if (!owner || owner==='sea') continue;
        const points=hexVertices(cell.x,cell.y,map.edge*.9);
        c.strokeStyle=SIDE[owner].c;
        for (const [index,[a,b]] of E.entries()) {
          const neighbor=owners[cell.nd[index]];
          if (!neighbor || neighbor==='sea' || neighbor===owner) continue;
          c.beginPath(); c.moveTo(points[2*a],points[2*a+1]); c.lineTo(points[2*b],points[2*b+1]); c.stroke();
        }
      }
      top.sprite.texture.source.update();
    }
    previous=owners.slice();
  }
  function clip(left: number,top: number,right: number,bottom: number) {
    for (const tile of tiles) {
      const visible=tile.x<=right && tile.y<=bottom && tile.x+tileSide>=left && tile.y+tileSide>=top;
      tile.base.sprite.renderable=visible;
      tile.top.sprite.renderable=visible;
    }
  }
  return {terrain,control,repaint,clip};
}
