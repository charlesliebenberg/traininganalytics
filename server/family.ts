import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { emptyFamily, readFamily, type Family } from '../shared/family';
import { q, transaction } from './db';

/**
 * The family tree, kept in the database behind the password like everything else. Each save is a
 * new revision, and the last few are kept, so a bad import or edit can be undone by hand.
 */
const KEEP = 50;
const MAX_IMAGE = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const family = new Hono();

const current = (): { rev: number; family: Family } => {
  const r = q.get<{ rev: number; data: string }>('SELECT rev, data FROM family ORDER BY rev DESC LIMIT 1');
  return r ? { rev: r.rev, family: readFamily(JSON.parse(r.data)) } : { rev: 0, family: emptyFamily() };
};

family.get('/', (c) => c.json(current()));

/** Saves the whole tree over revision `rev`: if it has changed since (another tab), nothing is lost. */
family.put('/', async (c) => {
  const body = (await c.req.json().catch(() => null)) as { rev?: unknown; family?: unknown } | null;
  let next: Family;
  try {
    next = readFamily(body?.family);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  if (next.artifacts.some((a) => a.image?.startsWith('data:'))) return c.json({ error: 'Upload the images before saving the tree.' }, 400);
  const saved = transaction(() => {
    const { rev } = current();
    if (body?.rev !== rev) return null;
    q.run('INSERT INTO family (rev, data) VALUES (?, ?)', rev + 1, JSON.stringify(next));
    q.run('DELETE FROM family WHERE rev <= ?', rev + 1 - KEEP);
    return rev + 1;
  });
  if (saved == null) return c.json({ error: 'The family tree has changed since you opened it. Reload the page and try again.' }, 409);
  return c.json({ rev: saved, family: next });
});

family.post('/files', async (c) => {
  const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim();
  if (!IMAGE_TYPES.has(type)) return c.json({ error: 'Choose a JPEG, PNG, WebP or GIF image.' }, 415);
  if (Number(c.req.header('content-length') ?? 0) > MAX_IMAGE) return c.json({ error: 'Choose an image no larger than 8 MB.' }, 413);
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (!data.length || data.length > MAX_IMAGE) return c.json({ error: data.length ? 'Choose an image no larger than 8 MB.' : 'The image file is empty.' }, 413);
  const id = randomUUID();
  q.run('INSERT INTO family_files (id, type, data) VALUES (?, ?, ?)', id, type, data);
  return c.json({ id });
});

family.get('/files/:id', (c) => {
  const r = q.get<{ type: string; data: Uint8Array }>('SELECT type, data FROM family_files WHERE id = ?', c.req.param('id'));
  if (!r) return c.json({ error: 'Image not found.' }, 404);
  return new Response(new Uint8Array(r.data), { headers: { 'content-type': r.type, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable' } });
});
