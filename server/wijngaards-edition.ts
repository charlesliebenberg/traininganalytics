import { createDecipheriv, createHash, hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { readFamily, type Family } from '../shared/family';
import { db, q, transaction } from './db';

type Reading = Record<string, { records: string[]; images: string[]; caption: string; part: string }>;
type Release = {
  changes: Pick<Family, 'people' | 'chapters' | 'events' | 'artifacts'> & Partial<Pick<Family, 'places'>>;
  reading: Reading;
  guide: string;
  book: string;
};

db.exec(`CREATE TABLE IF NOT EXISTS wijngaards_public_documents (
  edition INTEGER PRIMARY KEY REFERENCES wijngaards_public(id) ON DELETE CASCADE,
  guide TEXT NOT NULL, book BLOB NOT NULL
)`);
if (!q.get("SELECT 1 FROM pragma_table_info('wijngaards_public_documents') WHERE name='revision'")) {
  db.exec('ALTER TABLE wijngaards_public_documents ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
}

// As with the Liebenberg editions, the package is bound to the exact previous
// publication. The previous edition is public. This is not a confidentiality
// boundary. Only approved public changes and documents belong in this file.
export const editions = ['nicole', 'versailles', 'garbe', 'arnold'] as const;

function loadRelease(base: Family, revision: number): Release {
  const name = editions[revision - 1];
  if (!name) throw new Error('Unknown Wijngaards edition');
  const data = readFileSync(new URL(`./wijngaards-${name}.bin`, import.meta.url));
  const key = hkdfSync('sha256', Buffer.from(JSON.stringify(base)), data.subarray(0, 32), `wijngaards-${name}-1`, 32);
  const box = createDecipheriv('aes-256-gcm', key, data.subarray(32, 44));
  box.setAuthTag(data.subarray(44, 60));
  const packed = Buffer.concat([box.update(data.subarray(60)), box.final()]);
  return JSON.parse(gunzipSync(packed, { maxOutputLength: 16 * 1024 * 1024 }).toString());
}

function revise<T extends { id: string }>(original: T[], edited: T[]): T[] {
  const rows = new Map(original.map(r => [r.id, r]));
  for (const row of edited) rows.set(row.id, row);
  return [...rows.values()];
}

// Never publish from the editor. A private copy that has diverged stays untouched.
// Commit the chapter guide and the two companion documents with the public tree.
export function applyWijngaardsEdition(load: (base: Family, revision: number) => Release = loadRelease, revision = 1) {
  return transaction(() => {
    const previous = q.get<{ revision: number }>('SELECT revision FROM wijngaards_public_documents WHERE edition=1');
    if ((previous?.revision ?? 0) !== revision - 1) return false;
    const published = q.get<{ data: string }>('SELECT data FROM wijngaards_public WHERE id=1');
    if (!published) return false;
    const prior = JSON.parse(published.data);
    const base = readFamily(prior);
    if (!isDeepStrictEqual(base, prior)) throw new Error('Unrecognised Wijngaards edition');
    const { changes, reading, guide, book } = load(base, revision);
    const next = {
      ...base,
      people: revise(base.people, changes.people),
      chapters: revise(base.chapters, changes.chapters),
      artifacts: revise(base.artifacts, changes.artifacts),
      events: revise(base.events, changes.events),
      places: revise(base.places, changes.places ?? []),
    };
    const byId = new Map(next.artifacts.map(a => [a.id, a]));
    const pictures = (f: Family) => f.artifacts.filter(a => a.image).map(a => [a.id, a.image]);
    const pdf = Buffer.from(book, 'base64');
    if (!isDeepStrictEqual(readFamily(next), next) || !isDeepStrictEqual(pictures(next), pictures(base)) ||
        !guide.startsWith('<!DOCTYPE html>') || !pdf.subarray(0,5).equals(Buffer.from('%PDF-')) ||
        !next.chapters.every(c => {
          const g = reading[c.id];
          return g && g.records.every(id => byId.has(id)) && g.images.every(id => byId.get(id)?.image);
        })) throw new Error('Invalid Wijngaards publication');
    const data = JSON.stringify(next);
    q.run('UPDATE wijngaards_public SET data=?, reading=? WHERE id=1', data, JSON.stringify(reading));
    q.run(`INSERT INTO wijngaards_public_documents (edition, guide, book, revision) VALUES (1, ?, ?, ?)
           ON CONFLICT(edition) DO UPDATE SET guide=excluded.guide, book=excluded.book, revision=excluded.revision`,
           guide, pdf, revision);
    // Only advance an untouched copy of the preceding public revision.
    q.run(`INSERT INTO wijngaards (rev, data)
           SELECT rev+1, ? FROM wijngaards WHERE rev=? AND data=?
           AND NOT EXISTS (SELECT 1 FROM wijngaards WHERE rev>?)`, data, revision, published.data, revision);
    return true;
  });
}

const headers = {
  'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
};
export const wijngaardsDocuments = new Hono();
wijngaardsDocuments.get('/nicole', c => {
  const row = q.get<{ guide: string }>('SELECT guide FROM wijngaards_public_documents WHERE edition=1');
  if (!row) return c.notFound();
  const script = row.guide.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
  const hash = createHash('sha256').update(script).digest('base64');
  return c.html(row.guide, 200, { ...headers, 'Content-Security-Policy':
    `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` });
});
wijngaardsDocuments.get('/book.pdf', c => {
  const row = q.get<{ book: Uint8Array }>('SELECT book FROM wijngaards_public_documents WHERE edition=1');
  if (!row) return c.notFound();
  return new Response(new Uint8Array(row.book), { headers: {
    ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="Wijngaards-family.pdf"',
  } });
});
