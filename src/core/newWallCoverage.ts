import type { Piece } from './walltrace';

// Subtract existing collinear coverage, including doors. Reapplying a draft
// must neither double a wall nor lay a solid segment over an existing door.
export function newWallCoverage(draft: Piece[], existing: Piece[], tolerance: number) {
  if (!draft.length) return [];
  const out: Piece[] = [];
  // Existing terrain can extend beyond the map image. Only index bins that
  // a proposed wall could query.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { a, b } of draft) {
    minX = Math.min(minX, a.x, b.x);
    maxX = Math.max(maxX, a.x, b.x);
    minY = Math.min(minY, a.y, b.y);
    maxY = Math.max(maxY, a.y, b.y);
  }
  const bins = new Map<string, Piece[]>();
  const size = Math.max(16, tolerance * 32);
  function visit(s: Piece, fn: (key: string) => void) {
    const x0 = Math.floor((Math.max(minX, Math.min(s.a.x, s.b.x)) - tolerance) / size), x1 = Math.floor((Math.min(maxX, Math.max(s.a.x, s.b.x)) + tolerance) / size);
    const y0 = Math.floor((Math.max(minY, Math.min(s.a.y, s.b.y)) - tolerance) / size), y1 = Math.floor((Math.min(maxY, Math.max(s.a.y, s.b.y)) + tolerance) / size);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) fn(x + ',' + y);
  }
  function remember(s: Piece) {
    visit(s, key => {
      const bin = bins.get(key);
      if (bin) bin.push(s); else bins.set(key, [s]);
    });
  }
  existing.forEach(remember);
  for (const s of draft) {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, length = Math.hypot(dx, dy);
    if (length < .25) continue;
    const ux = dx / length, uy = dy / length;
    const nearby = new Set<Piece>();
    visit(s, key => bins.get(key)?.forEach(p => nearby.add(p)));
    const cuts: [number, number][] = [];
    for (const p of nearby) {
      const px = p.b.x - p.a.x, py = p.b.y - p.a.y;
      if (Math.abs(px * uy - py * ux) > .12 * Math.hypot(px, py)) continue;
      if ([p.a, p.b].some(v => Math.abs((v.x - s.a.x) * uy - (v.y - s.a.y) * ux) > tolerance)) continue;
      const along = [p.a, p.b].map(v => (v.x - s.a.x) * ux + (v.y - s.a.y) * uy);
      const lo = Math.max(0, Math.min(...along)), hi = Math.min(length, Math.max(...along));
      if (hi > lo) cuts.push([lo, hi]);
    }
    const point = (t: number) => ({ x: s.a.x + t * ux, y: s.a.y + t * uy });
    let start = 0;
    for (const [lo, hi] of cuts.sort((a, b) => a[0] - b[0])) {
      if (lo - start > tolerance) out.push({ a: point(start), b: point(lo) });
      start = Math.max(start, hi);
    }
    if (!cuts.length) out.push(s);
    else if (length - start > tolerance) out.push({ a: point(start), b: s.b });
    remember(s);
  }
  return out;
}
