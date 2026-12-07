import { clamp } from '../sim/balance.ts';
import { map } from '../sim/map.ts';
import { SIDE, type GameState } from '../sim/state.ts';
import { hexVertices, sheetHeight, sheetWidth } from './terrain.ts';
import { cartography as C } from './theme.ts';

export function createOverview(canvas: HTMLCanvasElement) {
  const base=document.createElement('canvas');
  base.width=canvas.width; base.height=canvas.height;
  const context=canvas.getContext('2d')!, ink=base.getContext('2d')!;
  const scale=Math.min((canvas.width-12)/sheetWidth,(canvas.height-12)/sheetHeight);
  const left=(canvas.width-sheetWidth*scale)/2, top=(canvas.height-sheetHeight*scale)/2;
  let owners: GameState['owner'] | undefined, revision=-1;
  function draw(s: GameState,bounds: readonly [number,number,number,number]) {
    if (s.owner!==owners || s.ownerRevision!==revision) {
      owners=s.owner; revision=s.ownerRevision;
      ink.fillStyle=C.desk;
      ink.fillRect(0,0,base.width,base.height);
      ink.fillStyle=C.waterDark;
      ink.fillRect(left,top,sheetWidth*scale,sheetHeight*scale);
      for (const h of map.hexes) {
        const side=s.owner[h.i];
        if (!side || side==='sea') continue;
        const points=hexVertices(left+h.x*scale,top+h.y*scale,map.edge*scale*1.02);
        ink.beginPath();
        ink.moveTo(points[0],points[1]);
        for (let i=2;i<points.length;i+=2) ink.lineTo(points[i],points[i+1]);
        ink.fillStyle=SIDE[side].c;
        ink.fill();
      }
      ink.fillStyle=C.paper;
      for (const city of s.cities) {
        const h=map.hexes[city.h];
        const size=city.id==='jingshi'?5:city.fort>=4?3:2;
        ink.fillRect(left+h.x*scale-size/2,top+h.y*scale-size/2,size,size);
      }
    }
    context.drawImage(base,0,0);
    const [x1,y1,x2,y2]=bounds;
    const x=clamp(x1,0,sheetWidth), y=clamp(y1,0,sheetHeight);
    const w=clamp(x2,0,sheetWidth)-x, h=clamp(y2,0,sheetHeight)-y;
    if (w>0 && h>0) {
      context.strokeStyle=C.paper;
      context.lineWidth=2;
      context.strokeRect(left+x*scale,top+y*scale,w*scale,h*scale);
    }
  }
  return {
    draw,
    point(event: MouseEvent) {
      const r=canvas.getBoundingClientRect();
      return [
        clamp(((event.clientX-r.left)*canvas.width/r.width-left)/scale,0,sheetWidth),
        clamp(((event.clientY-r.top)*canvas.height/r.height-top)/scale,0,sheetHeight),
      ] as const;
    },
  };
}
