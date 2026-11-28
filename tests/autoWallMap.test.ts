import { describe, expect, it } from 'vitest';
import { latticeWalls } from '../src/core/wallLattice';
import { autoWallMap } from '../src/core/autoWallMap';
import { newWallCoverage } from '../src/core/newWallCoverage';
import { refitWall } from '../src/core/refitWall';
import { matchWallDividers } from '../src/core/wallDividers';
import { distToSeg } from '../src/core/walls';
import type { PixelImage } from '../src/core/gridcut';

function picture(w: number, h: number, colour: (x: number, y: number) => number[]): PixelImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)for (let x = 0; x < w; x++)data.set(colour(x, y), 4 * (y * w + x));
  return { width: w, height: h, data };
}
const bar = (x: number, y: number, xx: number, yy: number) => ({ a: { x, y }, b: { x: xx, y: yy } });

describe('Auto wall map', () => {
  it('can pick up a fainter wall of the sampled material without picking up the floor', () => {
    const img = picture(200, 150, (x, y) => {
      if (x > 15 && x < 185 && Math.abs(y - 40) < 5) return [38, 44, 49, 255];
      if (x > 15 && x < 185 && Math.abs(y - 95) < 5) return [47, 53, 58, 255];
      return [173, 140, 104, 255];
    });
    const trace = (detail: number) => autoWallMap(img, 15, { style: 'lines', sample: { x: 80, y: 40 }, detail }).pieces;
    const touches = (detail: number, y: number) => trace(detail).some(s => distToSeg({ x: 100, y }, s) < 4);
    expect(touches(50, 40)).toBe(true);
    expect(touches(50, 95)).toBe(false);
    expect(touches(100, 95)).toBe(true);
    expect(touches(100, 68)).toBe(false);
  });
  it('leaves a field of uniform grass texture empty', () => {
    let seed = 17;
    const img = picture(190, 140, () => {
      seed = seed * 16807 % 2147483647;
      const noise = seed % 49 - 24;
      return [74 + noise, 115 + noise, 53 + noise, 255];
    });
    expect(autoWallMap(img, 16).pieces).toEqual([]);
  });
  it('keeps the corridor between rooms open and ignores the contrasting rug', () => {
    const img = picture(240, 160, (x, y) => {
      const room = (x >= 12 && x < 88 || x > 150 && x < 228) && y > 24 && y < 132;
      const hall = x >= 70 && x < 180 && y > 65 && y < 90;
      if (room || hall) return x > 40 && x < 66 && y > 40 && y < 100 ? [23, 130, 180, 255] : [108, 96, 85, 255];
      return [15, 13, 12, 255];
    });
    const { pieces } = autoWallMap(img, 12);
    expect(pieces.length).toBeGreaterThanOrEqual(10);
    for (const x of [35, 65, 85, 105, 130, 155, 180, 200])
      expect(pieces.every(s => distToSeg({ x, y: 77 }, s) > 5)).toBe(true);
    for (const p of [{ x: 38, y: 25 }, { x: 109, y: 66 }, { x: 207, y: 131 }])
      expect(pieces.some(s => distToSeg(p, s) < 8)).toBe(true);
  });
  it('preserves a small disconnected room on a transparent map', () => {
    const img = picture(200, 180, (x, y) => {
      const inside = x > 20 && x < 100 && y > 15 && y < 155 || x > 137 && x < 155 && y > 71 && y < 95;
      return inside ? [22, 22, 22, 255] : [0, 0, 0, 0];
    });
    const { pieces } = autoWallMap(img, 8);
    expect(pieces.some(s => distToSeg(s.a, { a: { x: 137, y: 71 }, b: { x: 155, y: 71 } }) < 6)).toBe(true);
    expect(pieces.every(s => s.a.x > 10 && s.b.x > 10)).toBe(true);
  });
  it('places a single centerline through hedges and keeps the missing link open', () => {
    const pitch = 24, origin = 8, width = 249;
    const dx = (n: number) => Math.abs((n - origin + pitch * 10 + pitch / 2) % pitch - pitch / 2);
    const mask = new Uint8Array(width * width);
    const img = picture(width, width, (x, y) => {
      const gap = x > origin + pitch * 4 + 3 && x < origin + pitch * 5 - 3 && dx(y) < 4 && Math.abs(y - (origin + 3 * pitch)) < 4;
      const hedge = !gap && (dx(x) < 4 || dx(y) < 4);
      mask[y * width + x] = Number(hedge);
      return hedge ? [35, 112, 28, 255] : [57, 34, 19, 255];
    });
    const walls = latticeWalls(img, mask)!;
    expect(walls.length).toBeGreaterThan(15);
    expect(walls.every(s => distToSeg({ x: origin + 4.5 * pitch, y: origin + 3 * pitch }, s) > 8)).toBe(true);
    expect(walls.some(s => distToSeg({ x: origin + 3.5 * pitch, y: origin + 3 * pitch }, s) < 1)).toBe(true);
  });
  it('uses both the cross section and the length of a repeated divider', () => {
    const img = picture(180, 160, (x, y) => {
      if (y > 20 && y < 137) for (const at of [30, 95]) {
        const d = Math.abs(x - at);
        if (d < 2) return [106, 74, 43, 255];
        if (d <= 4) return [15, 19, 25, 255];
      }
      return [144, 142, 136, 255];
    });
    const walls = matchWallDividers(img, bar(30, 35, 30, 118), 18);
    expect(walls.some(s => distToSeg({ x: 95, y: 80 }, s) <= 1)).toBe(true);
    expect(walls.every(s => Math.min(Math.abs(s.a.x - 30), Math.abs(s.a.x - 95)) <= 2)).toBe(true);
  });
  it('refits only the chosen stretch and preserves connected branches', () => {
    const walls = [bar(5, 20, 25, 20), bar(25, 20, 40, 20), bar(25, 20, 25, 10)];
    expect(refitWall(walls, { x: 10, y: 20 }, { x: 35, y: 20 }, { x: 22, y: 28 }, .5, { width: 50, height: 50 })).toBeUndefined();
    const fitted = refitWall(walls.slice(0, 2), { x: 10, y: 20 }, { x: 35, y: 20 }, { x: 22, y: 28 }, .5, { width: 50, height: 50 })!;
    expect(fitted).toContainEqual(bar(5, 20, 10, 20));
    expect(fitted).toContainEqual(bar(35, 20, 40, 20));
    expect(fitted.some(s => distToSeg({ x: 22, y: 28 }, s) < .6)).toBe(true);
  });
  it('leaves existing doors and coincident walls clear when adding a draft again', () => {
    const walls = newWallCoverage([bar(0, 8, 50, 8), bar(50, 8, 0, 8)], [bar(28, 8, 16, 8)], .5);
    expect(walls).toEqual([bar(0, 8, 16, 8), bar(28, 8, 50, 8)]);
    expect(newWallCoverage([bar(0, 8, 50, 8)], [bar(0, 8, 50, 8)], .5)).toEqual([]);
  });
});
