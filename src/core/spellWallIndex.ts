import type { Vec } from '../types';
import type { Seg } from './walls';
interface Entry {
  wall: Seg;
  order: number;
}
interface Node {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  entries?: Entry[];
  left?: Node;
  right?: Node;
}
function bounds(entries: Entry[]): Node {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const {
    wall: {
      a,
      b
    }
  } of entries) {
    x0 = Math.min(x0, a.x, b.x);
    y0 = Math.min(y0, a.y, b.y);
    x1 = Math.max(x1, a.x, b.x);
    y1 = Math.max(y1, a.y, b.y);
  }
  return {
    x0,
    y0,
    x1,
    y1
  };
}
function split(entries: Entry[]): Node {
  const node = bounds(entries);
  if (entries.length <= 8) {
    node.entries = entries;
    return node;
  }
  const axis = node.x1 - node.x0 >= node.y1 - node.y0 ? 'x' : 'y';
  entries.sort((l, r) => l.wall.a[axis] + l.wall.b[axis] - (r.wall.a[axis] + r.wall.b[axis]));
  const mid = entries.length >> 1;
  node.left = split(entries.slice(0, mid));
  node.right = split(entries.slice(mid));
  return node;
}
function buildRayIndex(walls: Seg[]) {
  const tree = split(walls.map((wall, order) => ({wall, order})));
  return (from: Vec, to: Vec, each: (entry: Entry) => void, margin = 1e-5) => {
    const dx = to.x - from.x, dy = to.y - from.y;
    function visit(n: Node) {
      let lo = 0,
        hi = 1;
      if (dx) {
        const p = (n.x0 - margin - from.x) / dx,
          q = (n.x1 + margin - from.x) / dx;
        lo = Math.max(lo, Math.min(p, q));
        hi = Math.min(hi, Math.max(p, q));
      } else if (from.x < n.x0 - margin || from.x > n.x1 + margin) return;
      if (dy) {
        const p = (n.y0 - margin - from.y) / dy,
          q = (n.y1 + margin - from.y) / dy;
        lo = Math.max(lo, Math.min(p, q));
        hi = Math.min(hi, Math.max(p, q));
      } else if (from.y < n.y0 - margin || from.y > n.y1 + margin) return;
      if (lo > hi) return;
      if (n.entries) {
        for (const entry of n.entries) each(entry);
      } else {
        visit(n.left!);
        visit(n.right!);
      }
    }
    visit(tree);
  };
}

/** Return the first authored blocker, since the wrap solver tries its ends. */
export function indexSpellWalls(walls: Seg[]) {
  const visit = buildRayIndex(walls);
  return (from: Vec, to: Vec, blocks: (s: Seg) => boolean) => {
    let best: Entry | undefined;
    visit(from, to, e => {
      if ((!best || e.order < best.order) && blocks(e.wall)) best = e;
    });
    return best?.wall;
  };
}

const movementIndexes = new WeakMap<Seg[], ReturnType<typeof buildRayIndex>>();

/** Movement needs all crossings. Reuse the index across legs and drags while
 * the terrain geometry is unchanged. Small collections are cheaper to scan. */
export function visitMovementEdges(walls: Seg[], from: Vec, to: Vec, each: (wall: Seg) => void) {
  if (walls.length < 64) {
    walls.forEach(each);
    return;
  }
  let visit = movementIndexes.get(walls);
  if (!visit) {
    visit = buildRayIndex(walls);
    movementIndexes.set(walls,visit);
  }
  // crossing() accepts a 1e-7 extension at either end of the leg.
  const margin = 1e-5 + Math.max(Math.abs(to.x-from.x), Math.abs(to.y-from.y))*1e-7;
  visit(from,to,entry => each(entry.wall),margin);
}
