import type { Vec } from '../types';
import { nearestOnSeg } from './walls';
import type { Piece } from './walltrace';

const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

// Replace the shorter connected stretch between two picks. Splitting only the
// picked segments preserves adjacent branches and both ends of the wall.
export function refitWall(draft: Piece[], start: Vec, end: Vec, through: Vec, tolerance: number, bounds: { width: number; height: number }): Piece[] | undefined {
  if (distance(start, end) < 1) return;
  let parts = draft.slice();
  for (const p of [start, end]) {
    let nearest = -1, best = .05;
    parts.forEach((s, i) => {
      const d = distance(p, nearestOnSeg(p, s));
      if (d < best) {
        nearest = i;
        best = d;
      }
    });
    if (nearest < 0) return;
    const { a, b } = parts[nearest];
    if (distance(p, a) > .01 && distance(p, b) > .01) parts.splice(nearest, 1, { a, b: p }, { a: p, b });
  }
  const key = (p: Vec) => Math.round(p.x * 100) + ',' + Math.round(p.y * 100);
  const network = new Map<string, { to: string; segment: number; length: number }[]>();
  parts.forEach((s, i) => {
    for (const [a, b] of [[s.a, s.b], [s.b, s.a]]) {
      const k = key(a), edges = network.get(k) ?? [];
      edges.push({ to: key(b), segment: i, length: distance(a, b) });
      network.set(k, edges);
    }
  });
  const from = key(start), goal = key(end), pending = new Map([[from, 0]]), seen = new Set<string>();
  const previous = new Map<string, { from: string; segment: number }>();
  while (pending.size) {
    let nearest = '', best = Infinity;
    for (const [vertex, d] of pending) if (d < best) {
      nearest = vertex;
      best = d;
    }
    if (nearest === goal) break;
    pending.delete(nearest);
    seen.add(nearest);
    for (const edge of network.get(nearest) ?? []) {
      const d = best + edge.length;
      if (seen.has(edge.to) || d >= (pending.get(edge.to) ?? Infinity)) continue;
      pending.set(edge.to, d);
      previous.set(edge.to, { from: nearest, segment: edge.segment });
    }
  }
  if (!previous.has(goal)) return;
  const removed = new Set<number>();
  for (let v = goal; v !== from;) {
    if (v !== goal && (network.get(v)?.length ?? 0) > 2) return;
    const step = previous.get(v)!;
    removed.add(step.segment);
    v = step.from;
  }
  const result = parts.filter((_, i) => !removed.has(i));
  const dx = end.x - start.x, dy = end.y - start.y, mx = through.x - start.x, my = through.y - start.y;
  const det = 2 * (dx * my - dy * mx), length = distance(start, end);
  if (Math.abs(det) < 2 * length * tolerance) return [...result, { a: start, b: end }];
  const chord = length * length, mid = mx * mx + my * my;
  const cx = start.x + (chord * my - mid * dy) / det, cy = start.y + (dx * mid - mx * chord) / det;
  const radius = Math.hypot(start.x - cx, start.y - cy);
  const angle = (p: Vec) => Math.atan2(p.y - cy, p.x - cx), tau = 2 * Math.PI;
  const first = angle(start), positive = (v: number) => (v + tau) % tau;
  let sweep = positive(angle(end) - first);
  if (positive(angle(through) - first) > sweep) sweep -= tau;
  const stepAngle = 2 * Math.acos(Math.max(-1, 1 - Math.min(tolerance, radius) / radius));
  const count = Math.max(2, Math.min(200, Math.ceil(Math.abs(sweep) / stepAngle)));
  let last = start;
  for (let i = 1; i <= count; i++) {
    const t = first + sweep * i / count;
    const at = i === count ? end : { x: cx + radius * Math.cos(t), y: cy + radius * Math.sin(t) };
    if (at.x < 0 || at.y < 0 || at.x > bounds.width || at.y > bounds.height) return;
    result.push({ a: last, b: at });
    last = at;
  }
  return result;
}
