import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { familyForDisplay } from '../shared/family';
import { db, q } from './db';
import { LIEBENBERG_EDITION } from './family-edition';

// A link grants access to one published snapshot. Later private edits stay private.
db.exec('CREATE TABLE IF NOT EXISTS family_public (link_hash TEXT PRIMARY KEY, data TEXT NOT NULL)');
// The home tile resolves only the published, redacted edition. Never use the latest private revision.
const digest = (link: string) => link === 'public' ? LIEBENBERG_EDITION : createHash('sha256').update(link).digest('hex');
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };

export const familyReader = new Hono();
familyReader.get('/:link', (c) => {
  const hash = digest(c.req.param('link'));
  const row = q.get<{ data: string }>('SELECT data FROM family_public WHERE link_hash = ?', hash);
  if (!row) return c.json({ error: 'This family link is unavailable.' }, 404);
  // Published snapshots are also the bases for future updates. Leave them unchanged on disk.
  const family = JSON.parse(row.data);
  return c.json({ family: hash === LIEBENBERG_EDITION ? familyForDisplay(family) : family }, 200, headers);
});

familyReader.get('/:link/files/:id', (c) => {
  const row = q.get<{ type: string; data: Uint8Array }>(
    `SELECT type, data FROM family_files WHERE id = ? AND id IN (
       SELECT json_extract(a.value, '$.image') FROM family_public p, json_each(p.data, '$.artifacts') a
       WHERE p.link_hash = ?
     )`, c.req.param('id'), digest(c.req.param('link')),
  );
  if (!row) return c.notFound();
  return new Response(new Uint8Array(row.data), { headers: { ...headers, 'Content-Type': row.type } });
});
