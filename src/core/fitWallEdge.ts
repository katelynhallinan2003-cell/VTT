import type { PixelImage } from './gridcut';
import type { Vec } from '../types';
import { smoothPath } from './walltrace';

// Follow a continuous architectural edge near the segmented boundary. A
// single high-contrast chair, plant or grid crossing gets little support
// along the tangent, and jumping out to it costs continuity with both ends.
export function fitWallEdge(path: Vec[], img: PixelImage, scale: number, textured: boolean): Vec[] {
  if (path.length < 8) return path;
  const closed = path[0].x === path.at(-1)!.x && path[0].y === path.at(-1)!.y;
  const smooth = smoothPath(path, Math.max(2, Math.round(scale * (textured ? .9 : .13))));
  const hop = Math.max(2, Math.round(scale * .17)), anchors = smooth.filter((_, i) => i % hop === 0 && i < smooth.length - 1);
  if (!closed) anchors.push(smooth[smooth.length - 1]);
  if (anchors.length < 4) return smooth;
  const reach = Math.max(2, Math.round(scale * (textured ? .78 : .27)));
  const { width: w, height: h, data } = img, k = 2 * reach + 1, n = anchors.length;
  const pixel = (x: number, y: number) => 4 * (Math.max(0, Math.min(h - 1, Math.round(y))) * w + Math.max(0, Math.min(w - 1, Math.round(x))));
  const choices: Vec[][] = [], scores: number[][] = [];
  for (let i = 0; i < n; i++) {
    const p = anchors[i], prev = anchors[i ? i - 1 : closed ? n - 1 : 0], next = anchors[i + 1 < n ? i + 1 : closed ? 0 : n - 1];
    const len = Math.hypot(next.x - prev.x, next.y - prev.y) || 1, tx = (next.x - prev.x) / len, ty = (next.y - prev.y) / len;
    const pts: Vec[] = [], row: number[] = [];
    for (let d = -reach; d <= reach; d++) {
      const x = p.x - ty * d, y = p.y + tx * d;
      let energy = 0;
      for (let t = -2; t <= 2; t++) {
        const xx = x + tx * t * hop * .9, yy = y + ty * t * hop * .9, r = Math.max(1, scale * .045);
        const l = pixel(xx + ty * r, yy - tx * r), h = pixel(xx - ty * r, yy + tx * r);
        energy += Math.min(100, Math.abs(data[l] - data[h]) + Math.abs(data[l + 1] - data[h + 1]) + Math.abs(data[l + 2] - data[h + 2]));
      }
      pts.push({ x: Math.max(0, Math.min(w, x)), y: Math.max(0, Math.min(h, y)) });
      row.push(energy / 5 - 18 * Math.abs(d) / reach);
    }
    choices.push(pts);
    scores.push(row);
  }
  let prev = new Float64Array(scores[0]);
  const back = new Int16Array(n * k);
  // Keep map-edge openings pinned and close loops at the same point.
  const first = closed ? scores[0].indexOf(Math.max(...scores[0])) : reach;
  for (let j = 0; j < k; j++)if (j !== first) prev[j] = -Infinity;
  for (let i = 1; i < n; i++) {
    const row = new Float64Array(k);
    for (let j = 0; j < k; j++) {
      let best = -Infinity, from = 0;
      const limit = Math.max(2, hop);
      for (let z = Math.max(0, j - limit); z <= Math.min(k - 1, j + limit); z++) {
        const score = prev[z] - Math.abs(z - j) * 6;
        if (score > best) {
          best = score;
          from = z;
        }
      }
      row[j] = best + scores[i][j];
      back[i * k + j] = from;
    }
    prev = row;
  }
  let end = reach;
  if (closed) {
    let best = -Infinity;
    for (let j = 0; j < k; j++) {
      const score = prev[j] - 6 * Math.abs(j - first);
      if (score > best) {
        best = score;
        end = j;
      }
    }
  }
  const out = new Array<Vec>(n);
  for (let i = n - 1; i >= 0; i--) {
    out[i] = choices[i][end];
    end = back[i * k + end];
  }
  if (closed) out.push(out[0]);
  return out;
}
