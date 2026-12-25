import { createDecipheriv, hkdfSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { readFamily, type Family } from '../shared/family';
import { q, transaction } from './db';

export const LIEBENBERG_EDITION = 'f5f1ccec446abdfdfbd81686c5c36b86327c22363461b9f894b9f5e789b522e2';

type Changes = { [K in 'people' | 'events' | 'artifacts' | 'places' | 'chapters']: Partial<Family[K][number]>[] };

// Each release contains only changed fields. Opening it needs the exact prior
// document(s), including file IDs. Anyone with those copies can read the changes.
function unpack<T = Changes>(file: string, context: string, original: Family | [Family, Family], maxOutputLength = 1024 * 1024): T {
  const data = readFileSync(new URL(file, import.meta.url));
  const key = hkdfSync('sha256', Buffer.from(JSON.stringify(original)), data.subarray(0, 32), context, 32);
  const box = createDecipheriv('aes-256-gcm', key, data.subarray(32, 44));
  box.setAuthTag(data.subarray(44, 60));
  const packed = Buffer.concat([box.update(data.subarray(60)), box.final()]);
  return JSON.parse(gunzipSync(packed, { maxOutputLength }).toString());
}

function updatedFamily(base: Family, changes: Changes) {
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

// Replace only the relevant phrases so the two editions keep their own
// surrounding text, citations, record links and images.
function reviseWording(base: Family, edits: [string, string][]) {
  const draft = structuredClone(base);
  const revise = (text: string) => edits.reduce((s, [before, after]) => s.replaceAll(before, () => after), text);
  for (const p of draft.people) {
    p.story = revise(p.story);
    p.notes = revise(p.notes);
    for (const source of p.sources) if (source.note) source.note = revise(source.note);
  }
  for (const chapter of draft.chapters) chapter.body = revise(chapter.body);
  for (const a of draft.artifacts) {
    a.description = revise(a.description);
    if (a.kind !== 'Family account') continue;
    a.title = revise(a.title);
    a.text = revise(a.text);
    if (a.source?.note) a.source.note = revise(a.source.note);
  }
  const next = readFamily(draft);
  if (!isDeepStrictEqual(next, draft)) throw new Error('Invalid family wording');
  return next;
}

export function applyFamilyEdition() {
  try {
    return transaction(() => {
      const row = q.get<{ rev: number; data: string }>('SELECT rev, data FROM family ORDER BY rev DESC LIMIT 1');
      if (row?.rev === 6 || row?.rev === 7) {
        const published = q.get<{ data: string }>('SELECT data FROM family_public WHERE link_hash = ?', LIEBENBERG_EDITION);
        if (!published) return false;
        const base = readFamily(JSON.parse(published.data));
        if (row.rev === 7) {
          const owner = readFamily(JSON.parse(row.data));
          const edits = unpack<[string, string][]>('./family-career.bin', 'family-career-7-to-8', [owner, base]);
          const next = reviseWording(owner, edits);
          const nextPublic = reviseWording(base, edits);
          q.run('INSERT INTO family (rev, data) VALUES (?, ?)', row.rev + 1, JSON.stringify(next));
          q.run('UPDATE family_public SET data = ? WHERE link_hash = ?', JSON.stringify(nextPublic), LIEBENBERG_EDITION);
          return true;
        }
        if (base.people.length === 573) {
          // The two editions have different people and ordering. Never apply
          // changes from one edition to the other.
          const owner = readFamily(JSON.parse(row.data));
          const edits = unpack<{ owner: Changes; published: Changes }>(
            './family-names.bin', 'family-names-6-to-7', [owner, base],
          );
          const next = updatedFamily(owner, edits.owner);
          const nextPublic = updatedFamily(base, edits.published);
          q.run('INSERT INTO family (rev, data) VALUES (?, ?)', row.rev + 1, JSON.stringify(next));
          q.run('UPDATE family_public SET data = ? WHERE link_hash = ?', JSON.stringify(nextPublic), LIEBENBERG_EDITION);
          return true;
        }
        if (base.people.length !== 206) return false;
        // The owner revision is used only to open this release. Apply the edits
        // exclusively to the previous public snapshot, including its redactions.
        const source = readFamily(JSON.parse(row.data));
        const changes = unpack('./family-public.bin', 'liebenberg-public-573', [source, base], 12 * 1024 * 1024);
        const next = updatedFamily(base, changes);
        const allowed = new Set(base.artifacts.map(a => a.image));
        for (const record of next.artifacts) {
          if (!record.image || allowed.has(record.image)) continue;
          const prefix = 'data:image/jpeg;base64,';
          if (!record.image.startsWith(prefix)) throw new Error('Unpublished file reference');
          const bytes = Buffer.from(record.image.slice(prefix.length), 'base64');
          if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid photograph');
          record.image = randomUUID();
          q.run('INSERT INTO family_files (id, type, data) VALUES (?, ?, ?)', record.image, 'image/jpeg', bytes);
        }
        q.run('UPDATE family_public SET data = ? WHERE link_hash = ?', JSON.stringify(next), LIEBENBERG_EDITION);
        return true;
      }
      if (row?.rev === 4 || row?.rev === 5) {
        const published = q.get<{ data: string }>('SELECT data FROM family_public WHERE link_hash = ?', LIEBENBERG_EDITION);
        if (!published) return false;
        const privateBase = readFamily(JSON.parse(row.data));
        const publicBase = readFamily(JSON.parse(published.data));
        // Both prior editions must match. Apply the same edits independently so
        // private root details and certificate fields cannot enter the public copy.
        const changes = row.rev === 5
          ? unpack('./family-roux.bin', 'family-roux-5-to-6', [privateBase, publicBase])
          : unpack('./family-paternal.bin', 'family-paternal-4-to-5', [privateBase, publicBase]);
        const next = updatedFamily(privateBase, changes);
        const nextPublic = updatedFamily(publicBase, changes);
        q.run('INSERT INTO family (rev, data) VALUES (?, ?)', row.rev + 1, JSON.stringify(next));
        q.run('UPDATE family_public SET data = ? WHERE link_hash = ?', JSON.stringify(nextPublic), LIEBENBERG_EDITION);
        return true;
      }
      if (row?.rev !== 3) return false;
      const base = readFamily(JSON.parse(row.data));
      const next = updatedFamily(base, unpack('./family-edition.bin', 'family-editorial-3-to-4', base));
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
