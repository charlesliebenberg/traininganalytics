// One-time import of the previous public edition. The release pins the exact
// bytes. No personal data in Git, no user-supplied URL and no public write API.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { q } from './db';
import { installWijngaards } from './wijngaards';

const digest = 'e714cd05cca777ddca586491c26fc13d9ce3c38e42f8c9f63da34859edc7ff3d';
const url = 'https://wijngaards-family.cloudlesssmile32.chatgpt.site/edition-e714cd05cca777ddca586491c26fc13d9ce3c38e42f8c9f63da34859edc7ff3d.bin';

export async function transferEdition() {
  if (q.get('SELECT 1 FROM wijngaards_public') || q.get('SELECT 1 FROM wijngaards')) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000), redirect: 'error' });
  if (!response.ok) throw new Error('Edition download returned ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Unexpected public edition');
  const { family, reading, files } = JSON.parse(gunzipSync(bytes, { maxOutputLength: 16*1024*1024 }).toString());
  const pictures = new Map(Object.entries(files as Record<string, string>).map(([id,b64])=>[id,Buffer.from(b64,'base64')]));
  if (installWijngaards(family,reading,pictures)) console.info('Wijngaards edition installed');
}
