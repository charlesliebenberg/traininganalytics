import { describe, expect, it } from 'vitest';
import { familyForDisplay, familyRelationships, ancestorName, ancestorSlots, byDate, initials, lifespan, pathsToRoot, mergeFamily, readFamily, relationship, relatives, showDate } from './family';

// an invented family
const tree = () =>
  readFamily({
    title: 'The Examples',
    rootId: 'me',
    people: [
      { id: 'me', name: 'Ada Example', sex: 'f', fatherId: 'dad', motherId: 'mum' },
      { id: 'dad', name: 'Bob Example', sex: 'm', fatherId: 'gf' },
      { id: 'mum', name: 'Cat Sample', sex: 'f' },
      { id: 'gf', name: 'Dan Example', sex: 'm', born: '1901-02-03', died: 'c. 1980', motherId: 'ggm' },
      { id: 'ggm', name: 'Eve Pattern', sex: 'f' },
      { id: 'unc', name: 'Fred Example', sex: 'm', fatherId: 'gf' },
    ],
  });

describe('family tree', () => {
  it('numbers ancestors, and leaves a slot for the parent not yet known', () => {
    const s = ancestorSlots(tree(), 1);
    expect(s.get(1)!.person!.id).toBe('me');
    expect(s.get(4)!.person!.id).toBe('gf');
    expect(s.get(5)).toMatchObject({ person: null, childId: 'dad' });
    expect(s.get(9)!.person!.id).toBe('ggm');
    expect(s.has(6)).toBe(false);
    expect(ancestorSlots(tree(), 2).get(6)).toMatchObject({ person: null, childId: 'mum' });
  });
  it('preserves alternate names on the same person through a backup and import', () => {
    const f = tree();
    const p = f.people[0]!;
    expect(p).not.toHaveProperty('otherNames');
    const imported = readFamily({ ...f, people: [{ ...p, otherNames: [' Addie ', 'Ada Sample', 'Addie', null] }, ...f.people.slice(1)] });
    expect(imported.people[0]).toEqual({ ...p, otherNames: ['Addie', 'Ada Sample'] });
    expect(readFamily(JSON.parse(JSON.stringify(imported)))).toEqual(imported);
  });
  it('names relationships', () => {
    const f = tree();
    const rel = (id: string) => relationship(f, f.people.find((p) => p.id === id)!);
    expect(['me', 'mum', 'gf', 'ggm', 'unc'].map(rel)).toEqual(['You', 'Mother', 'Grandfather', 'Great-grandmother', 'Uncle']);
    expect(ancestorName(4, 'm')).toBe('2nd great-grandfather');
    expect(ancestorName(13, 'f')).toBe('11th great-grandmother');
    expect(pathsToRoot(f, 'ggm').map((l) => l.map((p) => p.id))).toEqual([['ggm', 'gf', 'dad', 'me']]);
    expect(relatives(f, f.people[1]!)).toMatchObject({ partners: [{ id: 'mum' }], children: [{ id: 'me' }], siblings: [{ id: 'unc' }] });
  });
  it('counts descendants from the selected root', () => {
    const f = tree();
    const child = f.people[0]!;
    expect(relationship({ ...f, rootId: 'gf' }, child)).toBe('Granddaughter');
    expect(relationship({ ...f, rootId: 'ggm' }, child)).toBe('Great-granddaughter');
  });
  it('shows dates as precisely as they are known', () => {
    expect(['1910-10-11', '1910-10', 'c. 1854', null].map(showDate)).toEqual(['11 Oct 1910', 'Oct 1910', 'c. 1854', '']);
    expect(lifespan({ born: '1901-02-03', died: 'c. 1980' })).toBe('1901 – c. 1980');
    expect([null, '1900-05-01', 'c. 1900', '1899'].sort(byDate)).toEqual(['1899', 'c. 1900', '1900-05-01', null]);
    expect(initials('Ada van der Example')).toBe('AE');
  });
  it('reads only what fits: broken links go, and only web links are links', () => {
    const f = readFamily({
      people: [{ id: 'a', name: 'A', born: 'long ago', fatherId: 'nobody', sources: [{ title: 'x', url: 'javascript:alert(1)' }] }],
      events: [{ id: 'e', title: 't', personIds: ['a', 'nobody'], placeId: 'nowhere' }],
      places: [{ id: 'p', name: 'Off the map', lat: 200, lng: 0 }],
    });
    expect(f.people[0]).toMatchObject({ born: null, fatherId: null, sources: [{ title: 'x', url: null }] });
    expect(f.events[0]).toMatchObject({ personIds: ['a'], placeId: null });
    expect(f.places).toEqual([]);
  });
  it('refuses what cannot be a family', () => {
    expect(() => readFamily({ hello: 1 })).toThrow('isn’t a family tree');
    expect(() => readFamily({ people: [{ id: 'a', name: 'A', fatherId: 'b' }, { id: 'b', name: 'B', fatherId: 'a' }] })).toThrow('own ancestor');
    expect(() => readFamily({ people: [{ id: 'a' }, { id: 'a' }] })).toThrow('used twice');
  });
  it('keeps marks that are on the picture, and comparisons with documents that are there', () => {
    const mark = { id: 'r', label: 'Seal', x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
    const f = readFamily({ people: [{ id: 'a', name: 'Ada' }], artifacts: [
      { id: 'one', title: 'One', regions: [mark, { ...mark, id: 'off', x: 0.9 }], compare: [{ artifactId: 'two', label: 'Same day', here: 'r' }, { artifactId: 'gone' }, { artifactId: 'one' }] },
      { id: 'two', title: 'Two' },
    ] });
    expect(f.artifacts[0]!.regions.map((r) => r.id)).toEqual(['r']);
    expect(f.artifacts[0]!.compare).toEqual([{ artifactId: 'two', label: 'Same day', here: 'r', there: null }]);
    expect(f.artifacts[1]).toMatchObject({ regions: [], compare: [], translation: '' });
  });

  it('takes in a newer copy without undoing what was changed here', () => {
    const at = (people: object[], artifacts: object[] = []) => readFamily({ title: 'T', people, artifacts });
    const base = at([{ id: 'a', name: 'A', story: 'old' }, { id: 'b', name: 'B' }, { id: 'gone', name: 'G' }], [{ id: 'd', title: 'D' }]);
    const mine = at([{ id: 'a', name: 'A renamed', story: 'old' }, { id: 'b', name: 'B' }, { id: 'own', name: 'Own' }], [{ id: 'd', title: 'D', image: 'stored' }]);
    const theirs = at([{ id: 'a', name: 'A', story: 'new', fatherId: 'c' }, { id: 'b', name: 'Bee' }, { id: 'c', name: 'C' }, { id: 'gone', name: 'G' }], [{ id: 'd', title: 'Dee', image: 'data:image/png;base64,AA' }]);
    const f = mergeFamily(mine, theirs, base);
    expect(f.people.map((p) => p.id)).toEqual(['a', 'b', 'c', 'own']);
    expect(f.people[0]).toMatchObject({ name: 'A renamed', story: 'new', fatherId: 'c' });
    expect(f.people[1]!.name).toBe('Bee');
    expect(f.artifacts[0]).toMatchObject({ title: 'Dee', image: 'stored' });
    // twice changes nothing more
    expect(mergeFamily(f, theirs, base)).toEqual(f);
    // without knowing what they had in common, only what's missing is filled in
    const plain = mergeFamily(mine, theirs, null);
    expect(plain.people[0]).toMatchObject({ name: 'A renamed', story: 'old', fatherId: 'c' });
    expect(plain.people.map((p) => p.id)).toEqual(['a', 'b', 'c', 'gone', 'own']);
  });
});

describe('named family centre', () => {
  it.each(['family-root', 'charles'])('keeps the saved %s record separate from the display name', (rootId) => {
    const name = rootId === 'charles' ? 'Charles Example Liebenberg' : 'Liebenberg & Roux';
    const original = readFamily({ title: 'The Liebenberg Family', rootId, people: [
      { id: rootId, name, motherId: 'mum' }, { id: 'mum', name: 'Example', sex: 'f' },
    ] });
    const display = familyForDisplay(original);
    expect(display.rootId).toBe(rootId);
    expect(ancestorSlots(display).get(1)?.person?.name).toBe('Charles Liebenberg');
    expect(relationship(original, original.people[0]!)).toBe('Tree centre');
    expect(pathsToRoot(display, 'mum')[0]!.at(-1)?.name).toBe('Charles Liebenberg');
    expect(original.people[0]!.name).toBe(name);
    expect(familyForDisplay(display)).toBe(display);
    const other = { ...original, title: 'Another family' };
    expect(familyForDisplay(other)).toBe(other);
  });

  it('distinguishes cousins, co-parents and missing connections', () => {
    const f = readFamily({ ...tree(), people: [
      ...tree().people,
      { id: 'cousin', name: 'Cousin', fatherId: 'unc', motherId: 'partner' },
      { id: 'partner', name: 'Co-parent' },
      { id: 'other', name: 'Unlinked' },
    ] });
    const connection = familyRelationships(f);
    const get = (id: string) => connection(f.people.find((p) => p.id === id)!);
    expect(get('cousin').label).toBe('1st cousin');
    expect(get('cousin').path.map((x) => x.id)).toEqual(['cousin', 'unc', 'gf', 'dad', 'me']);
    expect(get('partner').label).toBe('Family connection');
    expect(get('other')).toEqual({ label: 'Relationship unknown', path: [] });
  });

  it('uses the nearer generation for the label while keeping both lines of descent', () => {
    const f = tree();
    f.people.find((p) => p.id === 'mum')!.motherId = 'ggm';
    expect(pathsToRoot(f, 'ggm')).toHaveLength(2);
    expect(relationship(f, f.people.find((p) => p.id === 'ggm')!)).toBe('Grandmother');
  });
});
