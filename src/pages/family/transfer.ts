import { mergeFamily, readFamily, type Family } from '../../../shared/family';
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
export async function uploadPicture(file: Blob, endpoint = '/family'): Promise<string> {
  let body = file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error('This browser can’t open the image. Try a JPEG or PNG file.');
  const scale = Math.min(1, 3000 / Math.max(bitmap.width, bitmap.height));
  if (scale < 1 || file.size > 2_500_000 || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    body = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The browser couldn’t prepare the image for upload.'))), 'image/jpeg', 0.86));
  }
  return (await http<{ id: string }>(`${endpoint}/files`, { method: 'POST', body, headers: { 'Content-Type': body.type } })).id;
}

/**
 * A tree from a file, its new pictures stored, ready to be saved: the file's own, or `mine` with
 * what the file adds. A file made to update a tree carries, as `base`, the one it was made from.
 */
export async function importTree(file: Blob, mine: Family, endpoint = '/family'): Promise<Family> {
  let json: { base?: unknown };
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error('This isn’t a family tree file. Choose a JSON backup or update.');
  }
  const theirs = readFamily(json);
  // a picture's id means nothing outside the tree it came from: only pictures in the file count
  for (const a of theirs.artifacts) if (a.image && !/^data:image\//.test(a.image)) a.image = null;
  const f = mine.people.length ? mergeFamily(mine, theirs, json.base ? readFamily(json.base) : null) : theirs;
  for (const a of f.artifacts) if (a.image?.startsWith('data:')) a.image = await uploadPicture(await (await fetch(a.image)).blob(), endpoint);
  return f;
}

/** The whole tree as one file, pictures and all: a backup. */
export async function exportTree(f: Family, endpoint = '/family') {
  const out = structuredClone(f);
  for (const a of out.artifacts) {
    if (!a.image) continue;
    const r = await fetch(pictureUrl(a.image,endpoint), { credentials: 'include' });
    if (!r.ok) throw new Error(`The backup failed because the image for “${a.title}” couldn’t load.`);
    const blob = await r.blob();
    a.image = await new Promise<string>((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result as string);
      reader.onerror = () => no(new Error('The backup failed because an image couldn’t be read.'));
      reader.readAsDataURL(blob);
    });
  }
  download(`${f.title}.json`, JSON.stringify(out, null, 2), 'application/json');
}
