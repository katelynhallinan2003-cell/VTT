import { prepareMapImage, prepareTokenImage } from '../core/images';
import { keepPicture } from '../core/pictureStore';
import { uploadToImgbb, type UploadResult } from '../core/imgbb';
import type { TableClient } from '../state/client';

const RECENT_KEY = 'vtt-recent-tokens-v1';

export interface RecentImage { url: string; name: string }
export function getRecent(): RecentImage[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; }
}
export function addRecent(item: RecentImage) {
  if (item.url.startsWith('blob:')) return;
  const list = [item, ...getRecent().filter((r) => r.url !== item.url)].slice(0, 24);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}

/** Is something being dragged in from outside the page that could be a picture (a file, or a picture from another web page)? */
export function dragHasImage(e: DragEvent): boolean {
  const types = e.dataTransfer?.types;
  return !!types && (types.includes('Files') || types.includes('text/uri-list'));
}

/**
 * The picture in something dropped on the page: a file from the computer, or the address of a picture dragged from another web page.
 * `none` when nothing was dropped that we can use, `other` when it was a file that is not a picture.
 */
export function droppedImage(e: DragEvent): { file: File } | { url: string } | 'none' | 'other' {
  const dt = e.dataTransfer;
  if (!dt) return 'none';
  const files = [...dt.files];
  const file = files.find((f) => f.type.startsWith('image/'));
  if (file) return { file };
  if (files.length) return 'other';
  const url = (dt.getData('text/uri-list') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#'))?.trim();
  return url && /^https?:\/\//i.test(url) ? { url } : 'none';
}

/**
 * Prepare and upload an image. Maps keep full resolution; tokens are capped at 512px.
 * In local demo mode (no imgbb key) images become browser-local blob URLs.
 */
export async function uploadImage(client: TableClient, file: Blob, kind: 'map' | 'token', name?: string): Promise<UploadResult> {
  const prepared = kind === 'map' ? await prepareMapImage(file, name) : await prepareTokenImage(file, name);
  const key = client.uploadKey;
  if (!key) {
    if (client.backend.kind === 'mock') {
      const url = URL.createObjectURL(prepared.blob);
      return { url, thumb: url, w: prepared.w, h: prepared.h };
    }
    throw new Error(client.isDM
      ? 'Add your imgbb API key in Settings → Pictures and files before uploading pictures.'
      : 'The DM has not set up picture uploads yet.');
  }
  const res = await uploadToImgbb(prepared.blob, key, prepared.name);
  void keepPicture(res.url, prepared.blob);
  const out = { ...res, w: res.w || prepared.w, h: res.h || prepared.h };
  if (kind === 'token') addRecent({ url: out.url, name: name ?? 'token' });
  return out;
}

/** Send a pasted picture through the same validation and upload as the active file picker. */
export function pastePicture(e: ClipboardEvent) {
  const dt = e.clipboardData;
  if (!dt) return;
  const file = [...dt.files].find(f => f.type.startsWith('image/')) ??
    [...dt.items].find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
  if (!file) return;
  const dialog = [...document.querySelectorAll('.modal')].at(-1);
  const target = e.target instanceof Element ? e.target : document.activeElement;
  const dock = target?.closest('.dock') ?? (target?.closest('.rail-tab.on') ? document.querySelector('.dock') : null);
  const scope = dialog ?? dock;
  const input = scope?.querySelector<HTMLInputElement>('input[type=file][accept*="image"]:not(:disabled)');
  if (!input) return;
  const files = new DataTransfer();
  files.items.add(file);
  input.files = files.files;
  e.preventDefault();
  input.dispatchEvent(new Event('change', {bubbles:true}));
}
