import { autoWallMap, type WallMapOptions } from '../core/autoWallMap';
import { matchWallDividers } from '../core/wallDividers';
import type { PixelImage } from '../core/gridcut';
import type { Piece } from '../core/walltrace';

export type WallMapJob = { img: PixelImage; cell: number } & ({ options: WallMapOptions } | { example: Piece });
self.onmessage = ({ data }: MessageEvent<WallMapJob>) => {
  try {
    const pieces = 'example' in data
      ? matchWallDividers(data.img, data.example, data.cell)
      : autoWallMap(data.img, data.cell, data.options).pieces;
    self.postMessage({ pieces });
  } catch {
    self.postMessage({ error: 'Could not trace the picture. Try another sample.' });
  }
};
