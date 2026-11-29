import { paintOp } from './fog';
import { mapFootprints, sceneRect, snapTokenCenter } from './geometry';
import type { FogOp, GridSettings, SceneMeta, Vec } from '../types';

/** Intersect the final manual reveals for every player. Scouting and grey memory are personal. */
export function placementGround(meta: SceneMeta, ops: [string,FogOp][], viewers: string[], size: number, gridAt: (p:Vec)=>GridSettings) {
  const visibleMeta = {...meta,maps:meta.maps.filter(m=>m.show)};
  const bounds = sceneRect(visibleMeta) ?? {x:0,y:0,w:2000,h:1500};
  const floors = mapFootprints(visibleMeta);
  if (!floors.length && !meta.maps.length) floors.push(bounds);
  const onMap = (p:Vec) => floors.some(r=>p.x>=r.x && p.y>=r.y && p.x<r.x+r.w && p.y<r.y+r.h);
  const snap = (p:Vec) => { const g=gridAt(p); return g.snap ? snapTokenCenter(g,size,p) : p; };
  const edits = meta.fog.enabled ? ops.map(([,op])=>op).filter(op=>op.m!=='x') : [];
  const baseHidden = meta.fog.enabled && meta.fog.base==='hidden';
  if (!edits.length) return {any:!baseHidden && floors.length>0,allows:(p:Vec)=>!baseHidden && onMap(p),onMap,snap};

  const scale = Math.min(1,2048/Math.max(bounds.w,bounds.h));
  const canvas = document.createElement('canvas');
  canvas.width=Math.ceil(bounds.w*scale); canvas.height=Math.ceil(bounds.h*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const {width,height}=canvas;
  const clear=new Uint8Array(width*height).fill(1);
  const audiences=edits.some(op=>op.players) ? viewers : [''];
  for (const uid of audiences) {
    const fill = (hidden:boolean) => {
      ctx.clearRect(0,0,width,height);
      if (hidden) ctx.fillRect(0,0,width,height);
    };
    fill(baseHidden);
    for (const op of edits) {
      if (op.players && !op.players.includes(uid)) continue;
      if (op.t==='all') fill(op.m==='h');
      else paintOp(ctx,op,bounds,scale);
    }
    const pixels=ctx.getImageData(0,0,width,height).data;
    for (let i=0;i<clear.length;i++) if (pixels[4*i+3]>127) clear[i]=0;
  }
  const allows = (p:Vec) => onMap(p) && !!clear[Math.floor((p.y-bounds.y)*scale)*width+Math.floor((p.x-bounds.x)*scale)];
  // A thin exposed edge may contain no legal snapped token center.
  let any=false;
  for (let i=0;i<clear.length && !any;i++) if (clear[i]) {
    const p={x:bounds.x+(i%width+.5)/scale,y:bounds.y+(Math.floor(i/width)+.5)/scale};
    any=allows(snap(p));
  }
  return {any,allows,onMap,snap};
}
