import type { MapRenderer, Selection } from '../render/map.ts';
import { armyById, cityAt, cityById, type GameState } from '../sim/state.ts';
import { element } from './panels.ts';

interface Drag { sx: number; sy: number; cx: number; cy: number; id?: number; moved: boolean; shift: boolean; pointer: number }
type Point = [number,number];
export function mapClickAction(s: GameState,selection: Selection,hex: number): 'inspect'|'preview' {
  const selected=selection.armies.map(id=>armyById(s,id));
  const occupiedCity=cityAt(s,hex) && selected.length>0 && selected.every(a=>a?.hex===hex);
  return !occupiedCity && selected.some(a=>a?.own==='ming')?'preview':'inspect';
}
function pinchMetrics([a,b]: Point[]) {
  return {x:(a[0]+b[0])/2,y:(a[1]+b[1])/2,distance:Math.hypot(a[0]-b[0],a[1]-b[1])};
}
export function bindMapInput(view: MapRenderer,sel: Selection,getState: ()=>GameState,changed: ()=>void,
  setHover: (id: number)=>void, move: (id: number)=>void, preview: (id: number)=>void, blocked: ()=>boolean) {
  const canvas=view.canvas, camera=view.camera;
  let drag: Drag|null=null;
  const fingers=new Map<number,Point>();
  const point=(e: MouseEvent): Point=>{
    const bounds=canvas.getBoundingClientRect();
    return [e.clientX-bounds.left,e.clientY-bounds.top];
  };
  const cancel=()=>{
    drag=null;
    canvas.style.cursor='grab';
  };
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',e=>{
    const [sx,sy]=point(e);
    if (e.pointerType==='touch') {
      fingers.set(e.pointerId,[sx,sy]);
      canvas.setPointerCapture(e.pointerId);
      if (fingers.size>1) { cancel(); setHover(-1); return; }
    }
    if (e.button===2) { if (!blocked()) move(view.pickHex(sx,sy)); return; }
    if (e.button!==0 || drag) return;
    if (e.pointerType!=='touch') canvas.setPointerCapture(e.pointerId);
    drag={sx,sy,cx:camera.x,cy:camera.y,id:blocked()?undefined:view.pickArmy(sx,sy),moved:false,shift:e.shiftKey,pointer:e.pointerId};
  });
  canvas.addEventListener('pointermove',e=>{
    const [sx,sy]=point(e);
    if (fingers.has(e.pointerId)) {
      const points=[...fingers.values()];
      fingers.set(e.pointerId,[sx,sy]);
      if (points.length>1) {
        const from=pinchMetrics(points), to=pinchMetrics([...fingers.values()]);
        camera.x-=(to.x-from.x)/camera.z;
        camera.y-=(to.y-from.y)/camera.z;
        if (from.distance>1 && to.distance>1) view.zoom(to.distance/from.distance,to.x,to.y);
        setHover(-1);
        return;
      }
    }
    if (drag?.pointer===e.pointerId) {
      if (Math.hypot(sx-drag.sx,sy-drag.sy)>7) drag.moved=true;
      if (drag.moved && (drag.id===undefined || e.pointerType==='touch')) {
        camera.x=drag.cx-(sx-drag.sx)/camera.z;
        camera.y=drag.cy-(sy-drag.sy)/camera.z;
        canvas.style.cursor='grabbing';
      }
    }
    setHover(e.pointerType==='touch'?-1:view.pickHex(sx,sy));
  });
  canvas.addEventListener('pointerup',e=>{
    fingers.delete(e.pointerId);
    if (drag?.pointer!==e.pointerId) return;
    const d=drag;
    cancel();
    if (blocked()) return;
    const [x,y]=point(e), id=view.pickHex(x,y), s=getState(), army=d.id===undefined?undefined:armyById(s,d.id);
    if (army) {
      if (d.moved && e.pointerType==='touch') return;
      sel.hex=-1;
      if (d.moved && army.own==='ming') {
        if (!sel.armies.includes(army.id)) sel.armies=[army.id];
        move(id);
        return;
      } else if (d.shift) {
        sel.armies=sel.armies.includes(army.id)?sel.armies.filter(id=>id!==army.id):[...sel.armies,army.id];
      } else sel.armies=[army.id];
    } else if (!d.moved) {
      if (mapClickAction(s,sel,id)==='preview') { preview(id); return; }
      sel.armies=[]; sel.hex=id;
    }
    changed();
  });
  function release(e: PointerEvent) {
    fingers.delete(e.pointerId);
    if (drag?.pointer===e.pointerId) cancel();
  }
  canvas.addEventListener('pointercancel',release);
  canvas.addEventListener('lostpointercapture',release);
  canvas.addEventListener('pointerleave',()=>setHover(-1));
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    view.zoom(Math.exp(-e.deltaY*.0015),...point(e));
    setHover(view.pickHex(...point(e)));
  },{passive:false});
  element('zin').onclick=()=>{ view.zoom(1.3); setHover(-1); };
  element('zout').onclick=()=>{ view.zoom(1/1.3); setHover(-1); };
  element('zhome').onclick=()=>{ view.center(cityById(getState(),'jingshi').h,90); setHover(-1); };
}
