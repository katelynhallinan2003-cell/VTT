import type { ComponentChildren } from 'preact';
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { onThemeChange } from './theme';
import type { Unsub } from '../backend/types';
import type { TableClient } from '../state/client';
import type { UiState } from '../state/ui';

export function useRerender(subscribe: (fn: () => void) => Unsub, deps: unknown[]) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => subscribe(() => force(0)), deps);
}
export const useClient = (c: TableClient) => useRerender((fn) => c.subscribe(fn), [c]);
export const useUi = (u: UiState) => { useRerender((fn) => u.subscribe(fn), [u]); return u.data; };

export const useTheme = () => useRerender((fn) => onThemeChange(fn), []);

// ---------------------------------------------------------------- collapsible sections
function readFlag(key: string, fallback: boolean): boolean {
  try { const v = localStorage.getItem(key); return v === null ? fallback : v === '1'; } catch { return fallback; }
}
export function writeFlag(key: string, value: boolean) { try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* ignore */ } }
export { readFlag };

/** A titled block that can be folded away. Open/closed state is remembered per browser. */
export function Section(props: { id: string; title: string; defaultOpen?: boolean; extra?: ComponentChildren; children: ComponentChildren }) {
  const key = 'vtt-sect-' + props.id;
  const [open, setOpen] = useState(() => readFlag(key, props.defaultOpen ?? true));
  return (
    <section class="sect">
      <button class="sect-head" aria-expanded={open} onClick={() => { setOpen(!open); writeFlag(key, !open); }}>
        <span class="chev">{open ? '▾' : '▸'}</span>{props.title}
        {props.extra && <span class="sect-extra" onClick={(e) => e.stopPropagation()}>{props.extra}</span>}
      </button>
      {open && <div class="sect-body">{props.children}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- toasts
interface ToastItem { id: number; msg: string; kind: 'info' | 'error' | 'ok' }
let toasts: ToastItem[] = [];
let toastId = 0;
const toastListeners = new Set<() => void>();
export function toast(msg: string, kind: ToastItem['kind'] = 'info', ms = 4200) {
  const t = { id: ++toastId, msg, kind };
  toasts = [...toasts, t];
  toastListeners.forEach((f) => f());
  setTimeout(() => { toasts = toasts.filter((x) => x !== t); toastListeners.forEach((f) => f()); }, kind === 'error' ? ms * 1.8 : ms);
}
export function Toasts() {
  useRerender((fn) => { toastListeners.add(fn); return () => toastListeners.delete(fn); }, []);
  return (
    <div class="toasts">
      {toasts.map((t) => <div key={t.id} class={`toast ${t.kind}`}>{t.msg}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------- modal
/** the windows that are open, the last one on top: Esc closes only the top one */
const modalStack: symbol[] = [];
export function Modal(props: { title: string; onClose: () => void; width?: number; children: ComponentChildren; footer?: ComponentChildren }) {
  const me = useRef(Symbol('modal')).current;
  useEffect(() => {
    modalStack.push(me);
    return () => { const i = modalStack.indexOf(me); if (i >= 0) modalStack.splice(i, 1); };
  }, []);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || modalStack[modalStack.length - 1] !== me) return;
      e.stopPropagation();
      props.onClose();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [props.onClose]);
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div class="modal" style={{ width: `${props.width ?? 520}px` }} role="dialog" aria-label={props.title}>
        <div class="modal-head">
          <h2>{props.title}</h2>
          <button class="icon-btn" onClick={props.onClose} aria-label="Close">✕</button>
        </div>
        <div class="modal-body">{props.children}</div>
        {props.footer && <div class="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

/**
 * A window that floats over the board without blocking it: drag it by its title bar, and the board behind stays usable.
 * It remembers nothing itself; the owner keeps the position (`pos`, `onMove`) so it can decide when to reset it.
 * Esc closes it (unless something inside, like an open menu, handled the key first).
 */
export function FloatWin(props: { title: ComponentChildren; label: string; onClose: () => void; width: number; pos: { x: number; y: number }; onMove: (p: { x: number; y: number }) => void; onReset?: () => void; children: ComponentChildren; footer?: ComponentChildren }) {
  const [pos, setPos] = useState(props.pos);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const clampPos = (p: { x: number; y: number }) => ({
    x: Math.min(window.innerWidth - 96, Math.max(96 - props.width, p.x)),
    y: Math.min(window.innerHeight - 48, Math.max(0, p.y)),
  });
  // the owner can move it (reset to its default place)
  useEffect(() => { setPos(clampPos(props.pos)); }, [props.pos.x, props.pos.y]);
  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const down = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button,input,select,a')) return;
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const move = (e: PointerEvent) => { if (drag.current) setPos(clampPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy })); };
  const up = (e: PointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already released */ }
    props.onMove(pos);
  };
  return (
    <div class="fwin" style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${props.width}px` }} role="dialog" aria-label={props.label}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); e.preventDefault(); props.onClose(); } }}>
      <div class="fwin-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDblClick={(e) => { if (!(e.target as HTMLElement).closest('button,input,select,a')) props.onReset?.(); }} title="Drag to move. Double-click to put it back.">
        <h2>{props.title}</h2>
        <button class="icon-btn" onClick={props.onClose} aria-label="Close">✕</button>
      </div>
      <div class="fwin-body">{props.children}</div>
      {props.footer && <div class="fwin-foot">{props.footer}</div>}
    </div>
  );
}

export function Field(props: { label: string; hint?: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{props.label}</span>
      {props.children}
      {props.hint && <span class="hint">{props.hint}</span>}
    </label>
  );
}

export function Toggle(props: { checked: boolean; mixed?: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label class={`toggle ${props.disabled ? 'disabled' : ''}`}>
      <input type="checkbox" checked={props.checked} indeterminate={!!props.mixed} disabled={props.disabled} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} />
      <span class="toggle-text">
        <span>{props.label}</span>
        {props.hint && <span class="hint">{props.hint}</span>}
      </span>
    </label>
  );
}

/** A slider/number pair that edits a local draft and commits (throttled) while dragging. */
export function SliderField(props: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string;
  onInput: (v: number) => void; hint?: string;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const v = draft ?? props.value;
  useEffect(() => { setDraft(null); }, [props.value]);
  const commit = (n: number) => { if (Number.isFinite(n)) { setDraft(n); props.onInput(n); } };
  return (
    <Field label={props.label} hint={props.hint}>
      <div class="slider-row">
        <input type="range" min={props.min} max={props.max} step={props.step ?? 1} value={v}
          onInput={(e) => commit(Number((e.target as HTMLInputElement).value))} />
        <input type="number" class="num" min={props.min} max={props.max} step={props.step ?? 1} value={Math.round(v * 100) / 100}
          onChange={(e) => commit(Number((e.target as HTMLInputElement).value))} />
        {props.unit && <span class="unit">{props.unit}</span>}
      </div>
    </Field>
  );
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard', 'ok', 1800); }
  catch { window.prompt('Copy this:', text); }
}
