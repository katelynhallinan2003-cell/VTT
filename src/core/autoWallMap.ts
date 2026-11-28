import type { PixelImage } from './gridcut';
import { fitStraightRuns } from './fitStraightRuns';
import { fitHullArcs } from './hullArcs';
import { fitWallEdge } from './fitWallEdge';
import { masonryWalls } from './masonryWalls';
import { latticeWalls } from './wallLattice';
import type { Vec } from '../types';
import { closeMask, openMask, simplify, thin, traceContours, tracePaths, type Piece } from './walltrace';

export type WallMapStyle = 'auto' | 'outline' | 'lines';
export const DEFAULT_WALL_DETAIL = 50;
export interface WallMapOptions { style: WallMapStyle; sample?: Vec; detail?: number }
type RGB = [number, number, number];

// A small averaged patch represents the material better than a single brick,
// leaf or grid pixel. Replicate the border instead of adding a dark frame.
function patchColors(img: PixelImage, radius: number) {
  const { width: w, height: h, data } = img, rgb = new Uint8Array(w * h * 3);
  const stride = w + 1, integral = new Float64Array((w + 1) * (h + 1));
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += data[(y * w + x) * 4 + c];
        integral[(y + 1) * stride + x + 1] = row + integral[y * stride + x + 1];
      }
    }
    for (let y = 0; y < h; y++) {
      const top = Math.max(0, y - radius), bottom = Math.min(h, y + radius + 1);
      for (let x = 0; x < w; x++) {
        const l = Math.max(0, x - radius), r = Math.min(w, x + radius + 1);
        rgb[3 * (y * w + x) + c] = Math.round((integral[bottom * stride + r] - integral[top * stride + r] - integral[bottom * stride + l] + integral[top * stride + l]) / ((r - l) * (bottom - top)));
      }
    }
  }
  return rgb;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));
const quantile = (a: number[], p: number) => a.slice().sort((x, y) => x - y)[Math.floor((a.length - 1) * p)];
const invert = (a: Uint8Array) => a.map(v => 1 - v);

// Keep connected regions by area. A long thin grid line or the letters in
// a credit should not qualify as a room just because they span many pixels.
function removeIslands(mask: Uint8Array, w: number, h: number, minArea: number, filterCredits = false, keepBorder = false) {
  const seen = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let n = 1, touchesBorder = false;
    seen[i] = 1;
    queue[0] = i;
    for (let k = 0; k < n; k++) {
      const p = queue[k], x = p % w;
      if (x === 0 || x === w - 1 || p < w || p >= w * (h - 1)) touchesBorder = true;
      for (const q of [x ? p - 1 : -1, x + 1 < w ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && mask[q] && !seen[q]) {
          seen[q] = 1;
          queue[n++] = q;
        }
      }
    }
    // A detached room can be small. A separate, wide strip in the bottom
    // margin is more likely the artist's credit.
    let discard = n < minArea && !(keepBorder && touchesBorder);
    if (filterCredits && !discard && n < w * h * .025 && Math.floor(i / w) > h * .84) {
      let left = w, right = 0, bottom = 0;
      for (let k = 0; k < n; k++) {
        left = Math.min(left, queue[k] % w);
        right = Math.max(right, queue[k] % w);
        bottom = Math.max(bottom, Math.floor(queue[k] / w));
      }
      discard = right - left > 2 * (bottom - Math.floor(i / w) + 1);
    }
    if (discard) for (let k = 0; k < n; k++)mask[queue[k]] = 0;
  }
  return mask;
}

function erode(mask: Uint8Array, w: number, h: number, r: number) {
  let src = mask;
  let dst: Uint8Array = new Uint8Array(mask.length);
  const spare = new Uint8Array(mask.length);
  for (let k = 0; k < r; k++) {
    for (let i = 0; i < src.length; i++) {
      const x = i % w;
      dst[i] = src[i] && (!x || src[i - 1]) && (x + 1 === w || src[i + 1]) &&
        (i < w || src[i - w]) && (i + w >= src.length || src[i + w]) ? 1 : 0;
    }
    const previous = src;
    src = dst;
    dst = previous === mask ? spare : previous;
  }
  return src;
}

export function autoWallMap(img: PixelImage, cellPx: number, options: WallMapOptions = { style: 'auto' }) {
  const { width: w, height: h } = img, n = w * h;
  // At the midpoint each tracer uses its calibrated thresholds. Less detail
  // requires larger features and stronger evidence for a barrier.
  const detail = clamp(options.detail ?? DEFAULT_WALL_DETAIL, 0, 100);
  const featureSize = 2 ** ((DEFAULT_WALL_DETAIL - detail) / 50);
  let scale = clamp(cellPx, Math.max(5, Math.min(w, h) / 90), Math.max(8, Math.min(w, h) / 12));
  const radius = Math.max(1, Math.round(scale * .09));
  const rgb = patchColors(img, radius);
  const rim: number[] = [], field: number[] = [];
  const step = Math.max(1, Math.round(Math.sqrt(n / 20000)));
  for (let y = 0; y < h; y += step)for (let x = 0; x < w; x += step) {
    const i = 3 * (y * w + x);
    field.push(i);
    if (Math.min(x, y, w - 1 - x, h - 1 - y) < Math.max(step, Math.min(w, h) * .018)) rim.push(i);
  }
  const training = options.sample ? [] : rim;
  if (options.sample) {
    const x = Math.round(clamp(options.sample.x, 0, w - 1)), y = Math.round(clamp(options.sample.y, 0, h - 1));
    for (let dy = -radius; dy <= radius; dy++)for (let dx = -radius; dx <= radius; dx++)
      training.push(3 * (clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)));
  }
  // Compete a tight background colour with illumination-independent colour
  // contrasts. Choose the feature that best separates the rim from the field.
  const median = [0, 1, 2].map(c => quantile(training.map(i => rgb[i + c]), .5)) as RGB;
  const features = [
    (r: number, g: number, b: number) => -Math.hypot(r - median[0], g - median[1], b - median[2]),
    (r: number, g: number, b: number) => -Math.hypot((r - g) - (median[0] - median[1]), (g - b) - (median[1] - median[2]), .18 * (g - median[1])),
    (r: number, g: number, b: number) => 255 * (g - r) / (g + r + 16),
    (r: number, g: number, b: number) => 255 * (b - r) / (b + r + 16),
    (r: number, g: number, b: number) => 255 * (b - g) / (b + g + 16),
    (r: number, g: number, b: number) => -(r + 2 * g + b) / 4,
  ];
  let best = -Infinity, chosen = features[0], threshold = 0;
  for (const feature of features) {
    const hist = (points: number[]) => {
      const bins = new Uint32Array(1024);
      for (const i of points) bins[clamp(Math.round(feature(rgb[i], rgb[i + 1], rgb[i + 2])) + 512, 0, 1023)]++;
      return bins;
    };
    const pos = hist(training), all = hist(field);
    let a = 0, b = 0;
    for (let k = 1023; k >= 0; k--) {
      a += pos[k] / training.length;
      b += all[k] / field.length;
      const score = a - b - .65 * (1 - a);
      if (score > best) {
        best = score;
        chosen = feature;
        threshold = k - 512 - .5;
      }
    }
  }
  // A picked wall can vary in colour along its length. At finer settings
  // accept weaker matches to that wall, or weaker floor contrast when the
  // picked sample is exterior. Scale the adjustment to this picture.
  if (options.sample && detail !== DEFAULT_WALL_DETAIL) {
    const scores = field.map(i => chosen(rgb[i], rgb[i + 1], rgb[i + 2]));
    const spread = clamp(quantile(scores, .9) - quantile(scores, .1), 12, 100);
    const shift = (detail - DEFAULT_WALL_DETAIL) / 50 * spread * .22;
    threshold += options.style === 'lines' ? -shift : shift;
    threshold = Math.min(threshold, quantile(training.map(i => chosen(rgb[i], rgb[i + 1], rgb[i + 2])), .5));
  }
  let material: Uint8Array = new Uint8Array(n), count = 0;
  for (let i = 0; i < n; i++) {
    material[i] = img.data[4 * i + 3] < 64 || chosen(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) >= threshold ? 1 : 0;
    count += material[i];
  }
  // Contrasts learned from a nearly uniform rim need enough latitude for JPEG
  // noise and shading. On saturated backdrops, dark neutral floor tiles can
  // have the same channel ratio but carry very little actual colour.
  const blue = !options.sample && (chosen === features[3] || chosen === features[4]);
  let broadRooms: Uint8Array | undefined;
  if (blue) {
    scale = Math.max(scale, Math.min(w, h) * .04);
    const channel = chosen === features[4] ? 1 : 0;
    const signature = (i: number) => 255 * (img.data[i + 2] - img.data[i + channel]) / (img.data[i + 2] + img.data[i + channel] + 16);
    const strong = clamp(quantile(training.map(i => signature(i / 3 * 4)), .55), 32, 57);
    const stride = w + 1, sum = new Uint32Array(stride * (h + 1)), base = new Uint32Array(sum.length);
    for (let y = 0; y < h; y++) {
      let row = 0, common = 0;
      for (let x = 0; x < w; x++) {
        const p = 4 * (y * w + x);
        const red = img.data[p], green = img.data[p + 1], blueChannel = img.data[p + 2];
        const violet = blueChannel - green > 8 + .14 * green && blueChannel - red > 5;
        const cyan = blueChannel - red > 20 + .43 * red && blueChannel - green > 4;
        const familiar = signature(p) > strong && blueChannel - red > 16;
        if (familiar) common++;
        if (familiar || violet || cyan) row++;
        base[(y + 1) * stride + x + 1] = common + base[y * stride + x + 1];
        sum[(y + 1) * stride + x + 1] = row + sum[y * stride + x + 1];
      }
    }
    const r = Math.max(2, Math.round(scale * .33));
    const broad = new Uint8Array(n);
    count = 0;
    for (let y = 0; y < h; y++)for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - r), t = Math.max(0, y - r), rr = Math.min(w, x + r + 1), bb = Math.min(h, y + r + 1);
      const hits = sum[bb * stride + rr] - sum[t * stride + rr] - sum[bb * stride + l] + sum[t * stride + l];
      const familiar = base[bb * stride + rr] - base[t * stride + rr] - base[bb * stride + l] + base[t * stride + l];
      broad[y * w + x] = familiar <= (rr - l) * (bb - t) * .095 && img.data[4 * (y * w + x) + 3] >= 64 ? 1 : 0;
      material[y * w + x] = hits > (rr - l) * (bb - t) * .22 || img.data[4 * (y * w + x) + 3] < 64 ? 1 : 0;
      count += material[y * w + x];
    }
    // Enclosed holograms and blue floor tiles share the backdrop hue. Keep
    // broad indoor regions that also pass the stricter backdrop signature.
    const outside = invert(broad);
    removeIslands(outside, w, h, scale * scale * 4, false, true);
    broadRooms = erode(openMask(invert(outside), w, h, Math.round(scale * 1.8)), w, h, Math.round(scale * .22));
  }
  const exactRim = training.filter(i => Math.max(...median.map((v, k) => Math.abs(v - rgb[i + k]))) < 2).length / training.length;

  const transparent = !options.sample && rim.filter(i => img.data[i / 3 * 4 + 3] < 64).length > rim.length * .6;
  if ((exactRim > .6 || transparent) && !options.sample) {
    count = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 4, d = img.data;
      const r = d[p] - median[0], g = d[p + 1] - median[1], b = d[p + 2] - median[2];
      const exact = Math.max(Math.abs(r), Math.abs(g), Math.abs(b)) <= 1.5;
      // A neutral glow on an otherwise flat dark backdrop (often under a map
      // credit) is still outside. Require a smooth patch of the original hue.
      const glow = median[0] < 70 && r >= 0 && r < 42 && Math.max(r, g, b) - Math.min(r, g, b) <= 1
        && Math.abs(rgb[3 * i] - d[p]) < 2 && Math.abs(rgb[3 * i + 1] - d[p + 1]) < 2 && Math.abs(rgb[3 * i + 2] - d[p + 2]) < 2;
      material[i] = d[p + 3] < 64 || !transparent && (exact || glow) ? 1 : 0;
      count += material[i];
    }
  }
  let lines = options.style === 'lines';
  if (!options.sample && count / n > .78 && Math.min(...median) > 100) {
    // On light paper with dark ink the border and the room floor match.
    material = invert(material);
    lines = options.style !== 'outline';
  }
  if (!options.sample && !lines && !transparent && exactRim < .6 && best < .075 * Math.sqrt(featureSize)) {
    return { pieces: [] as Piece[], style: 'outline' as const };
  }
  const clean = lines ? 1 : Math.max(1, Math.round(scale * (blue ? .10 : .08)));
  material = openMask(closeMask(material, w, h, clean), w, h, clean);
  if (options.style !== 'outline') {
    const core = erode(material, w, h, Math.max(3, Math.round(scale * .33)));
    const fraction = core.reduce((x, v) => x + v, 0) / Math.max(1, material.reduce((x, v) => x + v, 0));
    if (!lines && fraction < .55 && best > .15) {
      const lattice = latticeWalls(img, material, Math.sqrt(featureSize));
      if (lattice?.length) return { pieces: lattice, style: 'lines' as const };
    }
    if (options.style === 'auto') lines = lines || fraction < .22;
  }
  let paths: Vec[][];
  let hullMask: Uint8Array | undefined;
  if (lines) {
    removeIslands(material, w, h, Math.max(15, scale * .45 * scale) * featureSize ** 2);
    paths = tracePaths(thin(material, w, h), w, h, Math.max(4, scale * .4) * featureSize);
  } else {
    const area = Math.max(scale * scale * 1.4, n * (blue ? .005 : .0009)) * featureSize ** 2;
    removeIslands(material, w, h, area, false, true);
    let rooms: Uint8Array = invert(material);
    if (broadRooms) {
      const nearby = invert(erode(invert(rooms), w, h, Math.round(scale * 1.25)));
      for (let i = 0; i < n; i++)rooms[i] |= broadRooms[i] & nearby[i];
    }
    if (blue) rooms = closeMask(openMask(rooms, w, h, Math.round(scale * .63)), w, h, Math.round(scale * .35));
    removeIslands(rooms, w, h, area, true);
    const inset = Math.round((blue || (exactRim <= .6 && Math.max(...median) > 30) ? .10 : .32) * scale);
    if (inset > 0) {
      rooms = erode(rooms, w, h, inset);
      removeIslands(rooms, w, h, Math.max(12, area * .45), true);
    }
    if (!blue && !options.sample && exactRim < .6) {
      const masonry = masonryWalls(img, rooms, featureSize);
      if (masonry?.length) return { pieces: masonry, style: 'outline' as const };
    }
    if (blue) hullMask = rooms;
    paths = traceContours(rooms, w, h);
  }
  const pieces: Piece[] = [];
  for (const path of paths) {
    const fitted = lines ? path : fitWallEdge(path, img, scale, blue);
    let shape = fitted;
    if (hullMask) {
      const arcs = fitHullArcs(fitted, img, scale, hullMask);
      const rails = fitStraightRuns(fitted, img, scale);
      shape = arcs.map((p, i) => p === fitted[i] ? rails[i] : p);
    }
    const s = simplify(shape, Math.max(1.1, scale * (lines ? .09 : .095)) * featureSize);
    for (let i = 1; i < s.length; i++)pieces.push({ a: s[i - 1], b: s[i] });
  }
  return { pieces, style: lines ? 'lines' as const : 'outline' as const };
}
