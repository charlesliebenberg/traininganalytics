import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'ta-family-')), 'test.db');
let app: Hono;
beforeAll(async () => {
  app = (await import('./family')).family;
});
const put = (rev: number, family: unknown) => app.request('/', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rev, family }) });

describe('the family tree API', () => {
  it('starts empty, saves, and refuses to overwrite a newer tree', async () => {
    expect(await (await app.request('/')).json()).toMatchObject({ rev: 0, family: { people: [] } });
    expect((await put(0, { people: [{ id: 'a', name: 'Ada' }] })).status).toBe(200);
    expect(await (await app.request('/')).json()).toMatchObject({ rev: 1, family: { rootId: 'a', people: [{ name: 'Ada' }] } });
    expect((await put(0, { people: [] })).status).toBe(409);
    expect((await put(1, { nope: true })).status).toBe(400);
    expect((await (await app.request('/')).json()).rev).toBe(1);
  });
  it('keeps pictures, and only pictures', async () => {
    const up = (type: string) => app.request('/files', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array([1, 2, 3]) });
    expect((await up('image/svg+xml')).status).toBe(415);
    const { id } = await (await up('image/png')).json();
    const got = await app.request(`/files/${id}`);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect([...new Uint8Array(await got.arrayBuffer())]).toEqual([1, 2, 3]);
    expect((await app.request('/files/none')).status).toBe(404);
  });
});
