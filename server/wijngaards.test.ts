import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFamily } from '../shared/family';

// Exercise index.ts's actual route order without opening a socket or starting the schedulers.
process.env.DB_PATH = ':memory:';
process.env.APP_PASSWORD = 'local-test-password';
const listen = vi.hoisted(() => vi.fn());
vi.mock('@hono/node-server', () => ({ serve: listen }));

const reader = '/api/wijngaards-reader/public';
const editor = '/api/wijngaards';
const family = readFamily({ people: [{ id: 'a', name: 'Ada' }], artifacts: [{ id: 'doc', image: 'print.jpg' }] });
const reading = { intro: { pages: ['doc'], note: 'Read this first' } };
const jpeg = new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64'));
const files = new Map([['print.jpg', jpeg]]);
let fetchApp: (req: Request) => Promise<Response>;
let install: typeof import('./wijngaards').installWijngaards;
let cookie: string;
const request = (path: string, init?: RequestInit) => fetchApp(new Request('http://localhost' + path, init));
const owner = (path: string, init?: RequestInit) => request(path, { ...init, headers: { cookie, ...init?.headers } });
const save = (rev: number, draft: unknown) => owner(editor, {
  method: 'PUT', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ rev, family: draft, reading: { note: 'unpublished' } }),
});

beforeAll(async () => {
  await import('./index');
  fetchApp = listen.mock.calls[0]![0].fetch;
  install = (await import('./wijngaards')).installWijngaards;
  const login = await request('/api/session/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }),
  });
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const { q } = await import('./db');
  const { LIEBENBERG_EDITION } = await import('./family-edition');
  q.run('INSERT INTO family_public VALUES (?, ?)', LIEBENBERG_EDITION, JSON.stringify({
    title: 'Other family', artifacts: [{ image: 'print.jpg' }, { image: 'other.jpg' }],
  }));
  for (const id of ['print.jpg', 'other.jpg']) q.run("INSERT INTO family_files(id,type,data) VALUES(?, 'image/png', ?)", id, new Uint8Array([9]));
});

beforeEach(async () => {
  const { db } = await import('./db');
  db.exec('DELETE FROM wijngaards; DELETE FROM wijngaards_files; DELETE FROM wijngaards_public; DELETE FROM wijngaards_public_files;');
});

describe('Wijngaards editions', () => {
  it('only seeds valid editions and rolls back all files on failure', async () => {
    expect(() => install({ ...family, rootId: 'missing' }, reading, files)).toThrow();
    expect(() => install(family, { bad: Infinity }, files)).toThrow();
    expect(() => install(family, reading, new Map())).toThrow();
    const two = readFamily({ ...family, artifacts: [...family.artifacts, { id: 'b', image: 'second.jpg' }] });
    expect(() => install(two, reading, new Map([...files, ['second.jpg', new Uint8Array([1])]]))).toThrow();
    expect((await request(reader)).status).toBe(404);
    expect((await request(reader + '/files/print.jpg')).status).toBe(404);
    expect((await owner(editor)).status).toBe(404);
    expect(install(family, reading, files)).toBe(true);
    const res = await request(reader);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(await res.json()).toEqual({ family, reading });
    expect(await (await owner(editor)).json()).toEqual({ rev: 1, family, reading });
  });

  it('protects owner data and every mutation behind the login', async () => {
    install(family, reading, files);
    for (const path of [editor, editor + '/files/print.jpg', '/api/wijngaards-reader/draft'])
      expect((await request(path)).status).toBe(401);
    for (const path of [editor, editor + '/files', reader, reader + '/files/print.jpg']) {
      for (const method of ['POST', 'PUT', 'DELETE', 'PATCH'])
        expect((await request(path, { method })).status).toBe(401);
    }
    expect((await owner(reader, { method: 'PUT' })).status).toBe(404);
    expect((await owner('/api/wijngaards-reader/draft')).status).toBe(404);
  });

  it('keeps files in separate families even for identical filenames', async () => {
    install(family, reading, files);
    const { q } = await import('./db');
    q.run("INSERT INTO wijngaards_public_files (id, data) VALUES ('unlisted.jpg', ?)", jpeg);
    expect((await request(reader + '/files/unlisted.jpg')).status).toBe(404);
    for (const url of [reader, editor]) {
      const file = await owner(url + '/files/print.jpg');
      expect(file.headers.get('content-type')).toBe('image/jpeg');
      expect(file.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(jpeg);
      expect((await owner(url + '/files/other.jpg')).status).toBe(404);
    }
    const original = await request('/api/family-reader/public/files/print.jpg');
    expect([...new Uint8Array(await original.arrayBuffer())]).toEqual([9]);
    const wrongFile = readFamily({ ...family, artifacts: [{ id: 'doc', image: 'other.jpg' }] });
    expect((await save(1, wrongFile)).status).toBe(400);
    const embedded = readFamily({ ...family, artifacts: [{ id: 'doc', image: 'data:image/jpeg;base64,QQ==' }] });
    expect((await save(1, embedded)).status).toBe(400);
  });

  it('never republishes an edit, replaced picture or reading guide, even on restart', async () => {
    install(family, reading, files);
    const upload = (type: string, body: Uint8Array<ArrayBuffer>) => owner(editor + '/files', {
      method: 'POST', headers: { 'content-type': type }, body,
    });
    expect((await upload('image/svg+xml', jpeg)).status).toBe(415);
    expect((await upload('image/jpeg', new Uint8Array())).status).toBe(413);
    expect((await upload('image/jpeg', new Uint8Array(8 * 1024 * 1024 + 1))).status).toBe(413);
    const { id } = await (await upload('image/jpeg', jpeg)).json();
    expect((await request(editor + '/files/' + id)).status).toBe(401);
    expect((await owner(editor + '/files/' + id)).status).toBe(200);
    const draft = readFamily({ ...family, title: 'Private edit', artifacts: [{ id: 'doc', image: id }] });
    const updated = { rev: 2, family: draft, reading };
    expect(await (await save(1, draft)).json()).toEqual(updated);
    expect((await save(1, family)).status).toBe(409);
    expect((await save(2, { invalid: true })).status).toBe(400);
    expect(install({ ...family, title: 'Replacement' }, {}, files)).toBe(false);
    expect(await (await owner(editor)).json()).toEqual(updated);
    expect(await (await request(reader + '?rev=2')).json()).toEqual({ family, reading });
    expect((await request(reader + '/files/print.jpg')).status).toBe(200);
    expect((await request(reader + '/files/' + id)).status).toBe(404);
    expect((await owner('/api/family/files/' + id)).status).toBe(404);
  });

  it('retains the independent edition after the first private revision expires', async () => {
    install(family, reading, files);
    for (let rev = 1; rev <= 50; rev++)
      expect((await save(rev, { ...family, title: 'Private draft ' + rev, artifacts: [] })).status).toBe(200);
    const { q } = await import('./db');
    expect(q.get('SELECT MIN(rev) AS first, MAX(rev) AS last FROM wijngaards')).toEqual({ first: 2, last: 51 });
    expect(await (await request(reader)).json()).toEqual({ family, reading });
    expect((await request(reader + '/files/print.jpg')).status).toBe(200);
  });
});

describe('Wijngaards publication', () => {
  const guide = '<!DOCTYPE html><title>Research</title><script>void 0</script>';
  const book = Buffer.from('%PDF-1.7\n%%EOF');
  const changes = {
    people: [{ ...family.people[0]!, story: 'Revised' }], events: [], artifacts: [], chapters: [],
  };
  const publish = () => ({ changes, reading: {}, guide, book: book.toString('base64') });
  const doc = '/wijngaards/public/';

  it('updates both identical editions once and serves the two public documents only', async () => {
    const { applyWijngaardsEdition } = await import('./wijngaards-edition');
    expect(applyWijngaardsEdition(publish)).toBe(false);
    install(family, reading, files);
    expect(applyWijngaardsEdition(publish)).toBe(true);
    expect(applyWijngaardsEdition(() => { throw new Error('Already installed'); })).toBe(false);
    const revised = { family: { ...family, people: changes.people }, reading: {} };
    expect(await (await request(reader)).json()).toEqual(revised);
    expect(await (await owner(editor)).json()).toEqual({ rev: 2, ...revised });
    const page = await request(doc + 'nicole');
    expect(await page.text()).toBe(guide);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'sha256-");
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    const pdf = await request(doc + 'book.pdf');
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('x-robots-tag')).toContain('noindex');
    expect(Buffer.from(await pdf.arrayBuffer())).toEqual(book);
    expect((await request(doc + 'nicole', { method: 'PUT' })).ok).toBe(false);
    expect((await request(reader + '/files/book.pdf')).status).toBe(404);
  });

  it('requires the preceding edition and advances matching data and documents together', async () => {
    const { applyWijngaardsEdition } = await import('./wijngaards-edition');
    install(family, reading, files);
    expect(applyWijngaardsEdition(publish, 2)).toBe(false);
    expect(applyWijngaardsEdition(publish)).toBe(true);
    const next = { ...changes.people[0]!, story: 'Versailles' };
    const newGuide = guide.replace('Research', 'Versailles');
    expect(() => applyWijngaardsEdition(() => ({ ...publish(), book: '' }), 2)).toThrow();
    expect(await (await request(doc + 'nicole')).text()).toBe(guide);
    expect(applyWijngaardsEdition((base, revision) => {
      expect(revision).toBe(2);
      expect(base.people).toEqual(changes.people);
      return { ...publish(), changes: { ...changes, people: [next] }, guide: newGuide };
    }, 2)).toBe(true);
    const updated = { family: { ...family, people: [next] }, reading: {} };
    expect(await (await request(reader)).json()).toEqual(updated);
    expect(await (await owner(editor)).json()).toEqual({ rev: 3, ...updated });
    expect(await (await request(doc + 'nicole')).text()).toBe(newGuide);
    const place = { id: 're', name: 'Sainte-Marie-de-Ré', region: 'France', lat: 46.15, lng: -1.31 };
    const event = { id: 'wedding', title: 'Wedding', text: '', date: '1920', personIds: [next.id],
      artifactIds: [], placeId: place.id, story: true };
    expect(applyWijngaardsEdition(() => ({ ...publish(), changes: {
      ...changes, people: [], places: [place], events: [event],
    } }), 3)).toBe(true);
    const third = { family: { ...updated.family, places: [...family.places, place], events: [event] }, reading: {} };
    expect(await (await request(reader)).json()).toEqual(third);
    expect(await (await owner(editor)).json()).toEqual({ rev: 4, ...third });
    for (const i of [1, 2, 3]) expect(applyWijngaardsEdition(publish, i)).toBe(false);
  });

  it('preserves a newer private draft across subsequent publications', async () => {
    const { applyWijngaardsEdition } = await import('./wijngaards-edition');
    install(family, reading, files);
    applyWijngaardsEdition(publish);
    const draft = { ...family, title: 'Unpublished notes' };
    expect((await save(2, draft)).ok).toBe(true);
    expect(applyWijngaardsEdition(publish, 2)).toBe(true);
    expect(await (await owner(editor)).json()).toEqual({ rev: 3, family: draft, reading: {} });
    expect((await (await request(reader)).json()).family.title).toBe(family.title);
  });

  it('leaves a modified editor alone and never includes it in the public update', async () => {
    const { applyWijngaardsEdition } = await import('./wijngaards-edition');
    install(family, reading, files);
    const draft = { ...family, title: 'Private', people: [{ ...family.people[0]!, notes: 'Owner only' }] };
    expect((await save(1, draft)).ok).toBe(true);
    expect(applyWijngaardsEdition(base => {
      expect(base).toEqual(family);
      return publish();
    })).toBe(true);
    expect(await (await owner(editor)).json()).toMatchObject({ rev: 2, family: draft });
    expect(await (await request(reader)).json()).toEqual({ family: { ...family, people: changes.people }, reading: {} });
    expect((await request(editor)).status).toBe(401);
  });

  it('rejects broken or mismatched updates without partially publishing', async () => {
    const { applyWijngaardsEdition } = await import('./wijngaards-edition');
    install(family, reading, files);
    expect(() => applyWijngaardsEdition(() => { throw new Error('Wrong base'); })).toThrow();
    expect(() => applyWijngaardsEdition(() => ({ ...publish(), book: '' }))).toThrow();
    const { db } = await import('./db');
    db.exec("CREATE TEMP TRIGGER fail_document BEFORE INSERT ON wijngaards_public_documents BEGIN SELECT RAISE(ABORT,'disk error'); END;");
    try {
      expect(() => applyWijngaardsEdition(publish)).toThrow('disk error');
    } finally {
      db.exec('DROP TRIGGER fail_document');
    }
    expect(await (await owner(editor)).json()).toEqual({ rev: 1, family, reading });
    expect(await (await request(reader)).json()).toEqual({ family, reading });
    expect((await request(doc + 'nicole')).status).toBe(404);
    expect((await request(doc + 'book.pdf')).status).toBe(404);
  });
});
