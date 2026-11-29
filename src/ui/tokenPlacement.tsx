import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { mapFootprints, rectContains, snapTokenCenter } from '../core/geometry';
import { placementGround } from '../core/placement';
import type { Board } from '../board/Board';
import type { TableClient } from '../state/client';
import { P } from '../state/paths';
import type { Token, Vec } from '../types';
import type { AssignedPiece } from './assignedTokens';
import { savedFields, tokenFromSaved } from '../core/tokenlib';
import { normalizeToken } from '../core/model';
import { toast, useClient } from './common';

export interface PlacementDraft {sid:string; id:string; token:Partial<Token>; source?:AssignedPiece}

export function TokenPlacement({client,board,draft,onEnd,onCreated}:{
  client:TableClient;board:Board|null;draft:PlacementDraft|null;onEnd:()=>void;onCreated:(id:string)=>void;
}) {
  useClient(client);
  const scene=client.scene, sid=scene?.id;
  const roster=client.fogPlayers().map(p=>client.playerIdentity(p.uid)).sort().join('|');
  const ground=useMemo(()=>draft && scene?.fogReady && scene.meta && draft.sid===sid
    ? placementGround(scene.meta,client.fogOpsSorted(),roster.split('|'),draft.token.size ?? 1,p=>client.gridAt(p)) : null,
    [draft,scene?.meta,scene?.fogReady,scene?.fogRev,roster,sid]);
  const activeDraft=useRef(draft);
  activeDraft.current=draft;
  const mine=P.player(client.tableId,client.uid)+'/placement';
  const waiting=!!draft && ground?.any===false;
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const [retry,setRetry]=useState(0);
  const [failed,setFailed]=useState(false);
  const request=client.isDM && [...client.players.values()].find(p=>p.online && p.placement && p.placement.sid===client.activeSceneId && !p.placement.answer);
  const gm=request || null;
  const req=gm?.placement;
  const own=client.me?.placement;

  useEffect(()=>{
    if (!draft || !waiting) return;
    const value={id:draft.id,sid:draft.sid};
    client.backend.onDisconnectSet(mine,null);
    void client.backend.set(mine,value).catch(e=>{ toast(e.message,'error'); onEnd(); });
    return ()=>{ void client.backend.transaction(mine,old=>old?.id===draft.id ? null : undefined).catch(()=>{}); };
  },[draft,waiting,mine,retry]);

  useEffect(()=>{
    if (draft && (draft.sid!==sid || !client.canDo('create'))) onEnd();
  },[sid,draft,client.settings]);

  async function create(at:Vec) {
    if (!draft || saving.current || !client.canDo('create') || client.viewSceneId!==draft.sid) return;
    saving.current=true; setBusy(true); setFailed(false);
    try {
      let fields=draft.token;
      if (draft.source) {
        const source=draft.source;
        // Look up the current assignment again after waiting for the GM.
        const rows=await client.ownedTokensOnMap(source.sid);
        const raw=rows[source.token.id];
        if (!raw || raw.gmOnly || raw.ownerUid!==client.uid) { onEnd(); throw new Error('This token is no longer assigned to you.'); }
        const t=normalizeToken(source.token.id,raw,false), cid=t.cid ?? t.id;
        const here=client.myTokens().find(x=>(x.cid ?? x.id)===cid);
        if (here) { onCreated(here.id); onEnd(); return; }
        const saved = client.tokenLib.find(entry => entry.id === cid);
        fields=tokenFromSaved(saved ?? {id:cid,name:t.name,addedAt:0,t:savedFields(t,{character:true,cid})},at,{dm:false,owner:client.uid,cid});
      }
      if (activeDraft.current!==draft || client.viewSceneId!==draft.sid || !client.canDo('create')) return;
      const id=await client.addToken({...fields,...at});
      onCreated(id); onEnd();
    } catch(e) { setFailed(true); toast(e instanceof Error ? e.message : String(e),'error'); }
    finally { saving.current=false; setBusy(false); }
  }

  useEffect(()=>{
    if (!draft || !waiting || own?.id!==draft.id || !own.answer) return;
    if (own.answer==='declined') { toast('The GM cancelled placement.','info'); onEnd(); }
    else {
      const grid=client.gridAt(own.answer);
      const at=grid.snap ? snapTokenCenter(grid,draft.token.size ?? 1,own.answer) : own.answer;
      if (ground?.onMap(at)) void create(at);
      else { toast('Choose another starting spot on the map.','info'); setRetry(n=>n+1); }
    }
  },[draft,waiting,own?.id,typeof own?.answer==='object' ? own.answer.x+','+own.answer.y : own?.answer]);

  async function answer(at:Vec|'declined') {
    if (!gm || !req || saving.current) return;
    saving.current=true; setBusy(true);
    try {
      await client.backend.transaction(P.player(client.tableId,gm.uid)+'/placement',old=>
        old?.id===req.id && !old.answer ? {...old,answer:at} : undefined);
    } catch(e) { toast(String(e),'error'); }
    finally { saving.current=false; setBusy(false); }
  }

  const choosing=!!((draft && ground?.any) || (req && req.sid===sid));
  const press = useRef<Vec | null>(null);
  useLayoutEffect(()=>{
    if (!choosing || !board) return;
    const host=document.querySelector<HTMLElement>('.board-host');
    if (!host) return;
    const down=(e:PointerEvent)=>{
      if (e.button!==0) return;
      e.stopImmediatePropagation(); e.preventDefault(); press.current={x:e.clientX,y:e.clientY};
    };
    const up=(e:PointerEvent)=>{
      const start=press.current;
      if (e.button!==0 || !start) return;
      e.stopImmediatePropagation();
      const moved=Math.hypot(start.x-e.clientX,start.y-e.clientY); press.current=null;
      if (moved>6 || saving.current) return;
      const w=board.worldFromClient(e.clientX,e.clientY);
      if (gm) {
        const meta=client.scene?.meta;
        if (!meta) return;
        const floors=mapFootprints({...meta,maps:meta.maps.filter(m=>m.show)});
        if (!(floors.length ? floors : [{x:0,y:0,w:2000,h:1500}]).some(r=>rectContains(r,w))) {
          toast('Choose a spot on the map.','info'); return;
        }
        void answer(w); return;
      }
      if (!ground) return;
      const p=ground.snap(w);
      if (ground.allows(p) && ground.allows(w)) void create(p);
      else toast('Choose ground revealed to every player.','info');
    };
    host.addEventListener('pointerdown',down,true); host.addEventListener('pointerup',up,true);
    return ()=>{ host.removeEventListener('pointerdown',down,true);host.removeEventListener('pointerup',up,true); };
  },[choosing,board,draft,ground,gm?.uid,req?.id,sid]);

  if (!draft && !gm) return null;
  return <div class="spawn-prompt" role="status">
    {gm ? `${gm.name} wants to add a token. Click on the map where they should appear.`
      : !ground ? 'Loading map…' : waiting ? 'Waiting for the GM to place your token.' : 'Click revealed ground where your token should appear.'}
    {gm && sid!==req?.sid && <button class="btn primary small" onClick={()=>client.openScene(req!.sid)}>Open map</button>}
    {waiting && own?.answer && typeof own.answer === 'object' && failed && <button class="btn small" onClick={()=>void create(ground!.snap(own.answer as Vec))}>Retry placement</button>}
    {waiting && own?.id!==draft?.id && <button class="btn small" onClick={()=>setRetry(n=>n+1)}>Request again</button>}
    <button class="btn small" disabled={busy} onClick={()=>gm ? void answer('declined') : onEnd()}>Cancel</button>
  </div>;
}
