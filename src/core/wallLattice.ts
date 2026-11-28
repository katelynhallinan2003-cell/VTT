import type { PixelImage } from './gridcut';
import type { Piece } from './walltrace';

// A maze is a network of barriers with gaps and T-junctions. A contour
// around the maze floor would place two walls along each hedge.
function periodicLines(v: Float64Array) {
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  let strength = 0, pitch = 0, offset = 0;
  function measure(period: number) {
    let x = 0, y = 0;
    const angle = 2 * Math.PI / period;
    for (let i = 0; i < v.length; i++) {
      x += (v[i] - avg) * Math.cos(i * angle);
      y += (v[i] - avg) * Math.sin(i * angle);
    }
    const s = Math.hypot(x, y) / v.length;
    if (s > strength) {
      strength = s;
      pitch = period;
      offset = (Math.atan2(y, x) / angle + period) % period;
    }
  }
  for (let p = 7; p <= v.length / 5; p++) measure(p);
  const best = pitch;
  for (let p = Math.max(6, best - .9); p < best + 1; p += .1) measure(p);
  return { strength, pitch, offset };
}

export function latticeWalls(img: PixelImage, material: Uint8Array, evidenceRequired = 1): Piece[] | undefined {
  const { width: w, height: h, data } = img, cols = new Float64Array(w), rows = new Float64Array(h);
  for (let i = 0; i < material.length; i++) if (material[i]) {
    cols[i % w] += 1 / h;
    rows[Math.floor(i / w)] += 1 / w;
  }
  const x = periodicLines(cols), y = periodicLines(rows);
  if (Math.min(x.strength, y.strength) < .055 || Math.abs(x.pitch / y.pitch - 1) > .12) return;
  const centers = (n: number, p: number, o: number) => {
    const list: number[] = [];
    for (let i = o - p; i < n + p; i += p)list.push(i);
    return list;
  };
  const xs = centers(w, x.pitch, x.offset), ys = centers(h, y.pitch, y.offset);
  let middle = 0, total = 0;
  for (let j = 1; j < ys.length; j++)for (let i = 1; i < xs.length; i++) {
    const px = Math.round((xs[i - 1] + xs[i]) / 2), py = Math.round((ys[j - 1] + ys[j]) / 2);
    if (px >= 0 && py >= 0 && px < w && py < h) {
      middle += material[py * w + px];
      total++;
    }
  }
  if (middle > total * .17) return;
  function evidence(px: number, py: number) {
    const i = Math.round(py) * w + Math.round(px);
    const right = Math.round(px) + 1 < w ? i + 1 : i - 1, down = Math.round(py) + 1 < h ? i + w : i - w;
    let texture = 0;
    for (let c = 0; c < 3; c++) texture += Math.abs(data[4 * i + c] - data[4 * right + c]) + Math.abs(data[4 * i + c] - data[4 * down + c]);
    return { colour: material[i], texture: texture / 6 };
  }
  const out: Piece[] = [], textureOnly = new Set<Piece>();
  // Compare each possible hedge with the paths immediately on either side.
  // Texture supplies the missing evidence under coloured torchlight.
  function occupied(horizontal: boolean, along: number, across: number, length: number, step: number) {
    function sample(shift: number) {
      let n = 0, colour = 0;
      const slices: number[] = [];
      for (let t = .22; t < .8; t += .035) {
        let energy = 0, count = 0;
        for (let f = -.10; f <= .10; f += .045) {
          const u = along + t * length, v = across + (shift + f) * step;
          const px = horizontal ? u : v, py = horizontal ? v : u;
          if (px < 0 || py < 0 || px > w - 1 || py > h - 1) continue;
          const s = evidence(px, py);
          colour += s.colour;
          energy += s.texture;
          n++;
          count++;
        }
        if (count) slices.push(energy / count);
      }
      return n ? { colour: colour / n, texture: slices.sort((a, b) => a - b)[Math.floor(slices.length * .35)] } : undefined;
    }
    const mid = sample(0);
    if (!mid) return false;
    const sides = [sample(-.46), sample(.46)].filter(s => s !== undefined);
    if (!sides.length) return false;
    const side = sides.reduce((a, b) => a.texture < b.texture ? a : b);
    if (mid.colour > .5 * evidenceRequired && mid.colour - side.colour > .18 * evidenceRequired) return 2;
    return mid.texture > Math.max(13, side.texture * 1.7 + 3) * evidenceRequired ? 1 : 0;
  }
  for (const horizontal of [true, false]) {
    const cross = horizontal ? ys : xs, along = horizontal ? xs : ys;
    const max = horizontal ? w : h, other = horizontal ? h : w;
    for (const v of cross) {
      if (v < 0 || v > other) continue;
      let start: number | undefined, hasMaterial = false;
      for (let j = 0; j < along.length; j++) {
        const u = along[j], next = along[j + 1];
        const keep = next !== undefined && occupied(horizontal, u, v, next - u, horizontal ? y.pitch : x.pitch);
        if (keep === 2) hasMaterial = true;
        if (keep && start === undefined) start = Math.max(0, u);
        if (!keep && start !== undefined) {
          const end = Math.min(max, u);
          const piece = horizontal ? { a: { x: start, y: v }, b: { x: end, y: v } } : { a: { x: v, y: start }, b: { x: v, y: end } };
          out.push(piece);
          if (!hasMaterial && end - start < 1.1 * x.pitch) textureOnly.add(piece);
          hasMaterial = false;
          start = undefined;
        }
      }
    }
  }
  // A prop centred in a passage can be as textured as foliage. Only infer a
  // single uncoloured link when it actually continues the hedge network.
  return out.filter(s => !textureOnly.has(s) || out.some(other => other !== s && [s.a, s.b].some(p =>
    p.x >= Math.min(other.a.x, other.b.x) - .1 && p.x <= Math.max(other.a.x, other.b.x) + .1 &&
    p.y >= Math.min(other.a.y, other.b.y) - .1 && p.y <= Math.max(other.a.y, other.b.y) + .1)));
}
