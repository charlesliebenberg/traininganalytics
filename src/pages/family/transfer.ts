import { readFamily, type Family } from '../../../shared/family';
import { http } from '../../lib/api';
import { pictureUrl } from './context';

export function download(name: string, content: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name.replace(/[/\\:]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Stores a picture, made no larger than it needs to be to read a document closely. */
export async function uploadPicture(file: Blob): Promise<string> {
  let body = file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error('That file isn’t a picture this browser can read.');
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  if (scale < 1 || file.size > 2_500_000 || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    body = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('That picture couldn’t be read.'))), 'image/jpeg', 0.86));
  }
  return (await http<{ id: string }>('/family/files', { method: 'POST', body, headers: { 'Content-Type': body.type } })).id;
}

/** A tree from a file, its pictures stored, ready to be saved. */
export async function importTree(file: Blob): Promise<Family> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error('This isn’t a family tree file.');
  }
  const f = readFamily(json);
  for (const a of f.artifacts) {
    // a picture's id means nothing outside the tree it came from: only pictures in the file count
    if (!a.image) continue;
    a.image = /^data:image\//.test(a.image) ? await uploadPicture(await (await fetch(a.image)).blob()) : null;
  }
  return f;
}

/** The whole tree as one file, pictures and all: a backup, or for another copy of the app. */
export async function exportTree(f: Family) {
  const out = structuredClone(f);
  for (const a of out.artifacts) {
    if (!a.image) continue;
    const r = await fetch(pictureUrl(a.image), { credentials: 'include' });
    if (!r.ok) throw new Error(`The picture for “${a.title}” couldn’t be read, so nothing was exported.`);
    const blob = await r.blob();
    a.image = await new Promise<string>((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result as string);
      reader.onerror = () => no(new Error('A picture couldn’t be read, so nothing was exported.'));
      reader.readAsDataURL(blob);
    });
  }
  download(`${f.title}.json`, JSON.stringify(out, null, 2), 'application/json');
}
