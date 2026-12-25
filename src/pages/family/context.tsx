import { createContext, useContext, type ReactNode } from 'react';
import clsx from 'clsx';
import { Maximize, Minus, Plus } from 'lucide-react';
import { initials, type Artifact, type Connection, type Family, type FamilyEvent, type Person } from '../../../shared/family';
import { apiUrl } from '../../lib/api';

export type Editing = { kind: 'person'; id: string | null; child?: { id: string; as: 'fatherId' | 'motherId' } } | { kind: 'event'; id: string | null; personId?: string } | { kind: 'artifact'; id: string | null; personId?: string };

export interface FamilyApp {
  readOnly: boolean;
  reading?: Record<string, {part: string; records: string[]; images: string[]; caption: string}>;
  charts?: ReturnType<typeof import('./wijngaards').createCharts>;
  base: string;
  endpoint: string;
  family: Family;
  storedFamily: Family;
  connection: (p: Person) => Connection;
  relationshipHeading: string;
  person: (id: string) => Person | undefined;
  openPerson: (id: string | null) => void;
  openArtifact: (id: string | null) => void;
  /** opens the tree on someone */
  showInTree: (id: string) => void;
  edit: (e: Editing | null) => void;
  /** changes the tree and saves it; false if it couldn't be saved (and says so) */
  change: (fn: (draft: Family) => void) => Promise<boolean>;
}
export const FamilyContext = createContext<FamilyApp | null>(null);
export function useFamily(): FamilyApp {
  const c = useContext(FamilyContext);
  if (!c) throw new Error('FamilyContext missing');
  return c;
}

export const pictureUrl = (id: string, endpoint = '/family') => apiUrl(`${endpoint}/files/${encodeURIComponent(id)}`);
const TINTS = ['#e3e4d6', '#dbe5de', '#dce3ea', '#ecdfdb', '#e9e2d1'];

/** Someone's portrait (a document of the kind "Portrait"), or their initials. */
export function Avatar({ person, size = 36, className }: { person: Person; size?: number; className?: string }) {
  const { family, endpoint } = useFamily();
  const portrait = family.artifacts.find((a) => a.kind.toLowerCase() === 'portrait' && a.image && a.personIds[0] === person.id);
  const tint = TINTS[[...person.id].reduce((s, c) => s + c.charCodeAt(0), 0) % TINTS.length];
  if (portrait) return <img src={pictureUrl(portrait.image!, endpoint)} alt="" className={clsx('shrink-0 rounded-full object-cover', className)} style={{ width: size, height: size }} />;
  return (
    <span aria-hidden className={clsx('serif flex shrink-0 items-center justify-center rounded-full text-ink-2 italic', className)} style={{ width: size, height: size, background: tint, fontSize: size * 0.38 }}>
      {person.standing === 'unknown' ? '?' : initials(person.name)}
    </span>
  );
}

/** What a document looks like: its picture, or its words set as a card. */
export function ArtifactFace({ artifact: a, className, large }: { artifact: Artifact; className?: string; large?: boolean }) {
  const { endpoint } = useFamily();
  if (a.image) return <img src={pictureUrl(a.image, endpoint)} alt={a.title} draggable={false} className={clsx('select-none', className)} />;
  return (
    <span className={clsx('paper serif block overflow-hidden text-left text-[#2b2a24]', large ? 'p-10 text-[19px] leading-8' : 'p-4 text-[12.5px] leading-[18px]', className)}>
      <span className={clsx('mb-2 block border-b border-[#d9d5c4] pb-1.5 font-sans tracking-wide text-[#726c57] uppercase', large ? 'text-[12px]' : 'text-[9px]')}>{a.source?.title ?? a.kind}</span>
      <span className="block whitespace-pre-wrap">{a.text || a.title}</span>
    </span>
  );
}

export function People({ ids }: { ids: string[] }) {
  const { person, openPerson } = useFamily();
  const people = ids.map(person).filter((p): p is Person => !!p);
  if (!people.length) return null;
  return (
    <div className="mt-3 flex items-center gap-2">
      <span className="flex shrink-0 -space-x-2">
        {people.slice(0, 3).map((p) => (
          <Avatar key={p.id} person={p} size={24} className="ring-2 ring-page" />
        ))}
      </span>
      <span className="text-[12px] text-ink-2">
        {people.map((p, i) => (
          <span key={p.id}>
            {i > 0 && (i === people.length - 1 ? ' and ' : ', ')}
            <button type="button" className="text-left hover:underline" onClick={() => openPerson(p.id)}>{p.name}</button>
          </span>
        ))}
      </span>
    </div>
  );
}

export function ZoomPill({ k, onZoom, onFit, className }: { k: number; onZoom: (f: number) => void; onFit: () => void; className?: string }) {
  const b = 'flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:bg-surface-2 hover:text-ink';
  return (
    <div className={clsx('flex gap-2', className)}>
      <div className="pill hidden items-center sm:flex">
        <button type="button" className={b} aria-label="Zoom out" onClick={() => onZoom(1 / 1.35)}><Minus className="h-4 w-4" /></button>
        <span className="tnum w-10 text-center text-[12px]">{Math.round(k * 100)}%</span>
        <button type="button" className={b} aria-label="Zoom in" onClick={() => onZoom(1.35)}><Plus className="h-4 w-4" /></button>
      </div>
      <button type="button" className={clsx('pill', b)} aria-label="Fit to screen" title="Fit to screen" onClick={onFit}><Maximize className="h-4 w-4" /></button>
    </div>
  );
}

/** The controls a view puts at the bottom right (above the tabs, on a phone). */
export function Controls({ children }: { children: ReactNode }) {
  return <div className="no-print absolute right-3 bottom-[calc(68px+env(safe-area-inset-bottom))] z-20 flex items-center gap-2 lg:right-5 lg:bottom-5">{children}</div>;
}

/** Everything that happened, with a birth or a death for anyone whose dates no event already tells. */
export function allEvents(f: Family): FamilyEvent[] {
  const out = [...f.events];
  for (const p of f.people)
    for (const [date, title] of [[p.born, 'Birth'], [p.died, 'Death']] as const)
      if (date && !f.events.some((e) => e.date === date && e.personIds.includes(p.id))) out.push({ id: `${p.id}:${title}`, date, title: `${title} of ${p.name}`, text: '', placeId: null, personIds: [p.id], artifactIds: [], story: false });
  return out;
}
