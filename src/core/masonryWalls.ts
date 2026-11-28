import type { Vec } from '../types';
import { findGrid, luma, type PixelImage } from './gridcut';
import { tidy, type Piece } from './walltrace';

interface Link { to: number; reverse: number; capacity: number }

// A cut labels each triangle floor or rock. Its cost combines the material
// votes inside the triangle with the evidence for masonry between neighbours.
function cut(graph: Link[][], source: number, sink: number) {
  const level = new Int32Array(graph.length), next = new Uint32Array(graph.length), queue = new Uint32Array(graph.length);
  function send(v: number, available: number): number {
    if (v === sink) return available;
    for (; next[v] < graph[v].length; next[v]++) {
      const edge = graph[v][next[v]];
      if (edge.capacity <= 0 || level[edge.to] !== level[v] + 1) continue;
      const flow = send(edge.to, Math.min(available, edge.capacity));
      if (flow) {
        edge.capacity -= flow;
        graph[edge.to][edge.reverse].capacity += flow;
        return flow;
      }
    }
    return 0;
  }
  for (; ;) {
    level.fill(-1);
    level[source] = 0;
    queue[0] = source;
    let count = 1;
    for (let i = 0; i < count; i++) {
      const v = queue[i];
      for (const edge of graph[v]) if (edge.capacity > 0 && level[edge.to] < 0) {
        level[edge.to] = level[v] + 1;
        queue[count++] = edge.to;
      }
    }
    if (level[sink] < 0) return level;
    next.fill(0);
    while (send(source, 0x7fffffff) > 0) { /* exhaust this level graph */ }
  }
}

export function masonryWalls(img: PixelImage, rooms: Uint8Array, boundaryCost = 1): Piece[] | undefined {
  const grid = findGrid(img);
  if (!grid || grid.cut.hex || grid.strength < 5) return;
  const { p, x, y } = grid.cut, { width: w, height: h } = img;
  if (p < 12 || w * h / (p * p) > 2500) return;
  const light = luma(img);
  // A painted rock backdrop often reuses an exact palette. This independent
  // vote still recognises unlit rooms whose average colour matches the rock.
  const palette = new Map<number, number>();
  const rgb = (i: number) => (img.data[4 * i] << 16) | (img.data[4 * i + 1] << 8) | img.data[4 * i + 2];
  let rimCount = 0;
  for (let yy = 0; yy < h; yy += 2)for (let xx = 0; xx < w; xx += 2) {
    if (Math.min(xx, yy, w - 1 - xx, h - 1 - yy) > Math.min(w, h) * .02) continue;
    const key = rgb(yy * w + xx);
    palette.set(key, (palette.get(key) ?? 0) + 1);
    rimCount++;
  }
  const common = [...palette].sort((a, b) => b[1] - a[1]).slice(0, 20);
  const weight = common.reduce((total, entry) => total + entry[1], 0) > rimCount * .4 ? .45 : 0;
  const exterior = new Set<number>();
  for (const [key] of common) {
    for (let r = -1; r <= 1; r++)for (let g = -1; g <= 1; g++)for (let b = -1; b <= 1; b++)
      exterior.add(key + r * 65536 + g * 256 + b);
  }
  const pixel = (x: number, y: number) => Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)));
  function axis(end: number, offset: number) {
    const ticks = [0];
    for (let t = offset % p; t < end - p * .15; t += p)if (t > p * .15) ticks.push(t);
    return [...ticks, end];
  }
  const xs = axis(w, x), ys = axis(h, y), nx = xs.length - 1, ny = ys.length - 1;
  const source = nx * ny * 4, sink = source + 1;
  const graph: Link[][] = Array.from({ length: sink + 1 }, () => []);
  function connect(i: number, j: number, c: number, reverse = 0) {
    const a = graph[i], b = graph[j];
    a.push({ to: j, reverse: b.length, capacity: Math.round(c * 100) });
    b.push({ to: i, reverse: a.length - 1, capacity: Math.round(reverse * 100) });
  }
  // Two sustained dark strokes on opposite sides of a band distinguish
  // masonry from a single floor seam. Search over plausible wall thicknesses.
  function strength(a: Vec, b: Vec) {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy), ux = -dy / len, uy = dx / len;
    const sides: number[] = [];
    for (const sign of [-1, 1]) {
      let peak = 0;
      for (let off = .085 * p; off < .19 * p + .3; off += .55) {
        let sum = 0;
        const spread = Math.max(1, p * .055);
        for (let i = 0; i < 21; i++) {
          const t = .12 + i * .038, xx = a.x + dx * t + ux * sign * off, yy = a.y + dy * t + uy * sign * off;
          sum += Math.min(light[pixel(xx - ux * spread, yy - uy * spread)], light[pixel(xx + ux * spread, yy + uy * spread)]) - light[pixel(xx, yy)];
        }
        peak = Math.max(peak, sum / 21);
      }
      sides.push(peak);
    }
    const seams: number[] = [];
    for (let i = 0; i < 21; i++) {
      const t = .12 + i * .038, xx = a.x + dx * t, yy = a.y + dy * t;
      const at = (d: number) => light[pixel(xx + ux * d, yy + uy * d)];
      const center = Math.min(at(-p * .027), at(0), at(p * .027));
      seams.push(Math.min(at(-p * .075), at(p * .075)) - center);
    }
    seams.sort((a, b) => a - b);
    return { band: Math.min(...sides) * .55 + Math.max(...sides) * .45, seam: seams[7] };
  }
  const edges: { i: number; j: number; wall: Piece; strength: number }[] = [];
  function edge(i: number, j: number, a: Vec, b: Vec) {
    const { band: evidence, seam } = strength(a, b);
    const cost = .06 + 1.95 * Math.exp(-.62 * Math.max(evidence - .8, 0)) + Math.min(9, Math.max(0, seam - 4) * .65);
    connect(i, j, cost * boundaryCost, cost * boundaryCost);
    edges.push({ i, j, wall: { a, b }, strength: evidence });
  }
  for (let row = 0; row < ny; row++)for (let col = 0; col < nx; col++) {
    const start = 4 * (row * nx + col), x0 = xs[col], x1 = xs[col + 1], y0 = ys[row], y1 = ys[row + 1];
    const center = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    for (let k = 0; k < 4; k++) {
      const a = corners[k], b = corners[(k + 1) % 4];
      let votes = 0, background = 0, count = 0;
      for (let u = 1; u < 9; u++)for (let v = 1; v < 10 - u; v++) {
        const q = 10 - u - v;
        const i = pixel((a.x * u + b.x * v + center.x * q) / 10, (a.y * u + b.y * v + center.y * q) / 10);
        votes += rooms[i];
        background += Number(exterior.has(rgb(i)));
        count++;
      }
      const ratio = (1 - weight) * votes / count + weight * Math.max(0, Math.min(1, 1.5 - 4 * background / count));
      connect(source, start + k, ratio);
      connect(start + k, sink, 1 - ratio);
      edge(start + k, start + (k + 1) % 4, b, center);
    }
    if (col) edge(start + 3, start - 3, corners[0], corners[3]);
    if (row) edge(start, start - 4 * nx + 2, corners[0], corners[1]);
  }
  const labels = cut(graph, source, sink);
  const boundary = edges.filter(e => (labels[e.i] >= 0) !== (labels[e.j] >= 0));
  const supported = boundary.filter(e => e.strength > 3.5);
  if (supported.length < 12 || supported.length < boundary.length * .52) return;
  return tidy(boundary.map(e => e.wall), { join: .05, snapTol: 0, straightDeg: 1, minLen: .1 });
}
