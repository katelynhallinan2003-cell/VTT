import { useEffect, useState } from 'preact/hooks';
import type { TableClient } from '../state/client';
import { tokenFill } from '../core/tokenColor';
import { P } from '../state/paths';
import { normalizeToken } from '../core/model';
import { isLightMark } from '../core/light';
import type { Token } from '../types';
import { Modal, toast, useClient } from './common';

export interface AssignedPiece { sid: string; token: Token }

function Portrait({ token: t }: { token: Token }) {
  const [art, setArt] = useState<{url: string; w: number; h: number} | null>(null);
  const round = t.shape === 'circle' || (t.shape === 'none' && !t.img);
  const factor = art && art.url === t.img ? (t.shape === 'none' ? Math.min : Math.max)(1 / art.w, 1 / art.h) : 1;
  return <span class="assigned-face" style={{borderRadius:round ? '50%' : 0, background:t.shape === 'none' && t.img ? 'transparent' : t.img ? t.imgBg ?? '#20232b' : '#'+tokenFill(t.name || t.id).toString(16).padStart(6,'0')}}>
    {t.img ? <img alt="" src={t.img} onLoad={e => setArt({url:t.img!,w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})}
      style={{width:(art?.w ?? 1)*factor*t.imgScale*100+'%',height:(art?.h ?? 1)*factor*t.imgScale*100+'%',left:(.5+t.imgX)*100+'%',top:(.5+t.imgY)*100+'%'}} />
      : t.shape === 'none' ? '' : (t.name.trim()[0] || '?').toUpperCase()}
    {t.shape !== 'none' && <span class="assigned-ring" style={{borderColor:t.ring,borderWidth:t.ringW*64}} />}
  </span>;
}

export function AssignedTokens({client,onClose,onNew,onBring}: {client:TableClient;onClose:()=>void;onNew:()=>void;onBring:(piece:AssignedPiece)=>void}) {
  useClient(client);
  const [maps,setMaps] = useState<Record<string,Record<string,any>>>({});
  const [pending,setPending] = useState(true);
  const [working,setWorking] = useState(false);
  const scene = client.scene;
  useEffect(() => {
    let live = true;
    const parts = new Map<string,()=>void>();
    const waiting = new Set<string>();
    const stop = client.backend.listen(P.tokenMaps(client.tableId,client.uid), flags => {
      for (const sid of Object.keys(flags ?? {})) {
        if (sid === scene?.id || parts.has(sid)) continue;
        waiting.add(sid);
        parts.set(sid,client.backend.listenOwnedTokens(P.sceneTokens(client.tableId,sid),client.uid,rows => {
          if (!live) return;
          setMaps(old => ({...old,[sid]:rows}));
          waiting.delete(sid); setPending(waiting.size > 0);
        }, e => { if (live) toast(e.message,'error'); }));
      }
      setPending(waiting.size > 0);
    }, e => toast(e.message,'error'));
    return () => { live = false; stop(); for (const off of parts.values()) off(); };
  },[client,scene?.id]);

  const groups = new Map<string,AssignedPiece[]>();
  const collect = (sid:string, token:Token) => {
    if (token.ownerUid !== client.uid || token.hidden || token.gmOnly || isLightMark(token)) return;
    const key = token.cid ?? token.id;
    const pieces = groups.get(key) ?? [];
    pieces.push({sid,token}); groups.set(key,pieces);
  };
  if (scene) for (const t of client.myTokens()) collect(scene.id,t);
  for (const [sid,rows] of Object.entries(maps)) if (sid !== scene?.id) {
    for (const [id,raw] of Object.entries(rows)) collect(sid,normalizeToken(id,raw,false));
  }
  async function release(piece: AssignedPiece) {
    setWorking(true);
    try {
      await client.releaseAssignedToken(piece.sid,piece.token);
    } catch (e) { toast(String(e),'error'); }
    finally { setWorking(false); }
  }
  return <Modal title="Your tokens" onClose={onClose} footer={<>
    <button class="btn" onClick={onClose}>Done</button>
    {client.canDo('create') && <button class="btn primary" onClick={onNew}>Make a new token</button>}
  </>}>
    {!groups.size && <p class="muted">{pending ? 'Loading tokens…' : 'You have no assigned tokens.'}</p>}
    <ul class="list">{[...groups].map(([key,pieces]) => {
      const first = pieces[0], here = first.sid === scene?.id;
      return <li key={key} class="assigned-row"><Portrait token={first.token}/>
        <span class="grow">{first.token.name || 'Unnamed token'}</span>
        {here ? <span class="muted small">On this map</span> : client.canDo('create') && <button class="btn small" onClick={() => onBring(first)}>Add to board</button>}
        <button class="btn small danger" disabled={pending || working} onClick={() => void release(first)}>Release</button>
      </li>;
    })}</ul>
  </Modal>;
}
