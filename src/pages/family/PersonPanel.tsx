import { useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ChevronRight, ExternalLink, FileText, Network, Pencil, Plus, Route, X } from 'lucide-react';
import { ancestorName, byDate, lifespan, pathsToRoot, relationship, relatives, showDate, type Person, type Standing } from '../../../shared/family';
import { allEvents, ArtifactFace, Avatar, useFamily } from './context';

const STANDING: Record<Standing, string | null> = {
  sourced: null,
  family: 'Family account',
  likely: 'Possible match. The identification is still uncertain.',
  unknown: 'Name unknown',
};

/** A panel floating beside the view, or a sheet over the lower part of a phone. */
export function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const h = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[role=dialog]') && close.current();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <aside ref={ref} tabIndex={-1} aria-label={label} className="panel animate-sheet-up md:animate-sheet-right absolute inset-x-0 bottom-0 z-40 flex h-[72dvh] flex-col overflow-hidden rounded-t-3xl outline-none md:inset-y-3 md:right-3 md:left-auto md:h-auto md:w-[400px] md:rounded-3xl">
      {children}
    </aside>
  );
}
export const roundButton = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-2 hover:bg-surface-3 hover:text-ink';

function Row({ person: p, note }: { person: Person; note?: string }) {
  const { family, openPerson } = useFamily();
  return (
    <button type="button" onClick={() => openPerson(p.id)} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-2">
      <Avatar person={p} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
        <span className="block truncate text-[12px] text-muted">{[note ?? relationship(family, p), lifespan(p)].filter(Boolean).join(' · ')}</span>
      </span>
      <ChevronRight className="h-4 w-4 text-muted" />
    </button>
  );
}
const Heading = ({ children, action }: { children: ReactNode; action?: ReactNode }) => (
  <div className="mt-7 mb-2.5 flex items-center justify-between first:mt-0">
    <h3 className="serif text-[19px]">{children}</h3>
    {action}
  </div>
);

export function PersonPanel({ person: p }: { person: Person }) {
  const { family, openPerson, openArtifact, showInTree, edit, readOnly } = useFamily();
  const [tab, setTab] = useState<'story' | 'family' | 'sources' | 'notes'>('story');
  const [pathOpen, setPathOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setTab('story');
    setPathOpen(false);
    setScrolled(false);
    body.current?.scrollTo(0, 0);
  }, [p.id]);

  const events = allEvents(family).filter((e) => e.personIds.includes(p.id)).sort((a, b) => byDate(a.date, b.date));
  const artifacts = family.artifacts.filter((a) => a.personIds.includes(p.id));
  const kin = relatives(family, p);
  const paths = pathsToRoot(family, p.id);
  const root = family.people.find((x) => x.id === family.rootId)!;
  const standing = STANDING[p.standing];
  const places = new Map(family.places.map((x) => [x.id, x]));
  const inTree = paths.length > 0;

  return (
    <SidePanel label={p.name} onClose={() => openPerson(null)}>
      <header className="flex h-14 shrink-0 items-center gap-2 px-4">
        <div className={clsx('flex min-w-0 flex-1 items-center gap-2.5 transition-opacity', !scrolled && 'pointer-events-none opacity-0')} aria-hidden={!scrolled}>
          <Avatar person={p} size={28} />
          <span className="serif truncate text-[17px]">{p.name}</span>
        </div>
        <button type="button" className={roundButton} aria-label="Close" onClick={() => openPerson(null)}><X className="h-4 w-4" /></button>
      </header>
      <div ref={body} className="flex-1 overflow-y-auto overscroll-contain px-5 pb-10" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 60)}>
        <div className="flex items-center gap-4">
          <Avatar person={p} size={68} />
          <div className="min-w-0">
            <h2 className="serif text-[25px] leading-7">{p.name}</h2>
            <p className="mt-1 text-[12.5px] text-muted">{[relationship(family, p), lifespan(p)].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div className={readOnly ? "mt-5 grid" : "mt-5 grid grid-cols-2 gap-2"}>
          <button type="button" disabled={!inTree} onClick={() => showInTree(p.id)} className="flex h-9 items-center justify-center gap-2 rounded-full bg-inverse text-[12.5px] font-medium text-inverse-ink hover:opacity-90 disabled:opacity-40"><Network className="h-4 w-4" />Find in tree</button>
          {!readOnly && <button type="button" onClick={() => edit({ kind: 'person', id: p.id })} className="flex h-9 items-center justify-center gap-2 rounded-full bg-surface-2 text-[12.5px] font-medium hover:bg-surface-3"><Pencil className="h-3.5 w-3.5" />Edit</button>}
        </div>
        <div className="sticky top-0 z-10 -mx-1 mt-4 bg-[#fbfbf8] px-1 py-1.5">
          <div role="tablist" aria-label="Profile sections" className="grid grid-cols-4 rounded-full bg-surface-2 p-0.5">
            {(['story', 'family', 'sources', 'notes'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={clsx('h-8 rounded-full text-[12.5px] capitalize', tab === t ? 'bg-white font-medium shadow-sm' : 'text-ink-2 hover:text-ink')}>{t === 'story' ? 'Biography' : t}</button>
            ))}
          </div>
        </div>
        <div className="mt-3">
          {tab === 'story' && (
            <>
              {inTree && p.id !== root.id && (
                <div className="rounded-xl bg-[#efeee0] text-[12.5px]">
                  <button type="button" aria-expanded={pathOpen} onClick={() => setPathOpen((o) => !o)} className="flex h-10 w-full items-center gap-2 px-3 text-left">
                    <Route className="h-4 w-4 text-muted" />
                    <span className="flex-1">{paths.length === 1 ? 'Relationship' : `${paths.length} lines of descent`} to {readOnly ? 'the family' : root.name.split(' ')[0]}</span>
                    <ChevronRight className={clsx('h-4 w-4 text-muted transition-transform', pathOpen && 'rotate-90')} />
                  </button>
                  {pathOpen && paths.map((line, i) => (
                    <ol key={i} className="border-t border-[#dfddc9] px-3 py-2.5">
                      {line.map((x, j) => (
                        <li key={x.id} className="flex items-baseline gap-2 py-0.5">
                          <span className="w-36 shrink-0 text-muted">{x.id === root.id ? (readOnly ? 'Family' : 'You') : ancestorName(line.length - 1 - j, x.sex)}</span>
                          <button type="button" className="text-left hover:underline" onClick={() => openPerson(x.id)}>{x.name}</button>
                        </li>
                      ))}
                    </ol>
                  ))}
                </div>
              )}
              {standing && <p className="mt-3 text-[12.5px] font-medium text-[#7a5230]">{standing}</p>}
              {p.story && <div className="mt-3 space-y-3 text-[13.5px] leading-[21px] text-ink-2">{p.story.split(/\n\n+/).map((t, i) => <p key={i}>{t}</p>)}</div>}
              {artifacts.length > 0 && (
                <>
                  <Heading>Records and photographs</Heading>
                  <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-3 scrollbar-none">
                    {artifacts.map((a) => (
                      <button key={a.id} type="button" onClick={() => openArtifact(a.id)} aria-label={a.title} className="h-28 shrink-0 overflow-hidden rounded-xl">
                        <ArtifactFace artifact={a} className={a.image ? 'h-28 w-auto rounded-xl object-cover' : 'h-28 w-36 rounded-xl'} />
                      </button>
                    ))}
                  </div>
                </>
              )}
              <Heading action={!readOnly && <button type="button" className={roundButton} aria-label="Add an event" onClick={() => edit({ kind: 'event', id: null, personId: p.id })}><Plus className="h-4 w-4" /></button>}>Timeline</Heading>
              {events.length === 0 && <p className="text-[13px] text-muted">No events recorded.</p>}
              <ol className="ml-1 border-l border-line-strong">
                {events.map((e) => (
                  <li key={e.id} className="relative pb-5 pl-4 last:pb-0">
                    <span className="absolute top-1.5 -left-[4.5px] h-2 w-2 rounded-full border border-line-strong bg-[#fbfbf8]" />
                    <div className="text-[12px] text-muted">{[showDate(e.date) || 'Date unknown', e.placeId && places.get(e.placeId)?.name].filter(Boolean).join(' · ')}</div>
                    <div className="mt-0.5 flex items-start gap-2 text-[13.5px] font-medium">
                      <span className="flex-1">{e.title}</span>
                      {!readOnly && !e.id.includes(':') && <button type="button" aria-label={`Edit ${e.title}`} className="text-muted hover:text-ink" onClick={() => edit({ kind: 'event', id: e.id })}><Pencil className="h-3.5 w-3.5" /></button>}
                    </div>
                    {e.text && <p className="mt-1 text-[13px] leading-5 text-ink-2">{e.text}</p>}
                    {e.artifactIds.map((id) => {
                      const a = family.artifacts.find((x) => x.id === id);
                      return a && <button key={id} type="button" onClick={() => openArtifact(id)} className="mt-1.5 flex items-center gap-1.5 text-left text-[12.5px] text-ink-2 hover:underline"><FileText className="h-3.5 w-3.5 shrink-0" />{a.title}</button>;
                    })}
                  </li>
                ))}
              </ol>
            </>
          )}
          {tab === 'family' && (
            <>
              {!readOnly && (['fatherId', 'motherId'] as const).some((k) => !p[k]) || kin.parents.length ? <Heading>Parents</Heading> : null}
              {kin.parents.map((x) => <Row key={x.id} person={x} note={x.id === p.fatherId ? 'Father' : 'Mother'} />)}
              {!readOnly && (['fatherId', 'motherId'] as const).filter((k) => !p[k]).map((k) => (
                <button key={k} type="button" onClick={() => edit({ kind: 'person', id: null, child: { id: p.id, as: k } })} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 text-[13px] text-ink-2 hover:bg-surface-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-line-strong"><Plus className="h-4 w-4" /></span>Add {k === 'fatherId' ? 'father' : 'mother'}
                </button>
              ))}
              {kin.partners.length > 0 && <><Heading>Partners</Heading>{kin.partners.map((x) => <Row key={x.id} person={x} />)}</>}
              {kin.children.length > 0 && <><Heading>Children</Heading>{kin.children.map((x) => <Row key={x.id} person={x} />)}</>}
              {kin.siblings.length > 0 && <><Heading>Siblings</Heading>{kin.siblings.map((x) => <Row key={x.id} person={x} />)}</>}
            </>
          )}
          {tab === 'sources' && (p.sources.length ? (
            <ul className="divide-y divide-line">
              {p.sources.map((s, i) => (
                <li key={i} className="py-3 text-[13px]">
                  {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-start gap-1.5 font-medium underline decoration-line-strong underline-offset-3 hover:decoration-ink">{s.title}<ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" /></a> : <span className="font-medium">{s.title}</span>}
                  {s.note && <p className="mt-1 leading-5 text-ink-2">{s.note}</p>}
                </li>
              ))}
            </ul>
          ) : <p className="text-[13px] text-muted">{readOnly ? 'No sources listed.' : 'Choose Edit to add a source.'}</p>)}
          {tab === 'notes' && (p.notes ? <div className="space-y-3 text-[13.5px] leading-[21px] whitespace-pre-line text-ink-2">{p.notes}</div> : <p className="text-[13px] text-muted">{readOnly ? 'No notes recorded.' : 'Choose Edit to add a note.'}</p>)}
        </div>
      </div>
    </SidePanel>
  );
}

