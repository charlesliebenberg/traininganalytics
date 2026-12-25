/**
 * A family tree: people linked to their parents, what happened to them and where, the documents
 * that say so, and the story they make. The whole tree is one document, saved as a whole.
 * It belongs to the person who runs the app and is never part of its code.
 */
export type Sex = 'm' | 'f' | null;
/** How we know: told by the family, in a published source, a likely match, or not known yet. */
export type Standing = 'family' | 'sourced' | 'likely' | 'unknown';

export interface Source { title: string; url: string | null; note: string | null }
export interface Person {
  id: string;
  name: string;
  /** Other names used by relatives or in the records. */
  otherNames?: string[];
  sex: Sex;
  /** 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', with an optional 'c. ' in front */
  born: string | null;
  died: string | null;
  fatherId: string | null;
  motherId: string | null;
  standing: Standing;
  story: string;
  notes: string;
  sources: Source[];
}
export interface FamilyEvent {
  id: string;
  date: string | null;
  title: string;
  text: string;
  placeId: string | null;
  personIds: string[];
  artifactIds: string[];
  /** told on the timeline, rather than only listed among all events */
  story: boolean;
}
/** A part of a picture worth finding, as fractions of its width and height. */
export interface Region { id: string; label: string; note: string; x: number; y: number; w: number; h: number }
export interface Artifact {
  id: string;
  title: string;
  date: string | null;
  kind: string;
  description: string;
  /** what the document says, word for word */
  text: string;
  /** the same in English, if it's in another language */
  translation: string;
  source: Source | null;
  personIds: string[];
  /** a stored picture's id, or in an exported file the picture itself as a data: URL */
  image: string | null;
  regions: Region[];
  /** other documents to read beside this one, and why, with the marked part of each to look at */
  compare: { artifactId: string; label: string; here: string | null; there: string | null }[];
}
export interface Place { id: string; name: string; region: string; lat: number; lng: number }
/** Text in paragraphs; *italics*, and [[personId|words]] for a link to someone. */
export interface Chapter { id: string; line: string; year: string; title: string; body: string }
export interface Family {
  title: string;
  rootId: string | null;
  people: Person[];
  events: FamilyEvent[];
  artifacts: Artifact[];
  places: Place[];
  chapters: Chapter[];
}

export const emptyFamily = (): Family => ({ title: 'Family Tree', rootId: null, people: [], events: [], artifacts: [], places: [], chapters: [] });

const DATE = /^(c\. )?\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;
export const isDate = (s: string) => DATE.test(s);

/**
 * Reads a tree from outside (a file, a request), keeping what fits its shape: links to people,
 * places and documents that aren't there are dropped, and only web links are kept as links.
 * Throws, saying why, on something that isn't a family tree or whose people descend from themselves.
 */
export function readFamily(x: unknown): Family {
  const o = x as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !Array.isArray(o.people)) throw new Error('This isn’t a family tree file. Choose a JSON backup or update.');
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is Record<string, unknown> => !!i && typeof i === 'object') : []);
  const str = (v: unknown, max = 20_000) => (typeof v === 'string' ? v.slice(0, max) : '');
  const orNull = (v: unknown) => str(v).trim() || null;
  const date = (v: unknown) => (typeof v === 'string' && isDate(v) ? v : null);
  const url = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v.slice(0, 2000) : null);
  const source = (v: unknown): Source | null => {
    const s = v as Record<string, unknown> | null;
    return s && typeof s === 'object' && str(s.title) ? { title: str(s.title, 300), url: url(s.url), note: orNull(s.note) } : null;
  };
  const unique = <T extends { id: string }>(items: T[], what: string) => {
    const seen = new Set<string>();
    for (const i of items) {
      if (!i.id || seen.has(i.id)) throw new Error(`Every ${what} needs a unique ID.${i.id ? ` The ID “${i.id}” is used twice.` : ''}`);
      seen.add(i.id);
    }
    return items;
  };

  const people = unique(list(o.people).map((p): Person => ({
    id: str(p.id, 80),
    name: str(p.name, 200).trim() || 'Unknown',
    ...(Array.isArray(p.otherNames) && {
      otherNames: [...new Set(p.otherNames.map((name) => str(name, 200).trim()).filter(Boolean))],
    }),
    sex: p.sex === 'm' || p.sex === 'f' ? p.sex : null,
    born: date(p.born),
    died: date(p.died),
    fatherId: orNull(p.fatherId),
    motherId: orNull(p.motherId),
    standing: (['family', 'sourced', 'likely', 'unknown'] as const).find((s) => s === p.standing) ?? 'family',
    story: str(p.story),
    notes: str(p.notes),
    sources: (Array.isArray(p.sources) ? p.sources : []).map(source).filter((s): s is Source => !!s),
  })), 'person');
  const known = new Set(people.map((p) => p.id));
  for (const p of people) {
    if (p.fatherId && !known.has(p.fatherId)) p.fatherId = null;
    if (p.motherId && !known.has(p.motherId)) p.motherId = null;
  }
  const byId = new Map(people.map((p) => [p.id, p]));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) throw new Error(`${byId.get(id)!.name} can’t be their own ancestor.`);
    state.set(id, 1);
    const p = byId.get(id)!;
    if (p.fatherId) visit(p.fatherId);
    if (p.motherId) visit(p.motherId);
    state.set(id, 2);
  };
  for (const p of people) visit(p.id);

  const places = unique(list(o.places).map((p): Place => ({ id: str(p.id, 80), name: str(p.name, 200), region: str(p.region, 200), lat: Number(p.lat), lng: Number(p.lng) })), 'place')
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
  const placeIds = new Set(places.map((p) => p.id));
  const persons = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((i): i is string => known.has(i as string)))];
  const artifacts = unique(list(o.artifacts).map((a): Artifact => ({
    id: str(a.id, 80),
    title: str(a.title, 300) || 'Untitled',
    date: date(a.date),
    kind: str(a.kind, 80),
    description: str(a.description),
    text: str(a.text, 100_000),
    translation: str(a.translation, 100_000),
    source: source(a.source),
    personIds: persons(a.personIds),
    image: typeof a.image === 'string' && a.image ? a.image : null,
    regions: unique(list(a.regions).map((r) => ({ id: str(r.id, 80), label: str(r.label, 200), note: str(r.note, 2000), x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) }))
      .filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= 1.001 && r.y + r.h <= 1.001), 'marked part'),
    compare: list(a.compare).map((x) => ({ artifactId: str(x.artifactId, 80), label: str(x.label, 200), here: orNull(x.here), there: orNull(x.there) })),
  })), 'document');
  const artifactIds = new Set(artifacts.map((a) => a.id));
  for (const a of artifacts) a.compare = a.compare.filter((x) => x.artifactId !== a.id && artifactIds.has(x.artifactId));
  const events = unique(list(o.events).map((e): FamilyEvent => ({
    id: str(e.id, 80),
    date: date(e.date),
    title: str(e.title, 300),
    text: str(e.text),
    placeId: typeof e.placeId === 'string' && placeIds.has(e.placeId) ? e.placeId : null,
    personIds: persons(e.personIds),
    artifactIds: (Array.isArray(e.artifactIds) ? e.artifactIds : []).filter((i): i is string => artifactIds.has(i as string)),
    story: e.story === true,
  })), 'event');
  const chapters = unique(list(o.chapters).map((c): Chapter => ({ id: str(c.id, 80), line: str(c.line, 100), year: str(c.year, 40), title: str(c.title, 300), body: str(c.body, 100_000) })), 'chapter');
  const rootId = typeof o.rootId === 'string' && known.has(o.rootId) ? o.rootId : (people[0]?.id ?? null);
  return { title: str(o.title, 200) || 'Family Tree', rootId, people, events, artifacts, places, chapters };
}

/**
 * A newer copy of a tree, taken into the one here. Whatever was changed here since the two last
 * agreed (`base`) stays as it is here: a field edited, someone removed. Without a base, only
 * what's missing here is filled in. Pictures already here stay.
 */
export function mergeFamily(mine: Family, theirs: Family, base: Family | null): Family {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const blank = (v: unknown) => v === null || v === '' || (Array.isArray(v) && !v.length);
  const list = <T extends { id: string }>(here: T[], there: T[], before: T[]): T[] => {
    const mineById = new Map(here.map((i) => [i.id, i]));
    const baseById = new Map(before.map((i) => [i.id, i]));
    const out: T[] = [];
    for (const t of there) {
      const m = mineById.get(t.id);
      const b = baseById.get(t.id);
      if (!m) {
        if (!b) out.push(t); // in the base and not here: removed here
        continue;
      }
      const item = { ...m };
      for (const k of Object.keys(t) as (keyof T)[]) if (k === 'image' ? blank(m[k]) && !b : b ? same(m[k], b[k]) : blank(m[k])) item[k] = t[k];
      out.push(item);
    }
    const listed = new Set(there.map((i) => i.id));
    return [...out, ...here.filter((i) => !listed.has(i.id))];
  };
  return readFamily({
    title: base && mine.title === base.title ? theirs.title : mine.title,
    rootId: mine.rootId ?? theirs.rootId,
    people: list(mine.people, theirs.people, base?.people ?? []),
    events: list(mine.events, theirs.events, base?.events ?? []),
    artifacts: list(mine.artifacts, theirs.artifacts, base?.artifacts ?? []),
    places: list(mine.places, theirs.places, base?.places ?? []),
    chapters: list(mine.chapters, theirs.chapters, base?.chapters ?? []),
  });
}

// ---------- dates ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '1910-10-11' → '11 Oct 1910'; 'c. 1854' stays as it is. */
export function showDate(d: string | null): string {
  if (!d) return '';
  const about = d.startsWith('c. ') ? 'c. ' : '';
  const [y, m, day] = d.slice(about.length).split('-');
  return about + [day && String(Number(day)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
}
export const yearOf = (d: string | null): number | null => (d ? Number(d.replace('c. ', '').slice(0, 4)) : null);
/** Dates in order; one with only a year comes before the days in it, and no date comes last. */
export const byDate = (a: string | null, b: string | null) => (a ? a.replace('c. ', '') : '9999').localeCompare(b ? b.replace('c. ', '') : '9999');

const yearText = (d: string) => (d.startsWith('c. ') ? 'c. ' : '') + yearOf(d);
export function lifespan(p: Pick<Person, 'born' | 'died'>): string {
  if (p.born && p.died) return `${yearText(p.born)} – ${yearText(p.died)}`;
  if (p.born) return `Born ${yearText(p.born)}`;
  return p.died ? `Died ${yearText(p.died)}` : '';
}
export const initials = (name: string) => {
  const w = name.replace(/\(.*?\)/g, '').split(/\s+/).filter((s) => /^\p{Lu}/u.test(s));
  return w.length ? (w[0]![0]! + (w.length > 1 ? w[w.length - 1]![0]! : '')).toUpperCase() : '?';
};

// ---------- ancestors ----------
/**
 * One place in the chart of ancestors. `slot` counts as genealogists do: the root is 1, and a
 * person at n has their father at 2n and mother at 2n+1. A slot with no one in it is someone
 * who lived, and whose name isn't known yet.
 */
export interface Slot { slot: number; gen: number; person: Person | null; childId: string | null }

export const generationOf = (slot: number) => Math.floor(Math.log2(slot));

/**
 * Everyone the root descends from, by slot. An ancestor reached twice (cousins who married)
 * is in both slots. A missing parent has a slot when the other parent is known, or within the
 * first `gaps` generations: near enough that not knowing is worth showing.
 */
export function ancestorSlots(f: Family, gaps = 3): Map<number, Slot> {
  const byId = new Map(f.people.map((p) => [p.id, p]));
  const out = new Map<number, Slot>();
  const root = f.rootId ? byId.get(f.rootId) : undefined;
  if (!root) return out;
  const walk = (slot: number, person: Person | null, childId: string | null) => {
    const gen = generationOf(slot);
    out.set(slot, { slot, gen, person, childId });
    if (!person || gen >= 24) return;
    const father = person.fatherId ? byId.get(person.fatherId)! : null;
    const mother = person.motherId ? byId.get(person.motherId)! : null;
    if (father || mother || gen < gaps) {
      walk(slot * 2, father, person.id);
      walk(slot * 2 + 1, mother, person.id);
    }
  };
  walk(1, root, null);
  return out;
}

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
/** What someone `gen` generations up is: 'Mother', 'Grandfather', '2nd great-grandmother'. */
export function ancestorName(gen: number, sex: Sex): string {
  const base = sex === 'm' ? 'father' : sex === 'f' ? 'mother' : 'parent';
  if (gen <= 1) return base[0]!.toUpperCase() + base.slice(1);
  if (gen === 2) return `Grand${base}`;
  return gen === 3 ? `Great-grand${base}` : `${ordinal(gen - 2)} great-grand${base}`;
}

/** The people from an ancestor down to the root, by every line there is. */
export function pathsToRoot(f: Family, id: string): Person[][] {
  const slots = ancestorSlots(f, 0);
  const out: Person[][] = [];
  for (const s of slots.values()) {
    if (s.person?.id !== id) continue;
    const line: Person[] = [];
    for (let n = s.slot; n >= 1; n = Math.floor(n / 2)) line.push(slots.get(n)!.person!);
    out.push(line);
  }
  return out;
}

/** Keep the original record (including the owner's full name) intact for edits and backups. */
export function familyForDisplay(f: Family): Family {
  if (f.title !== 'The Liebenberg Family' || (f.rootId !== 'family-root' && f.rootId !== 'charles')) return f;
  const root = f.people.find((p) => p.id === f.rootId);
  if (!root || root.name === 'Charles Liebenberg') return f;
  if (root.name !== 'Liebenberg & Roux' && !/^Charles .+ Liebenberg$/.test(root.name)) return f;
  return { ...f, people: f.people.map((p) => p === root ? { ...p, name: 'Charles Liebenberg' } : p) };
}

export interface Connection {
  label: string;
  /** One short path from the person to the centre, including both endpoints. */
  path: Person[];
}

function collateralName(up: number, down: number, sex: Sex): string {
  const pick = (m: string, w: string, either: string) => sex === 'm' ? m : sex === 'f' ? w : either;
  if (up >= 2 && down >= 2) {
    const removed = Math.abs(up - down);
    const suffix = ['', ' once removed', ' twice removed'][removed] ?? ` ${removed} times removed`;
    return `${ordinal(Math.min(up, down) - 1)} cousin${suffix}`;
  }
  if (up === 1 && down === 1) return pick('Brother', 'Sister', 'Sibling');
  const base = up === 0 ? pick('son', 'daughter', 'child') :
    up === 1 ? pick('nephew', 'niece', 'niece or nephew') : pick('uncle', 'aunt', 'aunt or uncle');
  const greats = Math.max(up, down) - 3;
  const kin = up === 0 && down >= 2 ? 'grand' + base : base;
  if (greats < 0) return kin[0]!.toUpperCase() + kin.slice(1);
  return greats === 0 ? `Great-${kin}` : `${ordinal(greats + 1)} great-${kin}`;
}

/** Index once for the chart, search results and profiles. Prefer direct descent even when
 * a second branch provides a shortcut. Keep other connections separate from lines of descent. */
export function familyRelationships(f: Family) {
  const byId = new Map(f.people.map((p) => [p.id, p]));
  const root = f.rootId && byId.get(f.rootId);
  const connections = new Map<string, Connection>();
  const children = new Map<string, Person[]>();
  for (const p of f.people) {
    for (const parent of [p.fatherId, p.motherId]) {
      if (!parent) continue;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(p);
    }
  }

  // First follow parents only. Each person is visited in order of distance from the centre.
  const queue: Person[] = [];
  if (root) {
    queue.push(root);
    connections.set(root.id, { label: root.name === 'Charles Liebenberg' ? 'Tree centre' : 'You', path: [root] });
  }
  for (const p of queue) {
    const { path } = connections.get(p.id)!;
    for (const id of [p.fatherId, p.motherId]) {
      const parent = id && byId.get(id);
      if (!parent || connections.has(parent.id)) continue;
      connections.set(parent.id, { label: ancestorName(path.length, parent.sex), path: [parent, ...path] });
      queue.push(parent);
    }
  }

  // Step out from the direct line to siblings, aunts, uncles and cousins.
  const direct = new Set(connections.keys());
  const paths = queue.map((p) => {
    const { path } = connections.get(p.id)!;
    return { path, up: path.length - 1, down: 0 };
  });
  for (const { path, up, down } of paths) {
    for (const child of children.get(path[0]!.id) ?? []) {
      const prior = connections.get(child.id);
      if (direct.has(child.id) || (prior && prior.path.length <= path.length + 1)) continue;
      const next = [child, ...path];
      connections.set(child.id, { label: collateralName(up, down + 1, child.sex), path: next });
      paths.push({ path: next, up, down: down + 1 });
    }
  }

  // Co-parents and their relatives can be linked without assuming marriage or shared ancestry.
  for (const { path } of connections.values()) {
    const p = path[0]!;
    for (const x of [byId.get(p.fatherId ?? ''), byId.get(p.motherId ?? ''), ...(children.get(p.id) ?? [])]) {
      if (!x || connections.has(x.id)) continue;
      connections.set(x.id, { label: 'Family connection', path: [x, ...path] });
    }
  }
  return (p: Person): Connection => connections.get(p.id) ?? { label: 'Relationship unknown', path: [] };
}

export function relationship(f: Family, p: Person): string {
  return familyRelationships(familyForDisplay(f))(p).label;
}

export function wijngaardsRelationship(f: Family, p: Person): string {
  if (p.id === f.rootId) return 'Centre of the tree';
  const slots = [...ancestorSlots(f, 0).values()].filter((s) => s.person);
  const own = slots.find((s) => s.person!.id === p.id);
  if (own) return (pathsToRoot(f,p.id).every(path=>path.some(a=>a.id!==f.rootId && a.standing==='likely')) ? 'Possible ' + ancestorName(own.gen, p.sex).toLowerCase() : ancestorName(own.gen, p.sex));
  // a brother or sister of someone in the line
  const sibling = slots.find(({ person: a }) => (p.fatherId && p.fatherId === a!.fatherId) || (p.motherId && p.motherId === a!.motherId));
  if (!sibling) {
    // A parent's sibling is the common link for a first cousin. Use the same
    // test for a cousin of an earlier generation, such as a grandparent's cousin.
    for(const id of [p.fatherId, p.motherId]){
      const parent = id && f.people.find(x=>x.id===id);
      if(!parent) continue;
      const uncle = slots.find(({person:a,gen})=>gen>=1 && a!.id!==id &&
        ((parent.fatherId && parent.fatherId===a!.fatherId) || (parent.motherId && parent.motherId===a!.motherId)));
      if(!uncle)continue;
      const up=uncle.gen-1;
      const uncertain=p.standing==='likely'||parent.standing==='likely'||pathsToRoot(f,uncle.person!.id).every(path=>path.some(a=>a.id!==f.rootId && a.standing==='likely'));
      const level = up===0 ? '' : up===1 ? ' once removed' : up===2 ? ' twice removed' : ' '+up+' times removed';
      return (uncertain?'Possible first cousin':'First cousin')+level;
    }
    return p.standing === 'unknown' ? 'Relationship unknown' : 'Family records';
  }
  const pick = (m: string, w: string, either: string) => (p.sex === 'm' ? m : p.sex === 'f' ? w : either);
  const possible=p.standing==='likely'||pathsToRoot(f,sibling.person!.id).every(path=>path.some(a=>a.id!==f.rootId && a.standing==='likely'));
  if (sibling.gen === 0) return possible?'Possible '+pick('brother','sister','sibling'):pick('Brother', 'Sister', 'Sibling');
  const base = pick('uncle', 'aunt', 'aunt or uncle');
  if (sibling.gen === 1) return possible ? 'Possible '+base : base[0]!.toUpperCase() + base.slice(1);
  if(p.id==='zuilenbaby')return 'Possible relative';
  if(possible)
    return 'Possible ' + (sibling.gen === 2 ? 'great-' : ordinal(sibling.gen-1)+' great-') + base;
  return sibling.gen === 2 ? `Great-${base}` : `${ordinal(sibling.gen - 1)} great-${base}`;
}

export interface Relatives { parents: Person[]; partners: Person[]; children: Person[]; siblings: Person[] }
export function relatives(f: Family, p: Person, wijngaards = false): Relatives {
  const byId = new Map(f.people.map((x) => [x.id, x]));
  const children = f.people.filter((c) => c.fatherId === p.id || c.motherId === p.id).sort((a, b) => byDate(a.born, b.born));
  const partners = [...new Set(children.map((c) => (c.fatherId === p.id ? c.motherId : c.fatherId)).filter((i): i is string => !!i))].map((i) => byId.get(i)!);
  if (wijngaards) for (const pair of [['stephanie','amaury'],['michel','simone'],['julesc','fr-gros'],['agatha','carel'],['jacqueline','francois'],['lg-e','lg-w'],['wv-langen','lg-c'],['vb-gerrit','vb-maria'],['nl-august','vb-horst']]) {
    if (!pair.includes(p.id)) continue;
    const partner = byId.get(pair.find(v=>v!==p.id)!);
    if(partner && !partners.includes(partner)) partners.push(partner);
  }
  return {
    parents: [p.fatherId, p.motherId].filter((i): i is string => !!i).map((i) => byId.get(i)!),
    partners,
    children,
    siblings: f.people.filter((s) => s.id !== p.id && ((p.fatherId && s.fatherId === p.fatherId) || (p.motherId && s.motherId === p.motherId))),
  };
}
