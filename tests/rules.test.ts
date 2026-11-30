// Evaluates database.rules.json against realistic data with a small interpreter for the
// rules language (child/val/exists/parent, wildcards, cascading read/write, validate).
// It is not Firebase's own engine, but it exercises the rule *logic* we wrote.
import { describe, expect, it } from 'vitest';
import rules from '../database.rules.json';

type Auth = null | { uid: string; token: { email?: string; email_verified?: boolean } };
const OBJ = Symbol('object');

class Snap {
  constructor(private root: any, private path: string[]) {}
  private get v(): any {
    let cur = this.root;
    for (const k of this.path) { if (cur === null || typeof cur !== 'object') return null; cur = cur[k]; }
    return cur ?? null;
  }
  exists() { return this.v !== null; }
  val() { const v = this.v; return v !== null && typeof v === 'object' ? OBJ : v; }
  child(p: string) { return new Snap(this.root, [...this.path, ...p.split('/').filter(Boolean)]); }
  parent() { return new Snap(this.root, this.path.slice(0, -1)); }
  hasChild(p: string) { return this.child(p).exists(); }
  hasChildren(keys?: string[]) {
    const v = this.v;
    if (v === null || typeof v !== 'object') return false;
    return keys ? keys.every((k) => v[k] !== undefined && v[k] !== null) : Object.keys(v).length > 0;
  }
  isNumber() { return typeof this.v === 'number'; }
  isString() { return typeof this.v === 'string'; }
}

const clone = (x: any) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
function applyWrite(root: any, path: string[], value: any) {
  const out = clone(root) ?? {};
  if (path.length === 0) return value;
  let cur = out;
  for (let i = 0; i < path.length - 1; i++) { cur[path[i]] ??= {}; cur = cur[path[i]]; }
  if (value === null) delete cur[path[path.length - 1]]; else cur[path[path.length - 1]] = clone(value);
  return out;
}
function prune(v: any): any {
  if (v === null || typeof v !== 'object') return v;
  for (const k of Object.keys(v)) { v[k] = prune(v[k]); if (v[k] === undefined || v[k] === null || (typeof v[k] === 'object' && !Object.keys(v[k]).length)) delete v[k]; }
  return v;
}

function evalExpr(expr: string, ctx: { query?: Record<string,string>; auth: Auth; data: Snap; newData: Snap; root: Snap; vars: Record<string, string> }): boolean {
  const js = expr.replace(/\.replace\(/g, '.replaceAll(');
  const names = Object.keys(ctx.vars);
  try {
    const fn = new Function('query', 'auth', 'data', 'newData', 'root', ...names, `return (${js});`);
    return fn(ctx.query ?? {}, ctx.auth, ctx.data, ctx.newData, ctx.root, ...names.map((n) => ctx.vars[n])) === true;
  } catch { return false; }
}

interface Step { node: any; keys: string[]; vars: Record<string, string> }
function chain(path: string[]): Step[] {
  const steps: Step[] = [{ node: (rules as any).rules, keys: [], vars: {} }];
  let cur = (rules as any).rules;
  let vars: Record<string, string> = {};
  for (let i = 0; i < path.length; i++) {
    const k = path[i];
    let next = cur[k];
    if (next === undefined) {
      const w = Object.keys(cur).find((x) => x.startsWith('$'));
      if (w) { next = cur[w]; vars = { ...vars, [w]: k }; }
    }
    if (next === undefined || typeof next !== 'object') break;
    steps.push({ node: next, keys: path.slice(0, i + 1), vars });
    cur = next;
  }
  return steps;
}

function can(db: any, auth: Auth, op: 'read' | 'write', pathStr: string, value: any = null, query: Record<string,string> = {}): boolean {
  const path = pathStr.split('/').filter(Boolean);
  const newDb = op === 'write' ? prune(applyWrite(db, path, value)) : db;
  const steps = chain(path);
  let granted = false;
  for (const s of steps) {
    const expr = s.node[`.${op}`];
    if (typeof expr !== 'string') continue;
    if (evalExpr(expr, { query, auth, data: new Snap(db, s.keys), newData: new Snap(newDb, s.keys), root: new Snap(db, []), vars: s.vars })) { granted = true; break; }
  }
  if (!granted) return false;
  if (op === 'write' && value !== null) return validate(db, newDb, auth, path, steps[steps.length - 1], steps.length - 1 === path.length ? steps[steps.length - 1].vars : steps[steps.length - 1].vars, path);
  return true;
}

function validate(db: any, newDb: any, auth: Auth, path: string[], last: Step, vars: Record<string, string>, keys: string[]): boolean {
  // Only the written node and its descendants are validated, and only if the rule chain reaches them.
  if (last.keys.length !== path.length) return true;
  const walk = (node: any, k: string[], v: Record<string, string>): boolean => {
    const snap = new Snap(newDb, k);
    if (!snap.exists()) return true;
    const expr = node['.validate'];
    if (typeof expr === 'string' && !evalExpr(expr, { auth, data: new Snap(db, k), newData: snap, root: new Snap(db, []), vars: v })) return false;
    const val = new Snap(newDb, k) as any;
    const raw = (() => { let cur = newDb; for (const x of k) cur = cur?.[x]; return cur; })();
    if (raw && typeof raw === 'object') {
      for (const child of Object.keys(raw)) {
        let sub = node[child];
        let vv = v;
        if (sub === undefined) { const w = Object.keys(node).find((x) => x.startsWith('$')); if (w) { sub = node[w]; vv = { ...v, [w]: child }; } }
        if (sub && typeof sub === 'object' && !walk(sub, [...k, child], vv)) return false;
      }
    }
    void val;
    return true;
  };
  return walk(last.node, keys, vars);
}

// ---------------------------------------------------------------- fixture
const allTrue = { playersMoveAnyToken: true, playersCreateTokens: true, playersDeleteAnyToken: true, playersPing: true, playersDraw: true, playersMeasure: true };
const T = 'tables/T1';
function makeDb(perm: Record<string, boolean> = allTrue) {
  return {
    config: { allowedEmails: { 'dm@gmail,com': true } },
    tables: {
      T1: {
        owner: 'dm-uid',
        meta: { name: 'Table', activeScene: 'S1' },
        settings: { perm },
        upload: { key: 'k' },
        players: { p1: { name: 'Aria' }, p3: { name: 'Aria again', rid: 'p1' } },
        scenes: {
          S1: {
            meta: { name: 'Live' },
            tokens: {
              free: { x: 1, y: 1 },
              nobody: { x: 1, y: 1, gmOnly: true },
              mine: { x: 1, y: 1, ownerUid: 'p1' },
              theirs: { x: 1, y: 1, ownerUid: 'p2' },
              locked: { x: 1, y: 1, ownerUid: 'p1', locked: true },
            },
            fogOps: { a: { m: 'r', t: 'rect', p: '0,0,1,1' } },
          },
          S2: { meta: { name: 'Prep' } },
        },
        dm: { sceneIndex: { S1: { name: 'Live', order: 1 } }, scenes: { S1: { tokens: { secret: { x: 5 } } } } },
      },
    },
    users: { 'dm-uid': { tables: { T1: { name: 'Table' } } }, other: {} },
  };
}
const dm: Auth = { uid: 'dm-uid', token: { email: 'DM@gmail.com', email_verified: true } };
const p1: Auth = { uid: 'p1', token: {} };
const p2: Auth = { uid: 'p2', token: {} };
const p3: Auth = { uid: 'p3', token: {} };
const stranger: Auth = { uid: 'g1', token: { email: 'rando@gmail.com', email_verified: true } };

describe('security rules: access', () => {
  const db = makeDb();
  it('a player requests placement and only the GM supplies its answer', () => {
    const path=T+'/players/p1/placement', request={id:'req',sid:'S1'};
    expect(can(db,p1,'write',path,request)).toBe(true);
    expect(can(db,p1,'write',path,{...request,answer:{x:10,y:20}})).toBe(false);
    expect(can(db,p2,'write',path,request)).toBe(false);
    expect(can(db,dm,'write',path,{...request,answer:{x:10,y:20}})).toBe(true);
    expect(can(db,dm,'write',path,{...request,answer:{x:'off-map',y:20}})).toBe(false);
  });
  it('only a member querying their own assignments can read tokens on an inactive map', () => {
    const path = T + '/scenes/S2/tokens';
    expect(can(db,p1,'read',path,null,{orderByChild:'ownerUid',equalTo:'p1'})).toBe(true);
    expect(can(db,p1,'read',path)).toBe(false);
    expect(can(db,p1,'read',path,null,{orderByChild:'ownerUid',equalTo:'p2'})).toBe(false);
    expect(can(db,p2,'read',path,null,{orderByChild:'ownerUid',equalTo:'p2'})).toBe(false);
    expect(can(db,p1,'read',T+'/tokenMaps/p2')).toBe(false);
    expect(can(db,p1,'read',T+'/tokenMaps/p1')).toBe(true);
  });
  it('a player may release their assigned inactive token but cannot edit or take another', () => {
    const state = applyWrite(db,[...T.split('/'),'scenes','S2','tokens','cat'],{ownerUid:'p1',x:1,y:2});
    const path = T+'/scenes/S2/tokens/cat/';
    expect(can(state,p1,'write',path+'ownerUid',null)).toBe(true);
    expect(can(state,p2,'write',path+'ownerUid',null)).toBe(false);
    expect(can(state,p1,'write',path+'x',16)).toBe(false);
    expect(can(state,p2,'write',path+'gmOnly',true)).toBe(false);
  });
  it('nobody can list tables or the allowlist', () => {
    expect(can(db, p1, 'read', 'tables')).toBe(false);
    expect(can(db, dm, 'read', 'config/allowedEmails')).toBe(false);
    expect(can(db, null, 'read', `${T}/meta`)).toBe(false);
  });
  it('you can read only your own allowlist entry', () => {
    expect(can(db, dm, 'read', 'config/allowedEmails/dm@gmail,com')).toBe(true);
    expect(can(db, stranger, 'read', 'config/allowedEmails/dm@gmail,com')).toBe(false);
    expect(can(db, stranger, 'read', 'config/allowedEmails/rando@gmail,com')).toBe(true);
  });
  it('anyone signed in can read table basics and the live scene', () => {
    expect(can(db, p1, 'read', `${T}/meta`)).toBe(true);
    expect(can(db, p1, 'read', `${T}/players`)).toBe(true);
    expect(can(db, p1, 'read', `${T}/scenes/S1`)).toBe(true);
    expect(can(db, p1, 'read', `${T}/upload/key`)).toBe(true);
  });
  it('players cannot read scenes that are not live, or any DM-only data', () => {
    expect(can(db, p1, 'read', `${T}/scenes/S2`)).toBe(false);
    expect(can(db, p1, 'read', `${T}/dm`)).toBe(false);
    expect(can(db, p1, 'read', `${T}/dm/scenes/S1/tokens`)).toBe(false);
    expect(can(db, p1, 'read', `${T}/scenes`)).toBe(false);
  });
  it('the DM reads everything of their table', () => {
    expect(can(db, dm, 'read', `${T}/scenes/S2`)).toBe(true);
    expect(can(db, dm, 'read', `${T}/dm`)).toBe(true);
  });
  it('library data is private to its owner', () => {
    expect(can(db, dm, 'read', 'users/dm-uid/library')).toBe(true);
    expect(can(db, p1, 'read', 'users/dm-uid/library')).toBe(false);
  });
});

describe('security rules: tables and DM powers', () => {
  const db = makeDb();
  it('only allowlisted, verified Google accounts can claim a table', () => {
    const empty = { config: db.config, tables: {} };
    expect(can(empty, dm, 'write', 'tables/NEW/owner', 'dm-uid')).toBe(true);
    expect(can(empty, stranger, 'write', 'tables/NEW/owner', 'g1')).toBe(false);
    expect(can(empty, p1, 'write', 'tables/NEW/owner', 'p1')).toBe(false);
    expect(can(empty, { uid: 'dm-uid', token: { email: 'dm@gmail.com', email_verified: false } }, 'write', 'tables/NEW/owner', 'dm-uid')).toBe(false);
  });
  it('an existing table cannot be taken over', () => {
    expect(can(db, dm, 'write', `${T}/owner`, 'dm-uid')).toBe(false);
    expect(can(db, stranger, 'write', `${T}/owner`, 'g1')).toBe(false);
  });
  it('only the owner can remove the owner marker, which is how a table is deleted', () => {
    expect(can(db, dm, 'write', `${T}/owner`, null)).toBe(true);
    expect(can(db, p1, 'write', `${T}/owner`, null)).toBe(false);
    expect(can(db, stranger, 'write', `${T}/owner`, null)).toBe(false);
    // players, chars and scenes can only be cleared entry by entry, so deleting a table does that
    expect(can(db, dm, 'write', `${T}/players`, null)).toBe(false);
    expect(can(db, dm, 'write', `${T}/players/p1`, null)).toBe(true);
    expect(can(db, dm, 'write', `${T}/scenes/S1`, null)).toBe(true);
    expect(can(db, dm, 'write', `${T}/dm`, null)).toBe(true);
  });
  it('the owner writes meta, settings, scenes and DM data; players cannot', () => {
    for (const p of [`${T}/meta/activeScene`, `${T}/settings/perm`, `${T}/scenes/S1/meta/grid`, `${T}/scenes/S1/fogOps/b`, `${T}/dm/scenes/S1/tokens/x`, `${T}/upload/key`]) {
      expect(can(db, dm, 'write', p, { a: 1 })).toBe(true);
      expect(can(db, p1, 'write', p, { a: 1 })).toBe(false);
    }
  });
  it('the DM keeps templates under their own account; nobody else can write there', () => {
    expect(can(db, dm, 'write', 'users/dm-uid/tokenLib/c1', { name: 'Goblin', t: { size: 1 } })).toBe(true);
    expect(can(db, dm, 'write', 'users/other/tokenLib/c1', { name: 'Goblin', t: { size: 1 } })).toBe(false);
    expect(can(db, p1, 'write', 'users/p1/tokenLib/c1', { name: 'Aria', t: { size: 1 } })).toBe(false); // a player's characters are with the table now
    expect(can(db, p1, 'read', 'users/dm-uid/tokenLib')).toBe(false);
  });
  it('a player keeps their characters with the table, under their own identity', () => {
    expect(can(db, p1, 'write', `${T}/chars/p1/c1`, { name: 'Aria', t: { size: 1 } })).toBe(true);
    expect(can(db, p1, 'write', `${T}/chars/p1/c1`, null)).toBe(true);
    expect(can(db, p1, 'read', `${T}/chars/p1`)).toBe(true);
    expect(can(db, null, 'write', `${T}/chars/p1/c1`, { name: 'x', t: {} })).toBe(false);
  });
  it('a player who took an old identity (picked their name) uses that identity\'s characters', () => {
    expect(can(db, p3, 'read', `${T}/chars/p1`)).toBe(true);
    expect(can(db, p3, 'write', `${T}/chars/p1/c1`, { name: 'Aria', t: { size: 1 } })).toBe(true);
    expect(can(db, p3, 'read', `${T}/chars/p3`)).toBe(true); // and still their own
  });
  it('a player cannot use someone else\'s characters, and the DM can see them all', () => {
    expect(can(db, p2, 'read', `${T}/chars/p1`)).toBe(false);
    expect(can(db, p2, 'write', `${T}/chars/p1/c1`, { name: 'x', t: { size: 1 } })).toBe(false);
    expect(can(db, dm, 'read', `${T}/chars`)).toBe(true);
    expect(can(db, p1, 'read', `${T}/chars`)).toBe(false);
  });
  it('a saved character needs a name and its settings, and a short name', () => {
    expect(can(db, p1, 'write', `${T}/chars/p1/c1`, { name: 'Aria' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/chars/p1/c1`, { t: { size: 1 } })).toBe(false);
    expect(can(db, p1, 'write', `${T}/chars/p1/c1`, { name: 'x'.repeat(61), t: { size: 1 } })).toBe(false);
  });
  it('a player entry may carry an identity, as text', () => {
    expect(can(db, p1, 'write', `${T}/players/p1/rid`, 'p9')).toBe(true);
    expect(can(db, p1, 'write', `${T}/players/p1/rid`, 5)).toBe(false);
  });
  it('a DM can only write their own library', () => {
    expect(can(db, dm, 'write', 'users/dm-uid/library/maps/x', { url: 'u' })).toBe(true);
    expect(can(db, dm, 'write', 'users/other/library/maps/x', { url: 'u' })).toBe(false);
    expect(can(db, stranger, 'write', 'users/g1/library/maps/x', { url: 'u' })).toBe(false);
  });
});

describe('security rules: tokens with permissive settings', () => {
  const db = makeDb();
  it('players create tokens they own, but not for someone else', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/new`, { x: 1, y: 1, ownerUid: 'p1' })).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/new`, { x: 1, y: 1, ownerUid: 'p2' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/new`, { x: 1, y: 1 })).toBe(false);
  });
  it('trusting: players move any unlocked token but never a locked one', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/theirs/x`, 50)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/free/y`, 50)).toBe(false);
    expect(can(db, p2, 'write', `${T}/scenes/S1/tokens/locked/x`, 50)).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/locked/x`, 50)).toBe(false);
  });
  it('Nobody stays GM-only even at a trusting table', () => {
    const path = `${T}/scenes/S1/tokens/nobody`;
    expect(can(db, p1, 'write', path + '/x', 50)).toBe(false);
    expect(can(db, p1, 'write', path + '/ownerUid', 'p1')).toBe(false);
    expect(can(db, p1, 'write', path, null)).toBe(false);
    expect(can(db, dm, 'write', path, { x: 1, y: 1, ownerUid: 'p1' })).toBe(true);
  });
  it('players cannot steal a token someone else controls', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/theirs/ownerUid`, 'p1')).toBe(false);
    expect(can(db, p1, 'write', T + '/scenes/S1/tokens/theirs/ownerUid', null)).toBe(false);
  });
  it('players cannot touch the DM-only subtree or other scenes', () => {
    expect(can(db, p1, 'write', `${T}/dm/scenes/S1/tokens/secret/x`, 1)).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S2/tokens/x`, { x: 1, ownerUid: 'p1' })).toBe(false);
  });
  it('players ping as themselves only', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/pings/a`, { x: 1, y: 2, uid: 'p1' })).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/pings/a`, { x: 1, y: 2, uid: 'p2' })).toBe(false);
  });
  it('players write their own presence record only', () => {
    expect(can(db, p1, 'write', `${T}/players/p1/online`, true)).toBe(true);
    expect(can(db, p1, 'write', `${T}/players/p2/online`, true)).toBe(false);
  });
});

describe('security rules: tokens with the standard preset', () => {
  const db = makeDb({ ...allTrue, playersMoveAnyToken: false, playersDeleteAnyToken: false });
  it('players move only their own token', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/mine/x`, 9)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/theirs/x`, 9)).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/free/x`, 9)).toBe(false);
  });
  it('only the GM can assign a legacy ownerless token', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/free/ownerUid`, 'p1')).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/free/ownerUid`, 'p2')).toBe(false);
    expect(can(db, dm, 'write', T + '/scenes/S1/tokens/free/ownerUid', 'p1')).toBe(true);
  });
  it('delete is limited to own tokens', () => {
    expect(can(db, p2, 'write', `${T}/scenes/S1/tokens/theirs`, null)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/theirs`, null)).toBe(false);
  });
  it('the DM can still do anything, including reassigning tokens', () => {
    expect(can(db, dm, 'write', `${T}/scenes/S1/tokens/theirs/ownerUid`, 'p1')).toBe(true);
    expect(can(db, dm, 'write', `${T}/scenes/S1/tokens/locked/x`, 5)).toBe(true);
  });
});

describe('security rules: strict preset', () => {
  const db = makeDb({ playersMoveAnyToken: false, playersCreateTokens: false, playersDeleteAnyToken: false, playersPing: false, playersDraw: false, playersMeasure: true });
  it('blocks creating tokens and pinging', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/new`, { x: 1, ownerUid: 'p1' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/pings/a`, { x: 1, y: 2, uid: 'p1' })).toBe(false);
  });
  it('still lets players move their assigned token', () => {
    expect(can(db, p1, 'write', `${T}/scenes/S1/tokens/mine/x`, 9)).toBe(true);
  });
});

describe('security rules: drawings and live plotting', () => {
  const draw = { uid: 'p1', k: 'pen', p: '0,0,10,10' };
  const withDraw = () => {
    const db: any = makeDb();
    db.tables.T1.scenes.S1.draw = { mine: { ...draw }, theirs: { ...draw, uid: 'p2' } };
    return db;
  };
  it('players with the draw permission add drawings as themselves, and only edit or remove their own', () => {
    const db = withDraw();
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/new`, draw)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/new`, { ...draw, uid: 'p2' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/mine`, { ...draw, p: '1,1,2,2' })).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/mine`, null)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/theirs`, { ...draw, uid: 'p2', p: '1,1,2,2' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/theirs`, null)).toBe(false);
  });
  it('a player cannot hand their drawing to someone else or make a malformed one', () => {
    const db = withDraw();
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/mine`, { ...draw, uid: 'p2' })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/draw/bad`, { uid: 'p1', k: 'pen' })).toBe(false);
  });
  it('the DM can change and remove anyone\'s drawing', () => {
    const db = withDraw();
    expect(can(db, dm, 'write', `${T}/scenes/S1/draw/theirs`, { ...draw, uid: 'p2', p: '5,5,6,6' })).toBe(true);
    expect(can(db, dm, 'write', `${T}/scenes/S1/draw/theirs`, null)).toBe(true);
  });
  it('drawing is off when the table says so, and not allowed on a scene that is not live', () => {
    const off = withDraw();
    off.tables.T1.settings.perm = { ...allTrue, playersDraw: false };
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/new`, draw)).toBe(false);
    expect(can(withDraw(), p1, 'write', `${T}/scenes/S2/draw/new`, draw)).toBe(false);
    expect(can(off, dm, 'write', `${T}/scenes/S1/draw/new`, { ...draw, uid: 'dm-uid' })).toBe(true);
  });
  it('spell templates have their own switch: on unless the table turns them off, even when drawing is off', () => {
    const cone = { uid: 'p1', k: 'cone', p: '0,0,40,0' };
    const off = withDraw();
    off.tables.T1.settings.perm = { ...allTrue, playersDraw: false }; // no template setting saved (an older table): templates stay allowed
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/c1`, cone)).toBe(true);
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/c1`, { ...cone, uid: 'p2' })).toBe(false);
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/pen1`, draw)).toBe(false);
    off.tables.T1.scenes.S1.draw.mycone = { ...cone };
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/mycone`, { ...cone, p: '0,0,10,10' })).toBe(true);
    expect(can(off, p1, 'write', `${T}/scenes/S1/draw/mycone`, null)).toBe(true);
    const none = withDraw();
    none.tables.T1.settings.perm = { ...allTrue, playersDraw: false, playersTemplates: false };
    expect(can(none, p1, 'write', `${T}/scenes/S1/draw/c1`, cone)).toBe(false);
    const on = withDraw();
    on.tables.T1.settings.perm = { ...allTrue, playersDraw: false, playersTemplates: true };
    expect(can(on, p1, 'write', `${T}/scenes/S1/draw/c1`, { ...cone, k: 'emanation' })).toBe(true);
    expect(can(on, p1, 'write', `${T}/scenes/S1/draw/c1`, { ...cone, k: 'terrain' })).toBe(false);
  });
  it('everyone writes only their own live plotting entry', () => {
    const db = withDraw();
    expect(can(db, p1, 'write', `${T}/scenes/S1/live/p1`, { ruler: { ax: 0, ay: 0, bx: 5, by: 5 } })).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/live/p2`, { ruler: { ax: 0, ay: 0, bx: 5, by: 5 } })).toBe(false);
    expect(can(db, p1, 'read', `${T}/scenes/S1/live`)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S2/live/p1`, { ruler: { ax: 0, ay: 0, bx: 5, by: 5 } })).toBe(false);
  });
});

describe('player-operated doors', () => {
  const db = makeDb();
  const doors = {
    allowed: { k: 'd', v: 1, po: 1 }, legacy: { k: 'd', v: 1 },
    hidden: { k: 'd', po: 1 }, window: { k: 'n', v: 1, po: 1 },
  };
  for (const scene of Object.values(db.tables.T1.scenes)) Object.assign(scene, { walls: doors });
  const path = `${T}/scenes/S1/walls`;
  it('map visibility immediately governs both legacy and newly placed doors', () => {
    const pref = (T+'/scenes/S1/meta/showPlayerWalls').split('/');
    for (const show of [false,true]) {
      const map=applyWrite(db,pref,show);
      for (const id of ['allowed','hidden']) expect(can(map,p1,'write',path+'/'+id+'/o',1)).toBe(show);
      for (const id of ['legacy','window']) expect(can(map,p1,'write',path+'/'+id+'/o',1)).toBe(false);
      expect(can(map,p1,'write',pref.join('/'),!show)).toBe(false);
    }
  });
  it('a joined player can open and close an enabled door on the active scene', () => {
    const flag = `${path}/allowed/o`;
    expect(can(db, p1, 'write', flag, 1)).toBe(true);
    expect(can(applyWrite(db, flag.split('/'), 1), p1, 'write', flag, null)).toBe(true);
    expect(can(db, p1, 'write', flag, {invalid:1})).toBe(false);
    expect(can(db, null, 'write', flag, 1)).toBe(false);
    expect(can(db, {uid:'visitor', token:{}}, 'write', flag, 1)).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S2/walls/allowed/o`, 1)).toBe(false);
  });
  it('players cannot enable doors, replace them, open hidden doors or operate windows', () => {
    for (const id of ['legacy','hidden','window','missing']) expect(can(db, p1, 'write', `${path}/${id}/o`, 1)).toBe(false);
    expect(can(db, p1, 'write', `${path}/legacy/po`, 1)).toBe(false);
    expect(can(db, p1, 'write', `${path}/allowed`, null)).toBe(false);
    expect(can(db, p1, 'write', `${path}/allowed`, doors.allowed)).toBe(false);
  });
});

describe('security rules: initiative and hit points', () => {
  const db: any = makeDb();
  db.tables.T1.dm.scenes.S1.init = { round: 1, entries: { a: { i: 12, o: 1, h: true } } };
  db.tables.T1.dm.scenes.S1.hp = { mine: { hp: 5, max: 9 } };
  db.tables.T1.scenes.S1.initPub = { round: 1, entries: { b: { i: 9, o: 1 } } };
  it('players cannot read the DM\'s order or any hit points', () => {
    expect(can(db, p1, 'read', `${T}/dm/scenes/S1/init`)).toBe(false);
    expect(can(db, p1, 'read', `${T}/dm/scenes/S1/hp`)).toBe(false);
    expect(can(db, p1, 'read', `${T}/dm/scenes/S1/hp/mine`)).toBe(false);
    expect(can(db, dm, 'read', `${T}/dm/scenes/S1/init`)).toBe(true);
    expect(can(db, dm, 'read', `${T}/dm/scenes/S1/hp`)).toBe(true);
  });
  it('players can read the revealed order but never change it', () => {
    expect(can(db, p1, 'read', `${T}/scenes/S1/initPub`)).toBe(true);
    expect(can(db, p1, 'write', `${T}/scenes/S1/initPub`, { round: 9, entries: { x: { i: 99, o: 1 } } })).toBe(false);
    expect(can(db, p1, 'write', `${T}/scenes/S1/initPub/entries/b/i`, 99)).toBe(false);
    expect(can(db, dm, 'write', `${T}/scenes/S1/initPub`, { round: 2, entries: { x: { i: 5, o: 1 } } })).toBe(true);
  });
  it('players cannot write hit points or the DM\'s order', () => {
    expect(can(db, p1, 'write', `${T}/dm/scenes/S1/hp/mine`, { hp: 99, max: 99 })).toBe(false);
    expect(can(db, p1, 'write', `${T}/dm/scenes/S1/init`, null)).toBe(false);
    expect(can(db, dm, 'write', `${T}/dm/scenes/S1/hp/mine`, { hp: 1, max: 9 })).toBe(true);
  });
  it('the revealed order of a scene that is not live is unreadable to players', () => {
    const other: any = makeDb();
    other.tables.T1.scenes.S2.initPub = { round: 1, entries: { b: { i: 9, o: 1 } } };
    expect(can(other, p1, 'read', `${T}/scenes/S2/initPub`)).toBe(false);
  });
});
