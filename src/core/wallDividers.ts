import type { PixelImage } from './gridcut';
import type { Piece } from './walltrace';

// Measure the colour bands across an example wall at several places along it.
// A candidate must repeat that profile for a sustained distance. Checking both
// directions also finds mirrored rooms and walls turned through a right angle.
export function matchWallDividers(img: PixelImage, example: Piece, cell: number): Piece[] {
  const { width, height, data } = img;
  const { a, b } = example;
  const vertical = Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 5) return [example];
  const spacing = Math.max(1, Math.min(4, Math.round(cell * .055)));
  const taps = 7, profile = new Float32Array(taps * 3);
  const pixel = (x: number, y: number) => 4 * (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x))));
  for (let j = 0; j < taps; j++) {
    const offset = (j - 3) * spacing;
    const colours: number[][] = [[], [], []];
    for (let k = 1; k < 20; k++) {
      const t = k / 20;
      const p = pixel(a.x + t * (b.x - a.x) + (vertical ? offset : 0), a.y + t * (b.y - a.y) + (vertical ? 0 : offset));
      for (let c = 0; c < 3; c++) colours[c].push(data[p + c]);
    }
    for (let c = 0; c < 3; c++) profile[j * 3 + c] = colours[c].sort((x, y) => x - y)[9];
  }
  // A featureless floor sample cannot identify a partition.
  let contrast = 0;
  for (let j = 0; j < taps; j++) for (let c = 0; c < 3; c++)
    contrast = Math.max(contrast, Math.abs(profile[9 + c] - profile[j * 3 + c]));
  if (contrast < 12) return [example];
  const out = [example];
  for (const upright of [true, false]) {
    const runs: { v: number; start: number; end: number; error: number }[] = [];
    const across = upright ? width : height, along = upright ? height : width;
    const stride = upright ? 1 : width;
    for (let v = 3 * spacing; v < across - 3 * spacing; v++) {
      let start = 0, end = -1, total = 0, hits = 0;
      for (let u = 0; u <= along; u++) {
        let error = Infinity;
        if (u < along) {
          const center = 4 * (upright ? u * width + v : v * width + u);
          let forward = 0, reverse = 0;
          for (let j = 0; j < taps; j++) {
            const p = center + 4 * (j - 3) * spacing * stride;
            for (let c = 0; c < 3; c++) {
              forward += Math.abs(profile[j * 3 + c] - data[p + c]);
              reverse += Math.abs(profile[(6 - j) * 3 + c] - data[p + c]);
            }
          }
          error = Math.min(forward, reverse) / (taps * 3);
        }
        if (error < Math.max(8, Math.min(17, contrast * .25))) {
          if (!hits) start = u;
          end = u;
          hits++;
          total += error;
        } else if (hits && (u === along || u - end > Math.max(2, cell * .10))) {
          if (end - start >= Math.max(8, cell * .85, length * .72) && hits >= .7 * (end - start))
            runs.push({ v, start, end, error: total / hits });
          hits = 0;
          total = 0;
        }
      }
    }
    runs.sort((a, b) => (b.end - b.start) / (8 + b.error) - (a.end - a.start) / (8 + a.error));
    const accepted: typeof runs = [];
    for (const run of runs) {
      if (accepted.some(r => Math.abs(r.v - run.v) < spacing * 4 && r.end >= run.start && run.end >= r.start)) continue;
      accepted.push(run);
      const point = (u: number) => upright ? { x: run.v, y: u } : { x: u, y: run.v };
      if (upright === vertical) {
        const mid = upright ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
        const u1 = upright ? a.y : a.x, u2 = upright ? b.y : b.x;
        if (Math.abs(mid - run.v) < spacing * 3 && run.start <= Math.max(u1, u2) && run.end >= Math.min(u1, u2)) {
          out[0] = { a: point(Math.min(u1, u2, run.start)), b: point(Math.max(u1, u2, run.end)) };
          continue;
        }
      }
      out.push({ a: point(run.start), b: point(run.end) });
    }
  }
  return out;
}
