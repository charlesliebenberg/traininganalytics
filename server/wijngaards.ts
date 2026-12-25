import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { readFamily, type Family } from '../shared/family';
import { db, q, transaction } from './db';

const KEEP = 50;
const MAX_IMAGE = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const headers = {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff',
};

// The published document and its JPEGs are inserted once. The editor can refer
// to those pictures, but new uploads live in a separate, private table.
db.exec(`
  CREATE TABLE IF NOT EXISTS wijngaards_public (
    id INTEGER PRIMARY KEY CHECK(id = 1), data TEXT NOT NULL, reading TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wijngaards_public_files (id TEXT PRIMARY KEY, data BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS wijngaards (
    rev INTEGER PRIMARY KEY, data TEXT NOT NULL, saved_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS wijngaards_files (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, added_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const images = (f: Family) => new Set(f.artifacts.flatMap(a => a.image ? [a.image] : []));

/** Seed both views together. Never republish an owner revision or repair a partial installation by overwriting it. */
export function installWijngaards(family: Family, reading: unknown, files: Map<string, Uint8Array>): boolean {
  return transaction(() => {
    if (q.get('SELECT 1 FROM wijngaards_public') || q.get('SELECT 1 FROM wijngaards')) return false;
    if (!isDeepStrictEqual(readFamily(family), family) || !family.people.length) throw new Error('Invalid Wijngaards family.');
    const guide = JSON.stringify(reading);
    if (!reading || typeof reading !== 'object' || Array.isArray(reading) || !guide || !isDeepStrictEqual(JSON.parse(guide), reading))
      throw new Error('Invalid Wijngaards reading map.');
    const ids = images(family);
    if (!(files instanceof Map) || files.size !== ids.size) throw new Error('Wijngaards image list does not match the edition.');
    for (const id of ids) {
      const bytes = files.get(id);
      if (!/^[a-z0-9][a-z0-9._-]*\.jpe?g$/i.test(id) || !(bytes instanceof Uint8Array) ||
          bytes.length < 5 || bytes.length > MAX_IMAGE || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
          bytes[2] !== 0xff || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9)
        throw new Error('Missing or invalid Wijngaards JPEG.');
      q.run('INSERT INTO wijngaards_public_files (id, data) VALUES (?, ?)', id, bytes);
    }
    const data = JSON.stringify(family);
    q.run('INSERT INTO wijngaards_public (id, data, reading) VALUES (1, ?, ?)', data, guide);
    q.run('INSERT INTO wijngaards (rev, data) VALUES (1, ?)', data);
    return true;
  });
}

type Edition = { data: string; reading: string };
type Picture = { type: string; data: Uint8Array };
const publishedImage = (id: string) => q.get<Picture>(
  `SELECT 'image/jpeg' AS type, f.data FROM wijngaards_public_files f
   WHERE f.id = ? AND EXISTS (
     SELECT 1 FROM wijngaards_public p, json_each(p.data, '$.artifacts') a
     WHERE json_extract(a.value, '$.image') = f.id
   )`, id,
);
function imageResponse(row: Picture) {
  return new Response(new Uint8Array(row.data), { headers: { ...headers, 'Content-Type': row.type } });
}

// Only these two GET endpoints are mounted before requireAuth.
export const wijngaardsReader = new Hono();
wijngaardsReader.get('/public', c => {
  const row = q.get<Edition>('SELECT data, reading FROM wijngaards_public WHERE id = 1');
  if (!row) return c.json({ error: 'This edition is unavailable.' }, 404, headers);
  return c.json({ family: JSON.parse(row.data), reading: JSON.parse(row.reading) }, 200, headers);
});
wijngaardsReader.get('/public/files/:id', c => {
  const row = publishedImage(c.req.param('id'));
  return row ? imageResponse(row) : c.notFound();
});

export const wijngaards = new Hono();
wijngaards.get('/', c => {
  const row = q.get<Edition & { rev: number }>(
    'SELECT w.rev, w.data, p.reading FROM wijngaards w CROSS JOIN wijngaards_public p ORDER BY w.rev DESC LIMIT 1',
  );
  if (!row) return c.json({ error: 'This edition is unavailable.' }, 404, headers);
  return c.json({ rev: row.rev, family: JSON.parse(row.data), reading: JSON.parse(row.reading) }, 200, headers);
});

wijngaards.put('/', async c => {
  const body = await c.req.json().catch(() => null);
  let next: Family;
  try {
    next = readFamily(body?.family);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  for (const id of images(next)) {
    if (!q.get('SELECT 1 FROM wijngaards_public_files WHERE id = ? UNION ALL SELECT 1 FROM wijngaards_files WHERE id = ?', id, id))
      return c.json({ error: 'Upload the images before saving the tree.' }, 400);
  }
  // The reading guide belongs to the edition. Ignore any client-supplied replacement.
  const saved = transaction(() => {
    const row = q.get<{ rev: number; reading: string }>(
      'SELECT w.rev, p.reading FROM wijngaards w CROSS JOIN wijngaards_public p ORDER BY w.rev DESC LIMIT 1',
    );
    if (!row || row.rev !== body?.rev) return null;
    const rev = row.rev + 1;
    q.run('INSERT INTO wijngaards (rev, data) VALUES (?, ?)', rev, JSON.stringify(next));
    q.run('DELETE FROM wijngaards WHERE rev <= ?', rev - KEEP);
    return { rev, family: next, reading: JSON.parse(row.reading) };
  });
  if (!saved) return c.json({ error: 'The family tree has changed. Reload the page and try again.' }, 409);
  return c.json(saved, 200, headers);
});

const limit = bodyLimit({ maxSize: MAX_IMAGE, onError: c => c.json({ error: 'Choose an image no larger than 8 MB.' }, 413) });
wijngaards.post('/files', limit, async c => {
  const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim();
  if (!IMAGE_TYPES.has(type)) return c.json({ error: 'Choose a JPEG, PNG, WebP or GIF image.' }, 415);
  if (!q.get('SELECT 1 FROM wijngaards_public')) return c.json({ error: 'This edition is unavailable.' }, 404);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_IMAGE) return c.json({ error: 'Choose a nonempty image no larger than 8 MB.' }, 413);
  const id = randomUUID();
  q.run('INSERT INTO wijngaards_files (id, type, data) VALUES (?, ?, ?)', id, type, bytes);
  return c.json({ id }, 200, headers);
});

wijngaards.get('/files/:id', c => {
  const id = c.req.param('id');
  const row = q.get<Picture>('SELECT type, data FROM wijngaards_files WHERE id = ?', id) ?? publishedImage(id);
  return row ? imageResponse(row) : c.notFound();
});
