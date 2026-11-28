import type { Vec } from '../types';
import type { PixelImage } from './gridcut';

// A manufactured hull often continues as one circular arc behind consoles,
// glow and exterior debris. Fit only the portions supported by both the
// coarse outline and a sustained edge in the artwork. Corridors stay open.
export function fitHullArcs(points: Vec[], img: PixelImage, cell: number, rooms: Uint8Array): Vec[] {
  if (points.length < 24) return points;
  const { width: w, height: h, data } = img;
  const index = (x: number, y: number) => 4 * (Math.max(0, Math.min(h - 1, Math.round(y))) * w + Math.max(0, Math.min(w - 1, Math.round(x))));
  function edge(x: number, y: number, ux: number, uy: number) {
    const k = Math.max(1, cell * .075), a = index(x - ux * k, y - uy * k), b = index(x + ux * k, y + uy * k);
    return Math.min(100, (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2])) / 2);
  }
  interface Circle { x: number; y: number; r: number }
  const dirs = Array.from({ length: 96 }, (_, i) => ({ x: Math.cos(2 * Math.PI * i / 96), y: Math.sin(2 * Math.PI * i / 96) }));
  function support(c: Circle) {
    const bins = new Uint8Array(96);
    for (const p of points) {
      const dx = p.x - c.x, dy = p.y - c.y;
      if (Math.abs(Math.hypot(dx, dy) - c.r) < cell * .53)
        bins[(Math.round(Math.atan2(dy, dx) * 96 / (2 * Math.PI)) + 96) % 96] = 1;
    }
    let score = 0, count = 0, interior = 0;
    for (const u of dirs) {
      const x = Math.round(c.x + .75 * c.r * u.x), y = Math.round(c.y + .75 * c.r * u.y);
      if (x >= 0 && x < w && y >= 0 && y < h) interior += rooms[y * w + x];
    }
    if (interior < 83) return 0;
    for (let i = 0; i < 96; i++)if (bins[i]) {
      const u = dirs[i], x = c.x + c.r * u.x, y = c.y + c.r * u.y;
      score += Math.min(45, edge(x, y, u.x, u.y));
      count++;
    }
    return count >= 56 ? score / 96 : 0;
  }
  const seeds = new Map<string, Circle>(), step = Math.max(1, Math.floor(points.length / 170));
  for (let i = 0; i < points.length; i += step)for (const span of [4, 7, 10, 14, 19]) {
    const a = points[i], b = points[i + span * step], c = points[i + 2 * span * step];
    if (!c) continue;
    const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y, det = 2 * (bx * cy - by * cx);
    if (Math.abs(det) < cell * cell * .6) continue;
    const l = bx * bx + by * by, m = cx * cx + cy * cy;
    const u = (l * cy - m * by) / det, v = (bx * m - cx * l) / det, r = Math.hypot(u, v);
    if (r < cell * 2.4 || r > Math.min(w, h) * .48) continue;
    const x = a.x + u, y = a.y + v;
    if (x < 0 || x > w || y < 0 || y > h) continue;
    const round = (n: number) => Math.round(n / (cell * .20));
    seeds.set([round(x), round(y), round(r)].join(','), { x, y, r });
  }
  const ranked = [...seeds.values()].map(c => ({ c, s: support(c) })).filter(e => e.s > 9).sort((a, b) => b.s - a.s);
  const circles: Circle[] = [];
  for (const candidate of ranked) {
    if (circles.some(c => Math.hypot(c.x - candidate.c.x, c.y - candidate.c.y) < Math.min(c.r, candidate.c.r))) continue;
    let best = candidate;
    for (const delta of [cell * .15, cell * .07, cell * .03]) {
      const from = best.c;
      for (const dx of [-delta, 0, delta]) for (const dy of [-delta, 0, delta]) for (const dr of [-delta, 0, delta]) {
        const c = { x: from.x + dx, y: from.y + dy, r: from.r + dr }, s = support(c);
        if (s > best.s) best = { c, s };
      }
    }
    if (best.s > 15) circles.push(best.c);
    if (circles.length === 8) break;
  }
  return points.map(p => {
    for (const c of circles) {
      const dx = p.x - c.x, dy = p.y - c.y, len = Math.hypot(dx, dy), distance = Math.abs(len - c.r);
      if (distance >= cell * 1.15 || len < 1) continue;
      const ux = dx / len, uy = dy / len;
      // Blend the transition onto a connecting straight wall.
      const blend = Math.min(1, (cell * 1.15 - distance) / (cell * .42));
      return { x: p.x + ux * (c.r - len) * blend, y: p.y + uy * (c.r - len) * blend };
    }
    return p;
  });
}
