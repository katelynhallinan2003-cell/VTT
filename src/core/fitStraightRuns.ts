import type { PixelImage } from './gridcut';
import type { Vec } from '../types';

// Look along an entire run for a straight manufactured edge. A row of
// crystals can be bright pixel-by-pixel but rarely supports the same edge for
// several squares. Compute a prefix sum so testing a longer span costs no more.
export function fitStraightRuns(points: Vec[], img: PixelImage, cell: number): Vec[] {
  if (points.length < 12) return points;
  const out = points.map(p => ({ ...p })), { width: w, height: h, data } = img;
  const closed = points[0].x === points.at(-1)!.x && points[0].y === points.at(-1)!.y;
  const n = points.length - (closed ? 1 : 0);
  for (const vertical of [false, true]) {
    const along = vertical ? h : w, across = vertical ? w : h, stride = along + 1;
    const support = new Uint32Array(stride * across), energy = new Uint32Array(stride * across);
    const delta = Math.max(1, Math.round(cell * .065));
    for (let v = delta; v < across - delta; v++) {
      const base = stride * v;
      for (let u = 0; u < along; u++) {
        const a = 4 * (vertical ? u * w + v - delta : (v - delta) * w + u);
        const b = a + 8 * delta * (vertical ? 1 : w);
        const diff = (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2])) / 3;
        support[base + u + 1] = support[base + u] + Number(diff >= 10);
        energy[base + u + 1] = energy[base + u] + Math.min(50, Math.round(diff));
      }
    }
    const runs: { i: number; j: number; line: number; score: number }[] = [];
    const U = (p: Vec) => vertical ? p.y : p.x, V = (p: Vec) => vertical ? p.x : p.y;
    for (let i = 0; i < n; i += 2) {
      const p = points[i], start = U(p);
      let low = V(p), high = low, sum = low;
      for (let j = i + 1; j < Math.min(i + 135, closed ? i + n : n); j++) {
        const q = points[j % n], v = V(q), end = U(q), span = Math.abs(end - start);
        low = Math.min(low, v);
        high = Math.max(high, v);
        sum += v;
        if (high - low > cell * .84) break;
        if ((j - i) % 3 || span < cell * 1.75 || Math.abs(v - V(p)) > cell * .45) continue;
        const mean = sum / (j - i + 1);
        const left = Math.max(0, Math.ceil(Math.min(start, end))), right = Math.min(along, Math.floor(Math.max(start, end)));
        if (right <= left) continue;
        let best = 0, line = 0;
        for (let k = Math.max(delta, Math.ceil(mean - cell * .36)); k <= Math.min(across - 1 - delta, mean + cell * .36); k++) {
          const offset = k * stride, length = right - left;
          const fraction = (support[offset + right] - support[offset + left]) / length;
          if (fraction < .80) continue;
          const strength = (energy[offset + right] - energy[offset + left]) / length;
          const score = strength * fraction - 11 * Math.abs(k - mean) / cell;
          if (score > best) {
            best = score;
            line = k;
          }
        }
        if (best > 13) runs.push({ i, j, line, score: best * Math.sqrt(span / cell) });
      }
    }
    const used = new Uint8Array(n);
    for (const run of runs.sort((a, b) => b.score - a.score)) {
      let overlap = false;
      for (let i = run.i; i <= run.j; i++)if (used[i % n]) {
        overlap = true;
        break;
      }
      if (overlap) continue;
      for (let i = run.i; i <= run.j; i++) {
        used[i % n] = 1;
        if (vertical) out[i % n].x = run.line; else out[i % n].y = run.line;
      }
    }
  }
  if (closed) out[out.length - 1] = out[0];
  return out;
}
