import { standingGround } from '../core/terrain';
import { isLightMark } from '../core/light';
import { useMemo, useRef, useState } from 'preact/hooks';
import { healthState, HEALTH_LABEL, pctOf } from '../core/combat';
import { MAX_EXTRA_MAPS, TOKEN_SIZES, gridColorToSave } from '../core/model';
import { MAX_BLANK_SQUARES, clampSquares, isBlankMap, isBlankPage, paperColour } from '../core/blankgrid';
import { colorNum } from '../core/colornum';
import { mapCell } from '../core/mapgrids';
import { gridPeriod, isHex } from '../core/hex';
import { currentOverlay } from '../core/gridOverlay';
import { GridChoices } from './GridChoices';
import { altitudeOf, altLabel, setAltitude, setClearance, zonesOf } from '../core/height';
import { throttle } from '../core/throttle';
import { LIGHT_PRESETS } from '../core/light';
import { customLights, subscribeLights } from '../state/lights';
import type { Board } from '../board/Board';
import type { TableClient } from '../state/client';
import type { DockTab, UiState } from '../state/ui';
import type { GridCut } from '../core/gridcut';
import { gridMatches, impliedGrid } from '../core/mapgrid';
import type { Aura, ExtraMap, GridSettings, LabelMode, SceneMeta, Token, TokenShape } from '../types';
import { Field, Section, SliderField, Toggle, toast, useClient, useRerender, useUi } from './common';
import { uploadImage } from './uploads';
import { HpBar, parseDamage, tellTemp, tempPct } from './initiative';
import { saveTokensToLibrary } from './tokenLib';
import { FxIcons } from './effects';
import { AuraEditor } from './auraEditor';
import { GroupHpPop } from './groupHp';
import { PlayersPanel } from './modals';


export function AdvancedFog({ client }: { client: TableClient }) {
  return <details><summary>Advanced</summary>
    <Toggle label="Party shares vision" checked={!!client.scene?.meta?.fog.partyVision}
      onChange={partyVision => { void client.updateScene({ fog: { partyVision } }); }} />
    <Toggle label="Elevation gradients block vision" checked={!!client.scene?.meta?.fog.gradientVision}
      onChange={gradientVision => { void client.updateScene({ fog: { gradientVision } }); }} />
  </details>;
}

export function FogPlayers({ client, ui }: { client: TableClient; ui: UiState }) {
  const d = useUi(ui);
  const players = client.fogPlayers();
  const targets = ui.fogTargets(client);
  const eyes = new Set(d.dmPreview ? ui.fogViewers(client) ?? players.map(p => client.playerIdentity(p.uid)) : []);
  return <>
    <div class="row wrap">
      <button class="btn small" disabled={targets?.length === 0} onClick={() => void client.resetFog('hidden', targets)}>Hide All</button>
      <button class="btn small" disabled={targets?.length === 0} onClick={() => void client.resetFog('clear', targets)}>Reveal All</button>
    </div>
    <div class="fog-players" role="group" aria-label="Fog players">
      <span class="field-label">Players</span>
      {players.length === 0 && <span class="hint">Players appear here when they join.</span>}
      {players.map(p => {
        const id = client.playerIdentity(p.uid), open = eyes.has(id);
        return <div class="fog-player" key={id}>
          <label title={`Edit fog for ${p.name}`}>
            <input type="checkbox" checked={!d.fogExcluded.has(id)} onChange={() => {
              const excluded = new Set(d.fogExcluded);
              if (excluded.has(id)) excluded.delete(id); else excluded.add(id);
              ui.set({fogExcluded:excluded});
            }} />
            <span class="dot" style={{background:p.color}} /><span>{p.name}</span>
          </label>
          <button class={`icon-btn ${open ? 'on' : ''}`} aria-pressed={open}
            aria-label={`Preview as ${p.name}`} title={`${open ? 'Stop previewing' : 'Preview as'} ${p.name}`}
            onClick={() => {
              const next = new Set(eyes);
              if (open) next.delete(id); else next.add(id);
              ui.set({dmPreview:next.size > 0, fogEyes:next});
            }}>
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              {open ? <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></> :
                <path d="M3 9q9 11 18 0M5 12l-2 3m6-1-1 3m7-3 1 3m3-5 2 3" />}
            </svg>
          </button>
        </div>;
      })}
    </div>
  </>;
}

/** Wraps a callback in a throttle that always uses the latest closure. */
function useThrottled<A extends unknown[]>(fn: (...a: A) => void, ms = 90) {
  const ref = useRef(fn);
  ref.current = fn;
  return useMemo(() => throttle((...a: A) => ref.current(...a), ms), []);
}

function FileButton(props: { label: string; accept?: string; onFile: (f: File) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={props.accept ?? 'image/*'} hidden
        onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) props.onFile(f); (e.target as HTMLInputElement).value = ''; }} />
      <button class="btn small" disabled={props.disabled} onClick={() => ref.current?.click()}>{props.label}</button>
    </>
  );
}

// ================================================================== token tag
/** A small box at the bottom of the screen naming what is selected. Everything else lives in the token editor. */
export function TokenTag(props: { client: TableClient; ui: UiState; onEdit: (ids: string[]) => void; onEffects: (ids: string[]) => void }) {
  const { client, ui } = props;
  useClient(client);
  const d = useUi(ui);
  const [auraOpen, setAuraOpen] = useState(false);
  const [heightOpen, setHeightOpen] = useState(false);
  const [hpOpen, setHpOpen] = useState(false);
  const tokens = [...d.selection].map((id) => client.scene?.tokens.get(id)).filter((t): t is Token => !!t);
  if (!tokens.length) return null;
  const zones = client.groundTerrain;
  const ids = tokens.map((t) => t.id);
  const t0 = tokens[0];
  const multi = tokens.length > 1;
  const editable = tokens.every((t) => client.canDo('edit', t));
  const allHidden = tokens.every((t) => t.hidden);
  // a light is not a creature: no size, effects, aura or library, just what it shines
  const lights = tokens.every((t) => isLightMark(t));
  const sizeLabel = lights ? (t0.light ? `${t0.light.b} ft bright, ${t0.light.d} ft dim` : 'Light') : TOKEN_SIZES.find((s) => s.size === t0.size)?.label ?? `${t0.size} squares`;
  const viewerSeesState = !client.isDM && !multi && t0.hpShow !== 'off' && t0.hpPct != null && healthState(t0.hpPct) !== 'ok';
  const viewerSeesNumbers = !client.isDM && !multi && t0.hpShow === 'numbers' && t0.hpNow != null && t0.hpCap != null;
  const sub = multi ? (lights ? `${tokens.length} lights` : '') : [sizeLabel, viewerSeesNumbers ? `${t0.hpNow}/${t0.hpCap} HP` : '', viewerSeesState ? HEALTH_LABEL[healthState(t0.hpPct)] : '', t0.hidden ? (lights ? 'marker hidden' : 'hidden') : '', t0.locked ? 'locked' : '', t0.fx.map((e) => e.n).join(', ')].filter(Boolean).join(' · ');
  // a light has no hit points, effects or height: only what it shines, its name, and whether its marker shows
  const tracked = client.isDM && !lights ? tokens.filter((t) => t.hp != null && t.maxHp != null) : [];
  const canAura = !multi && editable && !lights;
  const alts = tokens.map((t) => altitudeOf(t, standingGround(zones, t)));
  const a0 = alts[0];
  const altText = multi ? (alts.every((a) => a.alt === a0.alt) ? altLabel(a0, t0.fly) : '') : altLabel(a0, t0.fly);

  return (
    <div class="tokentag" onMouseDown={(e) => e.stopPropagation()}>
      {auraOpen && canAura && <AuraPop key={t0.id} client={client} token={t0} />}
      {heightOpen && editable && <HeightPop key={ids.join(',')} client={client} tokens={tokens} zones={zones} />}
      {hpOpen && tracked.length > 1 && <GroupHpPop key={tracked.map((t) => t.id).join(',')} client={client} tokens={tracked} />}
      <div>
        <div class="tt-name">{multi ? `${tokens.length} ${lights ? 'lights' : 'tokens'}` : t0.name || (lights ? 'Light' : 'Unnamed token')}</div>
        {sub && <div class="tt-sub">{sub}</div>}
      </div>
      {!multi && t0.fx.length > 0 && <FxIcons fx={t0.fx} max={6} />}
      {tracked.length > 0 && <HpControl client={client} tokens={tracked} />}
      {tracked.length > 1 && (
        <button class={`btn small ${hpOpen ? 'primary' : ''}`} aria-expanded={hpOpen} title="Damage, heal or give temporary hit points to the selected tokens, with a half for those that saved"
          onClick={() => { setHpOpen(!hpOpen); setHeightOpen(false); setAuraOpen(false); }}>Group HP</button>
      )}
      <button class="btn small primary" disabled={!editable} title="Edit token (E)" onClick={() => props.onEdit(ids)}>Edit</button>
      {!client.isDM && !multi && client.canDo('claim', t0) && (
        <button class="btn small" onClick={() => void client.updateToken(t0.id, { ownerUid: client.uid })}>Take control</button>
      )}
      {editable && !lights && (client.isDM || tokens.every((t) => t.ownerUid === client.uid)) && (
        <button class="btn small" title={client.isDM ? 'Keep this token, with all its settings, in your library to drop into any scene later' : 'Keep this character: its look and conditions follow you to every scene'}
          onClick={() => void saveTokensToLibrary(client, ids)}>
          {client.isDM ? 'Save to library' : !multi && t0.cid && client.tokenLib.some((e) => e.id === t0.cid) ? 'Update saved' : 'Save character'}
        </button>
      )}
      {editable && !lights && (
        <button class="btn small" title="Poisoned, blessed, or anything you make up: with or without a timer" onClick={() => props.onEffects(ids)}>
          Effects{!multi && t0.fx.length ? ` (${t0.fx.length})` : ''}
        </button>
      )}
      {editable && !lights && (
        <button class={`btn small ${heightOpen ? 'primary' : ''}`} title="How high it is: flying, or standing on high ground. ] and [ raise and lower it."
          onClick={() => { setHeightOpen(!heightOpen); setAuraOpen(false); setHpOpen(false); }}>
          Height{altText ? ` ${altText}` : ''}
        </button>
      )}
      {canAura && (
        <button class={`btn small ${auraOpen ? 'primary' : ''}`} title="Coloured areas that follow this token" onClick={() => { setAuraOpen(!auraOpen); setHeightOpen(false); setHpOpen(false); }}>
          Aura{t0.auras.length ? ` (${t0.auras.length})` : ''}
        </button>
      )}
      {client.isDM && (
        <button class="btn small" title={lights ? (allHidden ? 'Players see only the light, not the marker. Click to show them the marker too.' : 'Hide the marker from players. The light it gives off still shines for them.') : allHidden ? 'Players can not see it. Click to show it to them.' : 'Hide it from every player (you still see it, dimmed).'}
          onClick={() => void client.updateTokens(ids, { hidden: !allHidden })}>{lights ? (allHidden ? 'Show marker' : 'Hide marker') : allHidden ? 'Show to players' : 'Hide from players'}</button>
      )}
      <button class="icon-btn" title="Deselect" onClick={() => ui.select([])}>✕</button>
    </div>
  );
}

/** How high the selected token(s) are above the ground under them: take off, land, go up or down 5 ft, or type a height. Walkers stand on whatever ground is under them. */
function HeightPop(props: { client: TableClient; tokens: Token[]; zones: ReturnType<typeof zonesOf> }) {
  const { client, tokens, zones } = props;
  const alts = tokens.map((t) => altitudeOf(t, standingGround(zones, t)));
  const ids = tokens.map((t) => t.id);
  const flying = tokens.every((t) => t.fly);
  const same = alts.every((a) => a.clear === alts[0].clear);
  // each token is put the same number of feet above ITS OWN ground (so a group over a slope keeps its spacing from the ground, and each one keeps its own elevation if it is only nudged)
  const apply = (f: (a: ReturnType<typeof altitudeOf>) => number) => {
    tokens.forEach((t, i) => { void client.updateTokens([t.id], setAltitude(f(alts[i]), alts[i].ground)); });
  };
  const aboveGround = (n: number) => apply((a) => a.ground + n);
  const groundTxt = alts.every((a) => a.ground === alts[0].ground) ? (alts[0].ground ? `The ground here is ${Math.round(alts[0].ground)} ft above the base level.` : 'The ground here is at the base level.') : 'The ground differs under each token.';
  const abs = alts.length === 1 && alts[0].clear > 0 && alts[0].ground !== 0 ? ` That is ${Math.round(alts[0].alt)} ft above the base level.` : '';
  return (
    <div class="tt-pop height-pop" onKeyDown={(e) => e.stopPropagation()}>
      <div class="row wrap">
        <button class={`btn small ${flying ? 'primary' : ''}`} title="Take off, or land"
          onClick={() => { if (flying) void client.updateTokens(ids, { fly: false, elev: 0 }); else aboveGround(10); }}>{flying ? 'Flying: land' : 'Take off'}</button>
        <button class="btn small" title="Down 5 feet" onClick={() => apply((a) => a.alt - 5)}>−5</button>
        <label class="numf" title="Feet above the ground right under it">
          <span>Above ground</span>
          <input key={same ? alts[0].clear : 'x'} type="number" step={5} min={0} defaultValue={same ? Math.round(alts[0].clear) : ''} placeholder="Mixed" aria-label="Feet above the ground"
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            onChange={(e) => { const v = (e.target as HTMLInputElement).value; if (v === '') return; const n = Number(v); if (Number.isFinite(n)) aboveGround(Math.max(0, Math.min(5000, n))); }} />
          <span class="unit">ft</span>
        </label>
        <button class="btn small" title="Up 5 feet" onClick={() => apply((a) => a.alt + 5)}>+5</button>
      </div>
      <div class="chips">
        {[10, 20, 30, 40, 60].map((h) => <button key={h} class="chip" onClick={() => aboveGround(h)}>{h} ft</button>)}
      </div>
      <p class="hint">{groundTxt}{abs}</p>
    </div>
  );
}

/** Auras of one token, edited right from the tag at the bottom of the screen. New ones start in the token's ring colour. */
function AuraPop(props: { client: TableClient; token: Token }) {
  const { client, token } = props;
  const [auras, setAuras] = useState<Aura[]>(token.auras);
  const send = useThrottled((a: Aura[]) => { void client.updateToken(token.id, { auras: a }); }, 120);
  return (
    <div class="tt-pop">
      <AuraEditor compact auras={auras} ft={client.grid.ft} isDM={client.isDM} defaultColor={token.ring}
        onChange={(a) => { setAuras(a); send(a); }} />
    </div>
  );
}

/** Hit points of the selected token(s): a bar, the numbers, and a box to hurt or heal. DM only. */
function HpControl(props: { client: TableClient; tokens: Token[] }) {
  const { client, tokens } = props;
  const [text, setText] = useState('');
  const one = tokens.length === 1 ? tokens[0] : null;
  const box = useRef<HTMLInputElement>(null);
  /** Nothing typed yet: say so and put the cursor in the box, instead of silently doing nothing. */
  const needNumber = (n: number | null): n is number => {
    if (n != null) return true;
    toast(text.trim() ? `"${text.trim()}" is not a number. Type how many hit points, then press the button.` : 'Type how many hit points in the box first, then press the button.', 'info', 2600);
    box.current?.focus();
    return false;
  };
  /** The buttons always do what they say; Enter follows the sign (a plain number hurts, +number heals). */
  const apply = (sign: 1 | -1 | 0) => {
    const n = sign === 0 ? parseDamage(text) : parseDamage(text.replace(/^[+-]/, ''));
    if (!needNumber(n)) return;
    void client.damage(tokens.map((t) => t.id), sign === 0 ? n : sign * n);
    setText('');
  };
  const temp = () => {
    const n = parseDamage(text.replace(/^[+-]/, ''));
    if (!needNumber(n)) return;
    const amount = Math.abs(n);
    void client.giveTemp(tokens.map((t) => t.id), amount).then((r) => tellTemp(r, amount));
    setText('');
  };
  return (
    <span class="tt-hp" title={one ? `${one.hp} of ${one.maxHp} hit points` : `${tokens.length} tokens with hit points`}>
      {one && <><HpBar pct={pctOf(one.hp, one.maxHp) ?? 0} width={70} temp={tempPct(one)} /><span class="tt-hpnum">{one.hp}/{one.maxHp}{one.tempHp > 0 && <span class="temp-hp" title="Temporary hit points"> +{one.tempHp}</span>}</span></>}
      {!one && <span class="tt-hpnum">{tokens.length} with HP</span>}
      <input ref={box} type="text" inputMode="numeric" placeholder="±" value={text} aria-label="Hit points to take off or give back"
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === 'Enter') apply(0); e.stopPropagation(); }} />
      <button class="btn small" title="Damage" onClick={() => apply(1)}>−</button>
      <button class="btn small" title="Heal" onClick={() => apply(-1)}>+</button>
      <button class="btn small" title="Give temporary hit points. They soak up damage first, and you keep the higher of the old and new amount."
        onClick={temp}>Temp</button>
    </span>
  );
}

// ================================================================== scene panel (DM)
/** The "Scene" tab: map, grid and fog settings. */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Find the grid that is printed on the map picture, hide it on screen, and optionally line the app's own grid up with it. */
/** More maps in the same scene: laid out beside or over the first, each moved, sized, locked, shown to players or hidden on its own. */
function ExtraMaps(props: { client: TableClient; meta: SceneMeta; ui: UiState; onAdd?: () => void }) {
  const { client, meta, ui } = props;
  const d = useUi(ui);
  const scaleT = useThrottled((a: { id: string; scale: number }) => { void client.updateExtraMap(a.id, { scale: a.scale }); });
  return (
    <>
      {meta.maps.map((m, i) => {
        const blank = isBlankMap(m.url);
        return (
          <div key={m.id} class={`extra-map ${d.extraSel === m.id ? 'on' : ''}`}>
            <div class="row" style={{ marginBottom: '6px' }}>
              <input type="text" value={m.name} placeholder={blank ? 'Empty grid' : `Map ${i + 2}`} maxLength={60} aria-label="Map name" onChange={(e) => void client.updateExtraMap(m.id, { name: (e.target as HTMLInputElement).value })} />
              <button class="btn small" title={blank ? 'Remove this empty grid from the scene' : 'Remove this map picture from the scene (the picture itself is not deleted)'} onClick={() => { if (d.extraSel === m.id) ui.set({ extraSel: null }); void client.removeExtraMap(m.id); }}>Remove</button>
            </div>
            <Toggle checked={m.show} onChange={(v) => void client.updateExtraMap(m.id, { show: v })} label="Players can see it" hint={m.show ? undefined : 'Only you see it, faded, until you turn this on.'} />
            <Toggle checked={m.locked} onChange={(v) => { void client.updateExtraMap(m.id, { locked: v }); if (v && d.extraSel === m.id) ui.set({ extraSel: null }); else if (!v) ui.set({ extraSel: m.id }); }}
              label="Locked in place" hint={m.locked ? undefined : 'Drag it on the board to move it.'} />
            {blank
              ? <GridSquares cols={Math.round(m.w / mapCell(meta.grid, m))} rows={Math.round(m.h / mapCell(meta.grid, m))} onChange={(cols, rows) => void client.updateExtraMap(m.id, { w: cols * mapCell(meta.grid, m), h: rows * mapCell(meta.grid, m) })} />
              : !m.locked && <SliderField label="Size" value={Math.round(m.scale * 100)} min={10} max={400} step={1} unit="%" onInput={(v) => scaleT({ id: m.id, scale: v / 100 })} />}
            <MapGridControls client={client} meta={meta} m={m} blank={blank} />
          </div>
        );
      })}
      {meta.maps.length < MAX_EXTRA_MAPS && (
        <div class="row wrap">
          <button class="btn" disabled={!props.onAdd} title="Another map picture from your library or a new upload, or an empty grid" onClick={props.onAdd}>{meta.maps.length ? 'Add another map…' : 'Add a second map…'}</button>
        </div>
      )}
      {!meta.maps.length && <p class="hint">For another floor, the next room, an overlay, or an empty grid beside the map.</p>}
    </>
  );
}

const hex6 = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** The grid on one added map: shown or hidden on its own, with its own square size and colour (and paper, for an empty grid). */
function MapGridControls(props: { client: TableClient; meta: SceneMeta; m: ExtraMap; blank: boolean }) {
  const { client, meta, m, blank } = props;
  const base = meta.grid;
  const on = m.gv ?? base.visible;
  const sizeT = useThrottled((v: number) => { void client.updateExtraMap(m.id, { gs: v }); });
  const colourT = useThrottled((v: string) => { void client.updateExtraMap(m.id, { gc: v }); });
  const paperT = useThrottled((v: string) => { void client.updateExtraMap(m.id, { gp: v }); });
  const colour = m.gc ?? base.color;
  const paper = m.gp ?? hex6(paperColour(colour));
  return (
    <div class="map-grid" aria-label="Grid on this map">
      {/* same as the scene's switch means "unset", so a map that was never touched keeps following the scene */}
      <Toggle checked={on} onChange={(v) => void client.updateExtraMap(m.id, { gv: v === base.visible ? null : v })} label="Show the grid here"
        hint={m.gv == null ? undefined : 'This map has its own switch, apart from the rest of the scene.'} />
      {on && (
        <>
          <SliderField label={isHex(base) ? 'Hex size here' : 'Square size here'} value={mapCell(base, m)} min={10} max={300} step={0.1} unit="px" onInput={(v) => sizeT(Math.round(v * 10) / 10)} />
          <Field label="Grid colour here">
            <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
              <input type="color" value={hex6(colorNum(colour))} aria-label="Grid colour on this map" onInput={(e) => colourT((e.target as HTMLInputElement).value)} />
              {m.gc && <button class="btn small" onClick={() => void client.updateExtraMap(m.id, { gc: null })}>Same as the scene</button>}
            </div>
          </Field>
          {m.gs != null && <div class="row"><button class="btn small" onClick={() => void client.updateExtraMap(m.id, { gs: null })}>Same square size as the scene</button></div>}
        </>
      )}
      {blank && (
        <Field label="Paper colour">
          <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
            <input type="color" value={paper} aria-label="Paper colour of this empty grid" onInput={(e) => paperT((e.target as HTMLInputElement).value)} />
            {m.gp && <button class="btn small" onClick={() => void client.updateExtraMap(m.id, { gp: null })}>Pick it to suit the lines</button>}
          </div>
        </Field>
      )}
    </div>
  );
}

/** How many squares an empty grid is, across and down (changes when the box is left). */
function GridSquares(props: { cols: number; rows: number; onChange: (cols: number, rows: number) => void }) {
  const clampIt = (v: string) => clampSquares(Number(v));
  return (
    <Field label="Squares, across × down">
      <div class="row" style={{ gap: '6px', alignItems: 'center' }}>
        <input type="number" class="num" style={{ width: '64px' }} min={1} max={MAX_BLANK_SQUARES} value={props.cols} aria-label="Squares across" onChange={(e) => props.onChange(clampIt((e.target as HTMLInputElement).value), props.rows)} />
        <span class="unit">×</span>
        <input type="number" class="num" style={{ width: '64px' }} min={1} max={MAX_BLANK_SQUARES} value={props.rows} aria-label="Squares down" onChange={(e) => props.onChange(props.cols, clampIt((e.target as HTMLInputElement).value))} />
      </div>
    </Field>
  );
}

/** Matching the grid to the map: find the one printed on the picture, or set it from a few clicks. */
function FitGrid(props: { client: TableClient; board: Board | null; meta: SceneMeta; ui: UiState }) {
  const { client, board, meta, ui } = props;
  const d = useUi(ui);
  const [busy, setBusy] = useState(false);
  const cut = meta.mapGrid;
  const g = meta.grid;
  const hex = isHex(g);
  const sceneId=client.scene!.id;
  const adjT = useThrottled((c: GridCut) => { void client.updateScene({ mapGrid: c },{sceneId}); });
  const hasPic = !!meta.mapUrl;
  const k = meta.mapScale;
  const cutPer = cut ? gridPeriod({ cell: cut.p, shape: cut.hex ?? 'square' }) : { x: 1, y: 1 };
  /** where the app's grid would sit to land exactly on the printed lines */
  const implied = cut ? impliedGrid(cut, k, meta.mapX, meta.mapY) : null;
  const aligned = !implied || gridMatches(g, implied);

  async function find() {
    if (!board || busy) return;
    setBusy(true);
    toast('Looking for grid lines in the map…', 'info', 1500);
    try {
      const r = await board.findMapGrid();
      if (client.scene?.id !== sceneId || client.scene.meta?.mapUrl !== meta.mapUrl) return;
      if ('error' in r) { toast(r.error, 'error', 7000); return; }
      // hide the printed lines and set the app's own grid on them, in one step (one Ctrl+Z puts both back)
      const m = meta;
      await client.updateScene({ mapGrid: r.cut, grid: { ...impliedGrid(r.cut, m.mapScale, m.mapX, m.mapY), visible: true, ...(currentOverlay(m.grid) === 'none' ? { snap: true } : {}) } });
      if (client.scene?.meta?.mapUrl === m.mapUrl && ui.data.tool === 'scale') ui.set({ tool: 'select' });
      toast(r.cut.hex ? `Found a hex grid (${round2(r.cut.p)} px between hex centres, lines about ${round2(r.cut.t)} px thick), hid it and set your grid on it.` : `Found lines every ${round2(r.cut.p)} px (about ${round2(r.cut.t)} px thick), hid them and set your grid on them.`, 'ok', 5000);
    } finally { setBusy(false); }
  }

  return (
    <>
      <div class="field" role="group" aria-label="Fit the grid to the map">
        <span class="field-label">Fit the grid to the map</span>
        <div class="row wrap">
          {hasPic && <button class="btn small primary" disabled={busy || !board} onClick={() => void find()}>{busy ? 'Looking…' : cut ? 'Look again' : 'Find and hide it'}</button>}
          {hasPic && <button class={`btn small ${d.tool === 'scale' ? 'primary' : ''}`} onClick={() => ui.set({ tool: d.tool === 'scale' ? 'select' : 'scale' })}>Set scale with two points</button>}
        <button class={`btn small ${d.tool === 'grid' ? 'primary' : ''}`} onClick={() => ui.set({ tool: d.tool === 'grid' ? 'select' : 'grid' })}>
            {d.tool === 'grid' ? (hex ? 'Drag a box around some hexes…' : 'Drag a box over the grid squares…') : 'Draw a box to set the grid'}
          </button>
        </div>
        <span class="hint">{hasPic ? 'Find reads a grid that is drawn on the picture and hides it. The other two work from a few clicks.' : 'Add a map picture to find a printed grid or set the scale from it.'}</span>
      </div>
      {hasPic && cut && (
        <>
          <Toggle checked={cut.on} onChange={(v) => { void client.updateScene({ mapGrid: { ...cut, on: v } }); }} label="Hide the map's grid lines"
            hint={cut.hex ? `${cut.hex === 'pointy' ? 'Point-up' : 'Flat-top'} hexes ${round2(cut.p)} px apart, lines about ${round2(cut.t)} px thick. Hidden for your players too.` : `A line every ${round2(cut.p)} px, about ${round2(cut.t)} px thick. Hidden for your players too.`} />
          {!aligned && implied && (
            <div class="row wrap">
              <button class="btn small" title="Moves and resizes the app's grid (and switches it to hexes or squares if needed) so it sits exactly on the lines printed on the map. Finding the grid does this for you; this is for after you have changed your grid by hand."
                onClick={() => { void client.updateScene({ grid: implied }); toast('Your grid now sits on the printed one', 'ok', 2500); }}>Line my grid up with it</button>
            </div>
          )}
        </>
      )}
      {hasPic && (
        <Section id="mapgrid" title="Grid printed on the map" defaultOpen={false}>
          <Toggle checked={d.autoGrid} onChange={(v) => ui.set({ autoGrid: v })} label="Look for a printed grid when I add a map"
            hint="Ctrl+Z undoes it. This switch is only for you." />
          {cut ? (
            <>
              <div class="row wrap">
                <button class="btn small" onClick={() => void client.updateScene({ mapGrid: null })}>Forget it</button>
              </div>
              <SliderField label="Line width" value={cut.t} min={1} max={12} step={0.5} unit="px" onInput={(v) => adjT({ ...cut, t: v })} hint="Make this a little wider if a faint edge of a line is still showing." />
              <SliderField label="Lines shift left / right" value={round2(cut.x)} min={0} max={Math.max(1, Math.round(cutPer.x))} step={0.1} unit="px" onInput={(v) => adjT({ ...cut, x: v })} />
              <SliderField label="Lines shift up / down" value={round2(cut.y)} min={0} max={Math.max(1, Math.round(cutPer.y))} step={0.1} unit="px" onInput={(v) => adjT({ ...cut, y: v })} />
              {cut.hex && <SliderField label="Hex size" value={round2(cut.p)} min={Math.max(8, Math.round(cut.p * 0.85))} max={Math.round(cut.p * 1.15)} step={0.05} unit="px" onInput={(v) => adjT({ ...cut, p: v })} hint="Distance between hex centres. Only needed if the lines drift away from the hexes towards the edges." />}
            </>
          ) : <p class="hint">Nothing found yet. Press Find and hide it above.</p>}
        </Section>
      )}
    </>
  );
}

export function ScenePanel(props: { client: TableClient; ui: UiState; board: Board | null; onNewScene: () => void; onAutoLights?: () => void; onAddMap?: () => void }) {
  const { client, ui, board } = props;
  useClient(client);
  const d = useUi(ui);
  const meta = client.scene?.meta;
  const sceneId=client.scene?.id;
  const gridT = useThrottled((p: Partial<GridSettings>) => { void client.updateScene({ grid: p },{sceneId}); });
  const mapT = useThrottled((p: { mapScale?: number }) => { void client.updateScene(p,{sceneId}); });
  const bgT = useThrottled((bg: string) => { void client.updateScene({ bg },{sceneId}); });
  if (!client.isDM) return null;

  if (!meta) {
    return (
      <>
        <p class="muted">No scene is open.</p>
        <button class="btn primary" onClick={props.onNewScene}>+ New scene</button>
      </>
    );
  }
  const g = meta.grid;
  const blankPage = isBlankPage(meta);
  const setGrid = (p: Partial<GridSettings>) => { void client.updateScene({ grid: p }); };
  const hex = isHex(g);
  const per = gridPeriod(g);

  async function replaceMap(f: File) {
    try {
      const up = await uploadImage(client, f, 'map', f.name);
      await client.setSceneMap(up.url, up.w, up.h);
      toast('Map updated', 'ok');
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <>
      <Section id="map" title="Map">
        <div class="row wrap">
          <FileButton label={meta.mapUrl ? 'Replace map…' : 'Add map…'} onFile={replaceMap} />
          {!meta.mapUrl && !blankPage && <button class="btn small" title="No map picture: the scene is just squares" onClick={() => void client.makeBlankPage()}>Just a grid</button>}
          <button class="btn small" onClick={() => board?.fit()}>Fit view</button>
        </div>
        {blankPage && <GridSquares cols={Math.round(meta.mapW / g.cell)} rows={Math.round(meta.mapH / g.cell)} onChange={(cols, rows) => void client.resizeBlankPage(cols, rows)} />}
        <Toggle checked={meta.mapLocked} onChange={(v) => { void client.updateScene({ mapLocked: v }); if (v) ui.set({ mapSelected: false }); }}
          label="Lock map" hint="Locked: clicking and box-selecting never touches the map." />
        {!meta.mapLocked && (
          <SliderField label="Map size" value={Math.round(meta.mapScale * 100)} min={10} max={400} step={1} unit="%"
            onInput={(v) => mapT({ mapScale: v / 100 })} hint="Drag the map on the board to move it." />
        )}
        <ExtraMaps client={client} meta={meta} ui={ui} onAdd={props.onAddMap} />
        <Field label="Background colour" hint="Shown behind and around the map.">
          <input type="color" value={meta.bg} onInput={(e) => bgT((e.target as HTMLInputElement).value)} />
        </Field>
      </Section>

      <Section id="grid" title="Grid">
        <div class="field">
          <span class="field-label">Grid type</span>
          <GridChoices selected={currentOverlay(g)} onChoose={(choice) => void board?.chooseGridOverlay(choice)} />
        </div>
        <Toggle checked={g.visible} onChange={(v) => setGrid({ visible: v })} label="Show grid" />
        <Toggle checked={g.snap} onChange={(v) => setGrid({ snap: v })} label="Snap tokens to grid" hint="Hold Alt while dragging to skip snapping." />
        <Field label="Grid colour"><input type="color" value={g.color} onInput={(e) => gridT({ color: gridColorToSave((e.target as HTMLInputElement).value) })} /></Field>

        <FitGrid client={client} board={board} meta={meta} ui={ui} />

        <Section id="grid-fine" title="Fine tune grid" defaultOpen={false}>
          <SliderField label={hex ? 'Hex size (side to side)' : 'Square size'} value={g.cell} min={10} max={300} step={0.1} unit="px" onInput={(v) => gridT({ cell: v })} />
          <SliderField label="Offset left / right" value={g.ox} min={0} max={Math.max(1, per.x)} step={0.1} unit="px" onInput={(v) => gridT({ ox: v })} />
          <SliderField label="Offset up / down" value={g.oy} min={0} max={Math.max(1, per.y)} step={0.1} unit="px" onInput={(v) => gridT({ oy: v })} />
          <SliderField label="Grid opacity" value={Math.round(g.opacity * 100)} min={0} max={100} unit="%" onInput={(v) => gridT({ opacity: v / 100 })} />
        </Section>
        <Section id="grid-rules" title="Distance rules" defaultOpen={false}>
          <div class="row">
            <Field label={hex ? 'Feet per hex' : 'Feet per square'}><input type="number" min={1} value={g.ft} onChange={(e) => setGrid({ ft: Math.max(1, Number((e.target as HTMLInputElement).value) || 5) })} /></Field>
            <Field label={hex ? 'Counting' : 'Diagonals'}>
              <select value={hex && g.rule === 'alt' ? 'chebyshev' : g.rule} onChange={(e) => setGrid({ rule: (e.target as HTMLSelectElement).value as GridSettings['rule'] })}>
                <option value="chebyshev">{hex ? 'Count hexes' : 'Every square 5 ft (5e)'}</option>
                {!hex && <option value="alt">5 / 10 / 5</option>}
                <option value="euclid">True distance</option>
              </select>
            </Field>
          </div>
        </Section>
      </Section>

      <Section id="fog" title="Fog of war">
        <Toggle checked={meta.fog.enabled} onChange={(v) => { void client.updateScene({ fog: { enabled: v } }); }} label="Fog of war on" />
        {!meta.fog.enabled && <p class="hint">Off: players see the whole map.</p>}
        {meta.fog.enabled && <Toggle checked={meta.fog.vision} onChange={(v) => { void client.updateScene({ fog: { vision: v } }); }} label="Tokens clear the fog around them"
          hint="As far as each token's Sight distance (set in Edit token)." />}
        {meta.fog.enabled && meta.fog.vision && (
          <>
            <Toggle checked={meta.fog.explore} onChange={(v) => { void client.updateScene({ fog: { explore: v } }); }} label="Remember what they have seen"
              hint="Ground a token has seen stays revealed. It is only recorded while your browser is open." />
            {meta.fog.explore && (
              <Toggle checked={meta.fog.dim} onChange={(v) => { void client.updateScene({ fog: { dim: v } }); }} label="Grey out what they cannot see right now"
                hint="Previously seen ground stays grey. Tokens and spells appear wherever your scouts can currently see." />
            )}
            <SightAll client={client} />
          </>
        )}
        <button class={`btn small ${d.tool === 'fog' ? 'primary' : ''}`} onClick={() => ui.set({ tool: d.tool === 'fog' ? 'select' : 'fog' })}>Fog tool (F)</button>
        <FogPlayers client={client} ui={ui} />
        <AdvancedFog client={client} />
      </Section>

      <Section id="light" title="Light and darkness" defaultOpen={false}>
        <LightingSection client={client} ui={ui} board={board} meta={meta} onAutoLights={props.onAutoLights} />
      </Section>
    </>
  );
}

const AMBIENT_HINT = {
  bright: 'Full daylight. Lights do nothing here.',
  dim: 'Twilight: everything is dimmer, and a light brightens the ground near it.',
  dark: 'Night or a dungeon: tokens see only lit ground, what their darkvision reaches, and what is right beside them.',
} as const;

/** How bright the scene is, and the lights you can place in it. */
function LightingSection(props: { client: TableClient; ui: UiState; board: Board | null; meta: SceneMeta; onAutoLights?: () => void }) {
  const { client, ui, board, meta } = props;
  const [preset, setPreset] = useState('Torch');
  useRerender((fn) => subscribeLights(fn), []);
  const lightChoices = [...LIGHT_PRESETS, ...customLights().map((c) => ({ name: c.name, light: c.light }))];
  const amb = meta.light.ambient;
  const fogSight = meta.fog.enabled && meta.fog.vision;
  async function place() {
    const p = lightChoices.find((l) => l.name === preset) ?? LIGHT_PRESETS[1];
    const at = board?.viewCenterWorld() ?? { x: 500, y: 500 };
    const cell = client.grid.cell;
    // a light sits where you put it, on a square's middle
    const x = client.grid.ox + (Math.floor((at.x - client.grid.ox) / cell) + 0.5) * cell;
    const y = client.grid.oy + (Math.floor((at.y - client.grid.oy) / cell) + 0.5) * cell;
    const hex = client.grid.shape !== 'square';
    const id = await client.addToken({ x: hex ? at.x : x, y: hex ? at.y : y, name: p.name, size: 0.5, shape: 'none', label: 'dm', hidden: true, light: { ...p.light } });
    ui.select([id]);
    toast(`${p.name} placed. Drag it where it should shine, or double-click it to change it. Players see its light, not the marker.`, 'ok', 3500);
  }
  return (
    <>
      <Field label="How bright is it here?" hint={AMBIENT_HINT[amb]}>
        <div class="seg">
          {([['bright', 'Daylight'], ['dim', 'Twilight'], ['dark', 'Dark']] as const).map(([k, label]) => (
            <button key={k} class={amb === k ? 'on' : ''} onClick={() => void client.updateScene({ light: { ambient: k } })}>{label}</button>
          ))}
        </div>
      </Field>
      {amb === 'dark' && !fogSight && (
        <div class="row wrap">
          <p class="hint" style={{ margin: 0 }}>Turn on fog and token sight so tokens only see what is lit.</p>
          <button class="btn small" onClick={() => void client.updateScene({ fog: { enabled: true, vision: true } })}>Turn them on</button>
        </div>
      )}
      <div class="row wrap">
        <select value={preset} onChange={(e) => setPreset((e.target as HTMLSelectElement).value)} title="The kind of light to place">
          {lightChoices.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.light.b} + {l.light.d} ft)</option>)}
        </select>
        <button class="btn small" disabled={!board} onClick={() => void place()}>Place a light</button>
        {props.onAutoLights && <button class="btn small" title="Work out where lights belong (lamps on the picture, unlit rooms) and add them all at once" onClick={props.onAutoLights}>Auto-add lights…</button>}
      </div>
      <p class="hint">A placed light shines for everyone; its marker is only on your screen. A token can carry a light too: Edit token, then Sight and lights.</p>
      <PaintedLightCard client={client} ui={ui} meta={meta} />
    </>
  );
}

const LIGHT_BRUSH_FT = [5, 10, 20, 40, 80];
const SOFT_EDGE_FT = [0, 10, 20, 40, 80];

/** Paint daylight and dim light straight onto the map, like a light with no source: a bright middle that fades out softly. */
function PaintedLightCard(props: { client: TableClient; ui: UiState; meta: SceneMeta }) {
  const { client, ui, meta } = props;
  const d = useUi(ui);
  useClient(client);
  const painting = d.tool === 'light';
  const amb = meta.light.ambient;
  const painted = [...(client.scene?.draws.values() ?? [])].filter((x) => x.dl).length;
  return (
    <div class="card">
      <div class="row wrap">
        <span class="field-label" style={{ marginBottom: 0 }}>Painted light</span>
        <button class={`btn small ${painting ? 'primary' : ''}`} aria-pressed={painting} title="Paint light onto the map with a round brush"
          onClick={() => ui.set({ tool: painting ? 'select' : 'light', dmPreview: false })}>
          {painting ? 'Done painting' : 'Paint light'}
        </button>
      </div>
      {painting && (
        <>
          <div class="seg">
            {([['day', 'Daylight'], ['dim', 'Dim light'], ['erase', 'Erase']] as const).map(([k, label]) => (
              <button key={k} class={d.lightPaint === k ? 'on' : ''} style={{ whiteSpace: 'nowrap' }} onClick={() => ui.set({ lightPaint: k })}>{label}</button>
            ))}
          </div>
          <Field label="Brush">
            <div class="chips">
              {LIGHT_BRUSH_FT.map((x) => <button key={x} class={`chip ${d.lightBrush === x ? 'on' : ''}`} onClick={() => ui.set({ lightBrush: x })}>{x} ft</button>)}
            </div>
          </Field>
        </>
      )}
      <Field label="Soft edge">
        <div class="chips">
          {SOFT_EDGE_FT.map((x) => <button key={x} class={`chip ${meta.light.edge === x ? 'on' : ''}`} onClick={() => void client.updateScene({ light: { edge: x } })}>{x === 0 ? 'Hard' : `${x} ft`}</button>)}
        </div>
      </Field>
      <p class="hint">{amb === 'bright' ? 'Painted light shows once the scene is Twilight or Dark.' : 'Daylight is full brightness; dim light is half as strong.'}</p>
      {painted > 0 && (
        <button class="btn small danger" onClick={async () => { const n = await client.clearDrawings((x) => !!x.dl, 'Clear painted light'); toast(n ? 'Cleared the painted light' : 'Nothing to clear', 'info', 1800); }}>Clear painted light</button>
      )}
    </div>
  );
}

/** Give every token that belongs to a player the same sight distance in one go. */
function SightAll(props: { client: TableClient }) {
  const { client } = props;
  const [ft, setFt] = useState('60');
  const party = [...(client.scene?.tokens.values() ?? [])].filter((t) => t.ownerUid);
  return (
    <div class="row wrap">
      <span class="field-label" style={{ marginBottom: 0 }}>Player tokens see</span>
      <input type="number" class="num" min={0} step={5} value={ft} onInput={(e) => setFt((e.target as HTMLInputElement).value)} />
      <span class="unit">ft</span>
      <button class="btn small" disabled={!party.length} title={party.length ? `Set the sight of ${party.length} token${party.length === 1 ? '' : 's'}` : 'No token belongs to a player yet'}
        onClick={() => { const n = Math.max(0, Number(ft) || 0); void client.updateTokens(party.map((t) => t.id), { sight: n }); toast(`${party.length} token${party.length === 1 ? '' : 's'} now see ${n} ft`, 'ok', 2000); }}>
        Apply to {party.length}
      </button>
    </div>
  );
}

/** The "Tokens" tab: everything on this scene in one list, including hidden tokens. */
export function TokenList(props: { client: TableClient; ui: UiState; board: Board | null; onEdit: (ids: string[]) => void; onPlayer?: (uid: string) => void }) {
  const { client, ui, board } = props;
  useClient(client);
  const d = useUi(ui);
  const [q, setQ] = useState('');
  const [lightsOpen, setLightsOpen] = useState(false);
  const sorted = [...(client.scene?.tokens.values() ?? [])].sort((a, b) => (a.name || '~').localeCompare(b.name || '~') || a.z - b.z);
  // torches and other light-only marks are props, not characters: they have their own folded list below the tokens
  const all = sorted.filter((t) => !isLightMark(t));
  const lights = sorted.filter((t) => isLightMark(t));
  const match = (t: Token) => !q.trim() || t.name.toLowerCase().includes(q.trim().toLowerCase());
  const shown = all.filter(match);
  const shownLights = lights.filter(match);
  const row = (t: Token) => {
    const owner = t.ownerUid ? client.players.get(t.ownerUid) : null;
    return (
      <li key={t.id} class={d.selection.has(t.id) ? 'on' : ''}
        onClick={(e) => { const m = e as MouseEvent; if (m.shiftKey || m.ctrlKey || m.metaKey) ui.select(d.selection.has(t.id) ? [...d.selection].filter((x) => x !== t.id) : [...d.selection, t.id]); else { ui.select([t.id]); board?.centerOn({ x: t.x, y: t.y }); } }}
        onDblClick={() => props.onEdit([t.id])}>
        <span class="tok-av" style={{ borderColor: t.ring }}>{t.img ? <img src={t.img} alt="" loading="lazy" /> : isLightMark(t) ? '💡' : (t.name || '?').charAt(0).toUpperCase()}</span>
        <span class="tok-name">
          <span class={t.hidden ? 'muted' : ''}>{t.name || 'Unnamed'}</span>
          {owner && <span class="tok-sub"><span class="dot" style={{ background: owner.color }} /> {owner.name}</span>}
          {t.hp != null && t.maxHp != null && <span class="tok-sub"><HpBar pct={pctOf(t.hp, t.maxHp) ?? 0} width={46} /> {t.hp}/{t.maxHp}</span>}
        </span>
        <button class={`icon-btn ${t.hidden ? 'on' : ''}`} title={isLightMark(t) ? (t.hidden ? 'Only the light shows to players, not the marker. Click to show the marker.' : 'Players see the marker. Click to hide it (the light stays).') : t.hidden ? 'Hidden from players. Click to reveal.' : 'Visible to players. Click to hide.'} aria-label={isLightMark(t) ? (t.hidden ? `Show the marker of ${t.name || 'light'} to players` : `Hide the marker of ${t.name || 'light'} from players`) : t.hidden ? `Show ${t.name || 'token'} to players` : `Hide ${t.name || 'token'} from players`}
          onClick={(e) => { e.stopPropagation(); void client.updateTokens([t.id], { hidden: !t.hidden }); }}>{t.hidden ? '🙈' : '👁'}</button>
        <button class={`icon-btn ${t.locked ? 'on' : ''}`} title={t.locked ? 'Locked. Click to unlock.' : 'Click to lock in place.'} aria-label={t.locked ? `Unlock ${t.name || 'token'}` : `Lock ${t.name || 'token'} in place`}
          onClick={(e) => { e.stopPropagation(); void client.updateTokens([t.id], { locked: !t.locked }); }}>{t.locked ? '🔒' : '🔓'}</button>
      </li>
    );
  };
  // a search that matches a light opens the lights list so the match is not hidden
  const open = lightsOpen || (!!q.trim() && shownLights.length > 0);
  const people = client.isDM ? [...client.players.values()].filter((p) => !p.dm).sort((a, b) => a.joinedAt - b.joinedAt) : [];
  return (
    <>
      {people.length > 0 && props.onPlayer && (
        <div class="tok-people">
          <span class="field-label">Players: click one for their saved tokens and handouts</span>
          <div class="row wrap" style={{ marginBottom: '8px' }}>
            {people.map((p) => (
              <button key={p.uid} class="chip" data-player={p.uid} title={`${p.name}: their saved tokens and handouts`} onClick={() => props.onPlayer?.(p.uid)}>
                <span class="dot" style={{ background: p.color }} /> {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <input type="text" placeholder={`Search ${all.length} token${all.length === 1 ? '' : 's'}…`} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style={{ marginBottom: '8px' }} />
      {shown.length === 0 && <p class="muted">{all.length ? 'No tokens match.' : 'No tokens on this scene yet. Press T to add one.'}</p>}
      <ul class="tok-list">{shown.map(row)}</ul>
      {lights.length > 0 && (
        <div class="tok-lights">
          <button class="btn small" aria-expanded={open} onClick={() => setLightsOpen(!lightsOpen)} title="Torches, lanterns and other lights placed on this scene">
            {open ? '▾' : '▸'} Lights ({lights.length})
          </button>
          {open && (shownLights.length ? <ul class="tok-list">{shownLights.map(row)}</ul> : <p class="muted">No lights match.</p>)}
        </div>
      )}
    </>
  );
}

/** The little tabs on the right edge. Each opens its own panel; click the open one again to fold it away. */
export function Rail(props: { client: TableClient; ui: UiState }) {
  const { client, ui } = props;
  useClient(client);
  const d = useUi(ui);
  const online = [...client.players.values()].filter((p) => p.online).length;
  const tabs: { id: DockTab; label: string; extra?: string }[] = client.isDM
    ? [{ id: 'scene', label: 'Scene' }, { id: 'tokens', label: 'Tokens' }, { id: 'players', label: 'Players', extra: online ? String(online) : undefined }]
    : [{ id: 'players', label: 'Players', extra: online ? String(online) : undefined }];
  return (
    <div class={`rail ${d.dockTab ? 'open' : ''}`}>
      {tabs.map((t) => (
        <button key={t.id} class={`rail-tab ${d.dockTab === t.id ? 'on' : ''}`} aria-pressed={d.dockTab === t.id}
          title={d.dockTab === t.id ? `Hide ${t.label}` : `Show ${t.label}`}
          onClick={() => ui.set({ dockTab: d.dockTab === t.id ? null : t.id })}>
          {t.label}{t.extra && <span class="rail-n">{t.extra}</span>}
        </button>
      ))}
    </div>
  );
}

const DOCK_TITLES: Record<DockTab, string> = { scene: 'Scene', tokens: 'Tokens', players: 'Players' };

/** The panel that opens beside the tabs. */
export function Dock(props: { client: TableClient; ui: UiState; board: Board | null; onNewScene: () => void; onAutoLights?: () => void; onAddMap?: () => void; onPlayer?: (uid: string) => void; onEdit: (ids: string[]) => void }) {
  const { client, ui } = props;
  useClient(client);
  const d = useUi(ui);
  const tab = d.dockTab;
  if (!tab || (!client.isDM && tab !== 'players')) return null;
  const sceneName = client.scene?.meta?.name;
  return (
    <aside class={`dock dock-${tab}`}>
      <div class="dock-head">
        <h3>{DOCK_TITLES[tab]}{tab === 'scene' && sceneName ? <span class="muted"> · {sceneName}</span> : null}</h3>
        <button class="icon-btn" title="Fold this panel away" aria-label="Hide panel" onClick={() => ui.set({ dockTab: null })}>⟩</button>
      </div>
      {tab === 'scene' && <ScenePanel key={client.scene?.id} client={client} ui={ui} board={props.board} onNewScene={props.onNewScene} onAutoLights={props.onAutoLights} onAddMap={props.onAddMap} />}
      {tab === 'tokens' && <TokenList client={client} ui={ui} board={props.board} onEdit={props.onEdit} onPlayer={props.onPlayer} />}
      {tab === 'players' && <PlayersPanel client={client} ui={ui} />}
    </aside>
  );
}
