import { createDecipheriv, hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { readFamily, type Family } from '../shared/family';
import { q, transaction } from './db';

export const LIEBENBERG_EDITION = 'f5f1ccec446abdfdfbd81686c5c36b86327c22363461b9f894b9f5e789b522e2';

// One release only. The package contains changed fields by position only.
// The exact normalised prior revision (including its random file IDs) is required to
// open it. This keeps the text out of public diffs. Anyone with that revision can
// read the package. No login credentials or API tokens are used in this process.
function updatedFamily(base: Family) {
  const data = readFileSync(new URL('./family-edition.bin', import.meta.url));
  const key = hkdfSync('sha256', Buffer.from(JSON.stringify(base)), data.subarray(0, 32), 'family-editorial-3-to-4', 32);
  const box = createDecipheriv('aes-256-gcm', key, data.subarray(32, 44));
  box.setAuthTag(data.subarray(44, 60));
  const packed = Buffer.concat([box.update(data.subarray(60)), box.final()]);
  const changes = JSON.parse(gunzipSync(packed, { maxOutputLength: 1024 * 1024 }).toString());
  const apply = <T>(prior: T[], edits: Partial<T>[]) => edits.map((edit, i) => ({ ...prior[i], ...edit }));
  const draft = {
    ...base,
    people: apply(base.people, changes.people),
    events: apply(base.events, changes.events),
    artifacts: apply(base.artifacts, changes.artifacts),
    places: apply(base.places, changes.places),
    chapters: apply(base.chapters, changes.chapters),
  };
  const next = readFamily(draft);
  if (!isDeepStrictEqual(next, draft)) throw new Error('Invalid family edition');
  return next;
}

export function applyFamilyEdition() {
  try {
    return transaction(() => {
      const row = q.get<{ rev: number; data: string }>('SELECT rev, data FROM family ORDER BY rev DESC LIMIT 1');
      if (row?.rev !== 3) return false;
      const base = readFamily(JSON.parse(row.data));
      const next = updatedFamily(base);
      q.run('INSERT INTO family (rev, data) VALUES (?, ?)', row.rev + 1, JSON.stringify(next));
      const snapshot = structuredClone(next);
      const root = snapshot.people.find((p) => p.id === snapshot.rootId)!;
      snapshot.rootId = root.id = 'family-root';
      root.name = 'Liebenberg & Roux';
      root.sex = null;
      root.sources = [];
      const certificate = snapshot.artifacts.find((a) => a.id === 'birth-certificate')!;
      certificate.image = null;
      certificate.regions = [];
      certificate.description = certificate.description.split('\n\n')[0]!;
      const published = readFamily(snapshot);
      if (!isDeepStrictEqual(snapshot, published)) throw new Error('Invalid public edition');
      q.run('INSERT INTO family_public (link_hash, data) VALUES (?, ?)', LIEBENBERG_EDITION, JSON.stringify(published));
      return true;
    });
  } catch {
    // A different tree, a changed source or an insert error must never block startup.
    console.warn('Family edition skipped. No changes were saved.');
    return false;
  }
}
