// Keep Pixi's WebGL uniform updates compatible with the portal's script policy.
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Text, type TextStyleOptions } from 'pixi.js';
import art from '../data/map-art.json' with { type: 'json' };
import { clamp } from '../sim/balance.ts';
import { map } from '../sim/map.ts';
import { marchForecast } from '../sim/movement.ts';
import { stanceOf, stances } from '../sim/stances.ts';
import { movementCost } from '../sim/pathfind.ts';
import { SIDE, type Army, type GameState } from '../sim/state.ts';
import { supplyOf } from '../sim/supply.ts';
import { createTerrainLayers, hexVertices, sheetHeight, sheetWidth } from './terrain.ts';
import { cartography as C, unitCounter as U } from './theme.ts';

export interface Selection { armies: number[]; hex: number }
export interface PlanView {
  draftMoves: ReadonlySet<number>; days: number;
  preview?: {target: number; armies: Army[]};
  warned?: ReadonlySet<number>;
}
export interface PlaybackView {previous: Army[]; progress: number}
interface Counter { id: number; x: number; y: number; w: number; h: number }
const badges = {ming:'明',jin:'金',liu:'寇',mongol:'蒙',korea:'朝'};
const supplyInk={fed:'#4B7946',edge:'#B88A28',short:'#A9372B',forage:'#4B7946'} as const;
const regions = art.regions.map(([name,lon,lat]) => [name as string,...map.project(Number(lon),Number(lat))] as const);
type LabelStyle = {fill: string; fontSize: number; stroke?: string; weight?: TextStyleOptions['fontWeight']; family?: 'heading'|'body'};

function pos(a: Army): [number,number] {
  const from = map.hexes[a.hex], to = map.hexes[a.path[0]];
  if (!to || a.prog<=0) return [from.x,from.y];
  const t=clamp(a.prog/movementCost(a.own,to.i),0,.95);
  return [from.x+(to.x-from.x)*t,from.y+(to.y-from.y)*t];
}

export async function createMapRenderer(host: HTMLElement) {
  const app = new Application();
  await app.init({preference:'webgl',background:C.desk,autoStart:false,antialias:true,autoDensity:true,
    resolution:Math.min(devicePixelRatio || 1,2),width:Math.max(1,host.clientWidth),height:Math.max(1,host.clientHeight)});
  const canvas = app.canvas;
  canvas.setAttribute('aria-label','六角舆图');
  canvas.tabIndex=0;
  canvas.style.touchAction='none';
  host.appendChild(canvas);
  const maps=createTerrainLayers(), geography=new Container(), marks=new Graphics(), labels=new Container();
  const supplyTint=new Graphics();
  supplyTint.visible=false;
  geography.addChild(maps.terrain,maps.control,supplyTint);
  app.stage.addChild(geography,marks,labels);
  const camera={x:0,y:0,z:60};
  let width=host.clientWidth,height=host.clientHeight;
  let previous: GameState['owner'] | undefined, revision=-1, counters: Counter[]=[];
  let paintedCoverage:NonNullable<NonNullable<GameState['supply']>['weekly']>['coverage']|undefined;
  const texts=new Map<string,Text>(), visible=new Set<string>();
  function label(id: string,value: string,x: number,y: number,style: LabelStyle) {
    let text=texts.get(id);
    if (!text) {
      text=new Text({text:value,style:{fontFamily:[...C[style.family ?? 'heading']],fontSize:style.fontSize,fill:style.fill,fontWeight:style.weight ?? '600',
        stroke:style.stroke ? {color:style.stroke,width:3,join:'round'} : undefined},resolution:Math.min(devicePixelRatio || 1,2)});
      text.anchor.set(.5);
      texts.set(id,text);
      labels.addChild(text);
    } else {
      if (text.text!==value) text.text=value;
      if (text.style.fontSize!==style.fontSize) text.style.fontSize=style.fontSize;
    }
    text.position.set(x,y);
    text.visible=true;
    visible.add(id);
    return text;
  }
  function resize() {
    width=Math.max(1,host.clientWidth); height=Math.max(1,host.clientHeight);
    app.renderer.resize(width,height);
  }
  const screen=(x: number,y: number): [number,number] => [(x-camera.x)*camera.z+width/2,(y-camera.y)*camera.z+height/2];
  const world=(x: number,y: number): [number,number] => [(x-width/2)/camera.z+camera.x,(y-height/2)/camera.z+camera.y];
  const bounds=()=>[...world(0,0),...world(width,height)] as const;
  const fitZoom=()=>clamp(Math.min((width-20)/sheetWidth,(height-20)/sheetHeight),1,260);
  function fit() {
    camera.x=sheetWidth/2; camera.y=sheetHeight/2; camera.z=fitZoom();
  }
  function center(id: number,z=camera.z) {
    const h=map.hexes[id];
    camera.x=h.x; camera.y=h.y; camera.z=z;
  }
  function zoom(factor: number,x=width/2,y=height/2) {
    const [wx,wy]=world(x,y);
    camera.z=clamp(camera.z*factor,Math.min(fitZoom(),28),260);
    const [nx,ny]=world(x,y);
    camera.x+=wx-nx; camera.y+=wy-ny;
  }
  const isVisible=(x: number,y: number,margin: number) => x>=-margin && x<=width+margin && y>=-margin && y<=height+margin;
  function highlight(id: number,scale: number,color: string,border: number) {
    const h=map.hexes[id];
    if (!h) return;
    const [x,y]=screen(h.x,h.y);
    marks.poly(hexVertices(x,y,map.edge*camera.z*scale)).stroke({color,width:border});
  }
  function route(a: Army, selected: boolean, draft: boolean, preview=false) {
    const points = [screen(...pos(a)),...a.path.map(id => screen(map.hexes[id].x,map.hexes[id].y))];
    if (!draft) {
      marks.moveTo(...points[0]);
      for (const point of points.slice(1)) marks.lineTo(...point);
      marks.stroke({color:C.path,width:1.6,alpha:.75});
      return;
    }
    let carry=0;
    for (let index=1;index<points.length;index++) {
      const [x,y]=points[index-1],[nx,ny]=points[index], length=Math.hypot(nx-x,ny-y);
      for (let d=-carry;d<length;d+=10) {
        const from=Math.max(0,d), to=Math.min(length,d+6);
        if (to<=from) continue;
        marks.moveTo(x+(nx-x)*from/length,y+(ny-y)*from/length).lineTo(x+(nx-x)*to/length,y+(ny-y)*to/length);
      }
      carry=(carry+length)%10;
    }
    const color=preview?C.preview:selected?C.hover:C.path;
    marks.stroke({color,width:selected?3:1.5,alpha:selected?1:.55});
    marks.circle(...points.at(-1)!,4).fill(color);
  }

  function forecast(a: Army, plan: PlanView) {
    const stops=new Map<number,number[]>();
    for (const [i,hex] of marchForecast(a,plan.days).entries()) {
      const parts=stops.get(hex) ?? [];
      parts.push(i+1); stops.set(hex,parts);
    }
    for (const [hex,numbers] of stops) {
      const [x,y]=screen(map.hexes[hex].x,map.hexes[hex].y);
      if (!isVisible(x,y,40)) continue;
      marks.circle(x,y,6).fill({color:C.surface,alpha:.78}).stroke({color:C.path,width:1.5});
      const first=numbers.includes(1);
      if (first) {
        marks.roundRect(x-19,y+10,38,17,3).fill({color:C.surface,alpha:.8}).stroke({color:C.gold,width:1,alpha:.85});
        label(`ghost:${a.id}:${hex}`,'明 '+(a.sol/1e4).toFixed(1),x,y+18,{fill:C.hover,fontSize:11,family:'body'}).alpha=.82;
      }
      label(`forecast:${a.id}:${hex}`,numbers.join('/')+'周',x+13,y-9,{fill:C.path,stroke:C.pathInk,fontSize:11,family:'body'});
    }
  }

  const passHexes=map.hexes.filter(h => h.pass);
  function draw(s: GameState,sel: Selection,hover: number,time: number,plan?: PlanView,playback?: PlaybackView) {
    if (s.owner!==previous || s.ownerRevision!==revision) {
      maps.repaint(s.owner); previous=s.owner; revision=s.ownerRevision;
    }
    maps.clip(...world(0,0),...world(width,height));
    geography.scale.set(camera.z);
    geography.position.set(width/2-camera.x*camera.z,height/2-camera.y*camera.z);
    marks.clear(); visible.clear(); counters=[];
    if (supplyTint.visible && paintedCoverage!==s.supply?.weekly?.coverage) {
      paintedCoverage=s.supply?.weekly?.coverage;
      supplyTint.clear();
      for (const status of ['fed','edge'] as const) {
        const cells=paintedCoverage?.[status];
        if (!cells?.length) continue;
        for (const id of cells) {
          const h=map.hexes[id];
          supplyTint.poly(hexVertices(h.x,h.y,map.edge*.94));
        }
        supplyTint.fill({color:supplyInk[status],alpha:.27});
      }
    }
    for (const a of s.armies) {
      const info=supplyOf(s,a);
      if (!info) continue;
      const selected=sel.armies.includes(a.id);
      if (supplyTint.visible || selected) highlight(a.hex,.8,supplyInk[info.status],2);
      if (!selected || !info.path || info.path.length<2) continue;
      for (const [i,id] of info.path.entries()) {
        const h=map.hexes[id],[x,y]=screen(h.x,h.y);
        if (i===0) marks.moveTo(x,y);
        else marks.lineTo(x,y);
      }
      marks.stroke({color:supplyInk[info.status],width:2.5,alpha:.92});
    }
    highlight(hover,.98,C.hover,1.5); highlight(sel.hex,.95,C.gold,2.5);
    const candidate=plan?.preview;
    if (plan) for (const a of s.armies) {
      if (a.own!=='ming' || !a.path.length) continue;
      if (candidate?.armies.some(other=>other.id===a.id)) continue;
      const selected=sel.armies.includes(a.id), draft=plan.draftMoves.has(a.id);
      if (selected || draft) route(a,selected,draft);
      if (selected) forecast(a,plan);
    }
    if (plan && candidate) {
      highlight(candidate.target,.95,C.preview,3);
      for (const a of candidate.armies) {
        if (!a.path.length) continue;
        route(a,true,true,true);
        forecast(a,plan);
      }
    }
    for (const [n,x,y] of regions) {
      const [sx,sy]=screen(x,y);
      if (isVisible(sx,sy,90)) label('region:'+n,[...n].join(' '),sx,sy,{fontSize:clamp(camera.z*.22,13,30),fill:C.regionInk}).alpha=.28;
    }
    const cityHexes=new Set(s.cities.map(c=>c.h));
    for (const city of s.cities) {
      const h=map.hexes[city.h],[x,y]=screen(h.x,h.y),capital=city.id==='jingshi'||city.development?.rank==='jing';
      const big=capital || city.development?.rank==='fu' || city.fort>=4;
      if (!isVisible(x,y,50) || (!big && camera.z<45)) continue;
      const size=capital?7:big?5:3.5, owner=s.owner[city.h];
      if (capital) {
        const star=Array.from({length:10},(_,i)=>{
          const angle=-Math.PI/2+i*Math.PI/5, radius=size*(i%2?.45:1.2);
          return [x+radius*Math.cos(angle),y+radius*Math.sin(angle)];
        }).flat();
        marks.poly(star);
      } else if (big && camera.z>=62) {
        marks.poly([x-8,y+5,x-8,y-2,x-5,y-2,x-5,y-6,x+5,y-6,x+5,y-2,x+8,y-2,x+8,y+5]);
      } else marks.rect(x-size,y-size,size*2,size*2);
      marks.fill(owner==='sea'?C.mutedInk:SIDE[owner].c).stroke({color:C.ink,width:1.5});
      label('city:'+city.id,city.n,x,y+size+10,{fill:C.ink,stroke:C.paper,fontSize:big?14:12});
      if (city.siege>0) {
        marks.rect(x-14,y-size-9,28,5).fill(C.ink);
        marks.rect(x-14,y-size-9,28*city.siege,5).fill(C.alarmLight);
      }
    }
    if (camera.z>=55) for (const h of passHexes) {
      const [x,y]=screen(h.x,h.y);
      if (!cityHexes.has(h.i) && isVisible(x,y,40)) label('pass:'+h.i,h.pass!,x,y-10,{fill:C.mutedInk,stroke:C.paper,fontSize:12});
    }
    for (const id of s.bat) {
      const h=map.hexes[id],[x,y]=screen(h.x,h.y);
      if (isVisible(x,y,44)) label('battle:'+id,'战',x,y-24,{fill:C.path,stroke:C.warning,fontSize:17,weight:'bold'}).rotation=Math.sin(time/300)*.15;
    }
    const stacks=new Map<number,number>();
    const past=playback && new Map(playback.previous.map(a=>[a.id,a]));
    for (const a of s.armies) {
      const stack=stacks.get(a.hex) ?? 0;
      stacks.set(a.hex,stack+1);
      const [destinationX,destinationY]=pos(a), previousArmy=past && past.get(a.id);
      const [fromX,fromY]=previousArmy?pos(previousArmy):[destinationX,destinationY];
      const t=playback?.progress ?? 1;
      const [mx,my]=screen(fromX+(destinationX-fromX)*t,fromY+(destinationY-fromY)*t);
      let centerY=my-U.centerOffset-stack*U.stackSpacing;
      if (!isVisible(mx,centerY,60)) continue;
      let raised=0;
      while (raised<2 && centerY>U.stackSpacing+U.height &&
        counters.some(other=>Math.abs(mx-other.x-U.width/2)<U.width &&
          Math.abs(centerY-other.y-U.height/2)<U.height)) {
        centerY-=U.stackSpacing;
        raised++;
      }
      const x=mx-U.width/2,y=centerY-U.height/2,selected=sel.armies.includes(a.id);
      const strengthWidth=U.width-U.factionWidth, moraleY=y+U.height-U.barHeight-1;
      if (raised) marks.moveTo(mx,my-4).lineTo(mx,y+U.height).stroke({color:C.ink,width:1,alpha:.68});
      marks.roundRect(x+2,y+2,U.width,U.height,U.radius).fill({color:C.counterShadow,alpha:.48});
      marks.roundRect(x,y,U.width,U.height,U.radius).fill(C.paper);
      marks.roundRect(x,y,U.factionWidth,U.height,U.radius).fill(SIDE[a.own].c);
      marks.rect(x+U.factionWidth-4,y+1,4,U.height-2).fill(SIDE[a.own].c);
      marks.rect(x+U.factionWidth,moraleY,strengthWidth-2,U.barHeight).fill(C.moraleTrack);
      marks.rect(x+U.factionWidth,moraleY,(strengthWidth-2)*clamp(a.mor),U.barHeight).fill(a.routed>0?C.warning:C.positive);
      if (plan?.warned?.has(a.id)) {
        marks.roundRect(x-3,y-3,U.width+6,U.height+6,U.radius).stroke({color:C.alarmLight,width:3});
      }
      marks.roundRect(x,y,U.width,U.height,U.radius).stroke({color:selected?C.path:C.ink,width:selected?2.5:1});
      label('army-side:'+a.id,badges[a.own],x+U.factionWidth/2,centerY,{fill:C.hover,fontSize:11,weight:'bold',family:'body'});
      label('army-size:'+a.id,(a.sol/1e4).toFixed(1)+'万',x+U.factionWidth+strengthWidth/2,centerY-1,{fill:C.ink,fontSize:11,weight:'700',family:'body'});
      if (a.own==='ming') {
        marks.roundRect(x-4,y-7,13,13,2).fill(C.surface).stroke({color:C.gold,width:.7});
        label('army-stance:'+a.id,stances[stanceOf(a)].mark,x+2.5,y-.5,{fill:C.path,fontSize:9,weight:'bold',family:'body'});
      }
      if (a.gen && (selected || camera.z>=U.generalZoom)) {
        label('army-gen:'+a.id,s.generals[a.gen].n,mx,y-8,{fill:C.hover,stroke:C.surface,fontSize:11});
      }
      counters.push({id:a.id,x,y,w:U.width,h:U.height});
    }
    for (const [id,text] of texts) if (!visible.has(id)) {
      text.visible=false;
      if (id.startsWith('battle:') || id.startsWith('ghost:') || id.startsWith('forecast:') || (id.startsWith('army-') && !s.armies.some(a=>a.id===Number(id.split(':')[1])))) {
        text.destroy(); texts.delete(id);
      }
    }
    app.render();
  }
  function refreshLabels() {
    for (const text of texts.values()) text.destroy();
    texts.clear();
  }
  return {canvas,camera,center,zoom,fit,resize,draw,refreshLabels,bounds,
    showControl:(visible: boolean)=>{ maps.control.renderable=visible; },
    showSupply:(visible:boolean)=>{ supplyTint.visible=visible; },
    pickHex:(x: number,y: number)=>map.pick(...world(x,y)),
    pickArmy(x: number,y: number) {
      for (let i=counters.length-1;i>=0;i--) {
        const c=counters[i];
        if (x>=c.x && x<=c.x+c.w && y>=c.y && y<=c.y+c.h) return c.id;
      }
    }};
}
export type MapRenderer = Awaited<ReturnType<typeof createMapRenderer>>;
