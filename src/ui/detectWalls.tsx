import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Board } from '../board/Board';
import type { PixelImage } from '../core/gridcut';
import type { WallMapOptions } from '../core/autoWallMap';
import type { Piece } from '../core/walltrace';
import { refitWall } from '../core/refitWall';
import { brushWall } from '../core/wallBrush';
import { newWallCoverage } from '../core/newWallCoverage';
import { nearestOnSeg } from '../core/walls';
import type { TableClient } from '../state/client';
import type { Vec } from '../types';
import { Modal, Toggle, toast, useClient } from './common';

const MAX_WALLS = 3000;
type Loaded = { img: PixelImage; toScene: (p: Vec) => Vec; fromScene: (p: Vec) => Vec; cellPx: number };
const guidance = {
  review: 'Pink shows proposed walls. Use Match dividers to trace repeated partitions.',
  exterior: 'Click the rock or background outside the playable area.',
  material: 'Click the middle of a hedge or painted wall.',
  match: 'Mark two points along one horizontal or vertical divider to find similar walls.',
  refit: 'Click the start of the pink stretch to replace.',
  add: 'Click both ends of the missing wall.',
  cut: 'Click a wall to cut a one-square opening.',
  remove: 'Click a pink segment to remove it.',
};
type Tool = keyof typeof guidance;
type Request = { options: WallMapOptions } | { example: Piece };

export function DetectWallsModal(props: { client: TableClient; board: Board | null; onClose: () => void }) {
  const { client, board } = props;
  useClient(client);
  function mapIdentity() {
    const meta = client.scene?.meta;
    return JSON.stringify([client.scene?.id, meta?.mapUrl, meta?.mapScale, meta?.mapX, meta?.mapY, meta?.grid.cell]);
  }
  const identity = mapIdentity();
  const opened = useRef(identity);
  const current = identity === opened.current;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [draft, setDraft] = useState<Piece[]>([]);
  const history = useRef<Piece[][]>([]);
  const [tool, setTool] = useState<Tool>('review');
  const [anchor, setAnchor] = useState<Vec | null>(null);
  const [end, setEnd] = useState<Vec | null>(null);
  const [zoom, setZoom] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [error, setError] = useState('');
  const [vis, setVis] = useState(true);
  const [height, setHeight] = useState(10);
  const canvas = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);

  function edit(next: Piece[], previous: Piece[]) {
    history.current = [...history.current.slice(-24), previous];
    setDraft(next);
  }
  function trace(pic: Loaded, request: Request, previous?: Piece[]) {
    worker.current?.terminate();
    setError('');
    setBusy(true);
    setAnchor(null);
    setEnd(null);
    const finish = () => {
      worker.current?.terminate();
      worker.current = null;
      setBusy(false);
    };
    const failed = () => {
      finish();
      setError('Could not trace this picture. Try again or add walls in the preview.');
    };
    try {
      const w = new Worker(new URL('../board/autoWall.worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      w.onerror = failed;
      w.onmessage = ({ data }) => {
        if (worker.current !== w) return;
        finish();
        if (data.error) {
          setError(data.error);
          return;
        }
        const pieces = data.pieces as Piece[];
        if (!previous) setDraft(pieces);
        else edit('example' in request ? [...previous, ...pieces] : pieces, previous);
        setTool('review');
      };
      w.postMessage({ img: pic.img, cell: pic.cellPx, ...request });
    } catch { failed(); }
  }
  useEffect(() => {
    let active = true;
    if (!current) return;
    void (async () => {
      try {
        const r = board ? await board.readMapForWalls(950) : { error: 'The board is still loading.' };
        if (!active) return;
        if ('error' in r) {
          setError(r.error);
          setBusy(false);
          return;
        }
        setLoaded(r);
        trace(r, { options: { style: 'auto' } });
      } catch {
        if (active) {
          setError('Could not read the map picture.');
          setBusy(false);
        }
      }
    })();
    return () => {
      active = false;
      worker.current?.terminate();
      worker.current = null;
    };
  }, [board, current]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !loaded) return;
    const { width, height, data } = loaded.img;
    c.width = width;
    c.height = height;
    c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  }, [loaded]);
  const live = client.wallGeometry().walls;
  const existing = useMemo(() => loaded ? [...live.values()].map(p => ({ a: loaded.fromScene(p.a), b: loaded.fromScene(p.b) })) : [], [loaded, live]);
  const shown = useMemo(() => newWallCoverage(draft, existing, Math.max(.5, (loaded?.cellPx ?? 0) * .04)), [draft, existing, loaded]);
  const n = shown.length;
  function pick(e: MouseEvent) {
    if (!loaded || !canvas.current || busy || saving || !current || tool === 'review') return;
    const box = canvas.current.getBoundingClientRect();
    const p = { x: (e.clientX - box.left) * loaded.img.width / box.width, y: (e.clientY - box.top) * loaded.img.height / box.height };
    if (tool === 'exterior' || tool === 'material') {
      trace(loaded, { options: { style: tool === 'exterior' ? 'outline' : 'lines', sample: p } }, draft);
      return;
    }
    if (tool === 'cut') {
      edit(draft.flatMap(s => brushWall(s, [p], loaded.cellPx / 2).kept), draft);
      return;
    }
    let point = p, nearest = -1, best = Math.max(2, Math.min(12, loaded.cellPx * .25));
    for (let i = 0; i < draft.length; i++) {
      const at = nearestOnSeg(p, draft[i]), d = Math.hypot(at.x - p.x, at.y - p.y);
      if (d < best) {
        nearest = i;
        point = at;
        best = d;
      }
    }
    if (tool === 'remove') {
      if (nearest >= 0) edit(draft.filter((_, i) => i !== nearest), draft);
      return;
    }
    if (tool === 'refit') {
      if (anchor && end) {
        const result = refitWall(draft, anchor, end, p, Math.max(.7, loaded.cellPx * .045), loaded.img);
        if (result) edit(result, draft);
        else setError('Pick a connected stretch between junctions and keep the curve inside the map.');
        setAnchor(null);
        setEnd(null);
      } else if (nearest >= 0) {
        setError('');
        if (anchor) setEnd(point); else setAnchor(point);
      }
      return;
    }
    if (tool === 'match') point = p;
    if (!anchor) {
      setAnchor(point);
      return;
    }
    if (Math.hypot(point.x - anchor.x, point.y - anchor.y) < 2) return;
    const piece = { a: anchor, b: point };
    if (tool === 'match') trace(loaded, { example: piece }, draft);
    else edit([...draft, piece], draft);
    setAnchor(null);
  }
  async function apply() {
    if (mapIdentity() !== opened.current || !loaded || !n || n > MAX_WALLS || busy || saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    try {
      const ids = await client.addWalls(shown.map(s => ({ a: loaded.toScene(s.a), b: loaded.toScene(s.b), k: 'wall', open: false, vis, one: 0, h: height })), 'Auto wall map');
      toast(`Added ${ids.length} walls. Ctrl+Z undoes this batch.`, 'ok', 3500);
      props.onClose();
    } catch { setError('Could not save the walls. Please try again.'); }
    finally {
      saveLock.current = false;
      setSaving(false);
    }
  }
  return <Modal title="Auto wall map" width={860} onClose={() => { if (!saveLock.current) props.onClose(); }} footer={<>
    <span class="muted grow" role="status">{current ? busy ? 'Tracing walls…' : n > MAX_WALLS ? 'Too many pieces. Pick another sample.' : `${n} new walls` : 'The map changed. Reopen to trace it.'}</span>
    <button class="btn" disabled={saving} onClick={props.onClose}>Cancel</button>
    <button class="btn primary" disabled={!current || busy || saving || !n || n > MAX_WALLS} onClick={() => void apply()}>Add {n} walls</button>
  </>}>
    {error && <p role="alert" class="hint warn">{error}</p>}
    {loaded && current && <>
      <div class="row wrap">
        <label>Preview tool <select value={tool} disabled={busy || saving} onChange={e => {
          setTool(e.currentTarget.value as Tool);
          setAnchor(null);
          setEnd(null);
        }}>
          {Object.entries({ review: 'Review', exterior: 'Pick exterior', material: 'Pick wall material', match: 'Match dividers', refit: 'Refit wall', add: 'Add wall', cut: 'Cut opening', remove: 'Remove segment' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
        <button class="btn small" onClick={() => setZoom(v => !v)}>{zoom ? 'Fit map' : 'Zoom in'}</button>
        <button class="btn small" disabled={busy || saving || !history.current.length && !anchor} onClick={() => { if (end) setEnd(null); else if (anchor) setAnchor(null); else setDraft(history.current.pop()!); }}>Undo edit</button>
        <button class="btn small" disabled={busy || saving} onClick={() => trace(loaded, { options: { style: 'auto' } }, draft)}>Retrace map</button>
      </div>
      <p class="hint">{tool === 'review' && existing.length > 0 && 'Blue shows existing walls. '}{end ? 'Click a point on the curve, or the midpoint for straight.' : anchor ? 'Click the other end.' : guidance[tool]}</p>
      <div class="dw-view wall-map-view"><div class="dw-stage" style={{ width: zoom ? Math.max(1100, loaded.img.width * 2) + 'px' : `min(100%, ${48 * loaded.img.width / loaded.img.height}vh)` }}>
        <canvas class="dw-canvas" ref={canvas} onClick={e => pick(e as unknown as MouseEvent)} />
        <svg class="dw-over" viewBox={`0 0 ${loaded.img.width} ${loaded.img.height}`}>
          {existing.map((s, i) => <line key={'e' + i} class="al-wall" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />)}
          {shown.slice(0, MAX_WALLS).map((s, i) => <line key={i} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />)}
          {end && <circle cx={end.x} cy={end.y} r={Math.max(3, loaded.cellPx * .1)} fill="white" stroke="black" />}
          {anchor && <circle cx={anchor.x} cy={anchor.y} r={Math.max(3, loaded.cellPx * .1)} fill="white" stroke="black" />}
        </svg>
      </div></div>
      <div class="row wrap dw-controls-row">
        <label class="numf">Height <input type="number" min={0} max={1000} value={height} onChange={e => setHeight(Math.max(0, Math.min(1000, Math.round(Number(e.currentTarget.value) || 0))))} /> ft</label>
        <Toggle checked={vis} onChange={setVis} label="Players can see these walls" />
      </div>
    </>}
  </Modal>;
}
