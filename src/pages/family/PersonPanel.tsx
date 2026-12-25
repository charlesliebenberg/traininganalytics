import { useEffect, useRef, useState, type ReactNode } from 'react';
import {chartOf} from './wijngaards';
import clsx from 'clsx';
import {Link} from 'react-router-dom';
import { ChevronRight, ExternalLink, FileText, Network, Pencil, Plus, Route, X } from 'lucide-react';
import { ancestorName, byDate, lifespan, pathsToRoot, wijngaardsRelationship, relatives, showDate, type Person, type Standing } from '../../../shared/family';
import { allEvents, ArtifactFace, Avatar, useFamily } from './context';

const STANDING: Record<Standing, string | null> = {
  sourced: null,
  family: 'Family account',
  likely: 'Provisional relationship',
  unknown: 'Relationship still unknown',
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
  const { connection, openPerson, charts } = useFamily();
  const { label } = connection(p);
  return (
    <button type="button" onClick={() => openPerson(p.id)} className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-surface-2">
      <Avatar person={p} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
        <span className="block text-[12px] text-muted">{[note, label !== note && (!charts || note === undefined) && label, lifespan(p)].filter(Boolean).join(' · ')}</span>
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
  const { family, connection, relationshipHeading, charts, base, openPerson, openArtifact, showInTree, edit, readOnly } = useFamily();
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
  const mentions = family.chapters.filter(c=>charts && (c.body.includes('[['+p.id+'|') || c.body.includes('[['+p.id+']]')));
  const provisionalChild = (x:Person) => x.standing==='likely' || p.standing==='likely' && (x.id==='garde-f' || x.id==='garde-m') || ['carel','agatha'].includes(p.id) && x.id!=='zuilenbaby';
  const artifacts = family.artifacts.filter((a) => a.personIds.includes(p.id));
  const kin = relatives(family, p, !!charts);
  const chart = charts && chartOf(charts,p.id,family.rootId);
  const ownTree = chart?.tree ?? family;
  const { label: localRelationship, path } = connection(p);
  const label = localRelationship === 'Family records' && chart ? wijngaardsRelationship(ownTree,p) : localRelationship;
  const direct = pathsToRoot(ownTree, p.id).sort((a, b) => a.length - b.length);
  const paths = direct.length ? direct : path.length ? [path] : [];
  const tentative = paths.length > 0 && paths.every(path=>path.some(a=>a.id!==ownTree.rootId && a.standing==='likely'));
  const published = p.sources.length > 0 && p.sources.every(s=>s.url?.includes('geneanet.org') || s.url?.includes('genealogieonline.nl'));
  const root = family.people.find((x) => x.id === ownTree.rootId)!;
  const standing = !charts && p.standing==='likely'?'Possible match. The identification is still uncertain.':!charts && p.standing==='unknown'?'Name unknown':STANDING[p.standing];
  const places = new Map(family.places.map((x) => [x.id, x]));
  const inTree = direct.length > 0;
  const nicoleLine = charts?.some(c=>c.id==='nicole') &&
    (p.id==='garde-f' || p.id==='garde-m' || p.fatherId==='garde-f' || p.motherId==='garde-m');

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
            <p className="mt-1 text-[12.5px] text-muted">{[label, lifespan(p)].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        {chart && chart.id !== 'leontine' && (chart.id === family.rootId || localRelationship === 'Family records') && <p className="mt-3 text-sm text-[#7a5230]">This chart starts with {chart.label.split(' · ')[0]}.</p>}
        {(!readOnly || inTree || !charts) && <div className={readOnly ? "mt-5 grid" : "mt-5 grid grid-cols-2 gap-2"}>
          <button type="button" disabled={!inTree} onClick={() => showInTree(p.id)} className="flex h-9 items-center justify-center gap-2 rounded-full bg-inverse text-[12.5px] font-medium text-inverse-ink hover:opacity-90 disabled:opacity-40"><Network className="h-4 w-4" />{chart && chart.id !== family.rootId ? 'Open ' + chart.title : 'Find in tree'}</button>
          {!readOnly && <button type="button" onClick={() => edit({ kind: 'person', id: p.id })} className="flex h-9 items-center justify-center gap-2 rounded-full bg-surface-2 text-[12.5px] font-medium hover:bg-surface-3"><Pencil className="h-3.5 w-3.5" />Edit</button>}
        </div>}
        {nicoleLine && family.rootId !== 'nicole' &&
          <Link className="mt-3 block rounded-xl border border-line-strong p-3 hover:bg-surface-2" to={base+'?branch=nicole'}>
            <span className="flex items-center justify-between text-sm font-medium text-accent">Explore Nicole’s family <ChevronRight size={16}/></span>
            <span className="mt-1 block text-xs leading-5 text-ink-2">Parents, earlier generations, siblings and descendants</span>
          </Link>}
        {charts && (p.id==='nicole' || p.id==='garde-f' || p.id.startsWith('ga-') || p.id.startsWith('il-')) && family.artifacts.some(a=>a.id==='naomi-account') &&
          <Link className="mt-3 flex items-center justify-between rounded-xl border border-line-strong p-3 text-sm font-medium text-accent hover:bg-surface-2" to={base+'/groups?line=garb'}>
            Arnold’s family and Israel <ChevronRight size={16}/>
          </Link>}
        {p.id !== root.id && (!charts || inTree) && (
          <div className="mt-4 rounded-xl bg-[#efeee0] text-[12.5px]">
            {paths.length ? (
              <button type="button" aria-expanded={pathOpen} onClick={() => setPathOpen((o) => !o)} className="flex min-h-10 w-full items-center gap-2 px-3 py-2 text-left">
                <Route className="h-4 w-4 shrink-0" />
                <span className="flex-1">
                  {charts ? 'Relationship to ' + root.name.split(' ')[0] : relationshipHeading}
                  {paths.length > 1 && <span className="block text-xs text-muted">{paths.length} lines of descent</span>}
                </span>
                <ChevronRight className={clsx('h-4 w-4 shrink-0 transition-transform', pathOpen && 'rotate-90')} />
              </button>
            ) : (
              <p className="px-3 py-2">{relationshipHeading} · No recorded link</p>
            )}
            {pathOpen && paths.map((line, i) => (
              <ol key={i} className="border-t border-[#dfddc9] px-3 py-2.5">
                {line.map((x, j) => (
                  <li key={x.id} className="flex items-baseline gap-2 py-0.5">
                    <span className="w-[43%] shrink-0 text-muted">
                      {x.id === root.id ? (charts ? root.name.split(' ')[0] : 'Tree centre') : inTree ? ancestorName(line.length - 1 - j, x.sex) : connection(x).label}
                    </span>
                    <button type="button" className="min-w-0 break-words text-left hover:underline" onClick={() => openPerson(x.id)}>{x.name}</button>
                  </li>
                ))}
              </ol>
            ))}
          </div>
        )}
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
              {tentative && p.standing!=='likely' && <p className="mt-3 text-sm text-[#7a5230]">This line passes through a provisional relationship.{charts && paths.every(path=>path.some(a=>a.id!==ownTree.rootId && ['carel','agatha'].includes(a.id))) && ' The parents of Carel, born in 1943, are a probable match.'}</p>}
              {charts && published && <p className="mt-3 text-sm text-accent">Only published family trees are cited here. Check the original registers before relying on this link.</p>}
              {standing && <p className="mt-3 text-[12.5px] font-medium text-[#7a5230]">{standing}</p>}
              {p.story && <div className="mt-3 space-y-3 text-[13.5px] leading-[21px] text-ink-2">{p.story.split(/\n\n+/).map((t, i) => <p key={i}>{t}</p>)}</div>}
              {mentions.length>0 && <><Heading>In the family story</Heading>
                {mentions.map(c=><Link className="mb-2 block text-sm text-accent underline underline-offset-2" key={c.id} to={base+'/summary?chapter='+c.id}>{c.title}</Link>)}
              </>}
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
              {charts && kin.children.length>0 && <><Heading>Children</Heading>{kin.children.map(x=><Row key={x.id} person={x} note={provisionalChild(x)?"Possible child":""}/>)}</>}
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
              {kin.parents.map(x => {
                const uncertain = charts && ((x.standing === 'likely' && p.id !== 'zuilenbaby') ||
                  (p.standing === 'likely' && !['carel','jacqueline'].includes(p.id)));
                const role = x.id === p.fatherId ? 'Father' : 'Mother';
                return <Row key={x.id} person={x} note={uncertain ? 'Possible '+role.toLowerCase() : role} />;
              })}
              {!readOnly && (['fatherId', 'motherId'] as const).filter((k) => !p[k]).map((k) => (
                <button key={k} type="button" onClick={() => edit({ kind: 'person', id: null, child: { id: p.id, as: k } })} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 text-[13px] text-ink-2 hover:bg-surface-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-line-strong"><Plus className="h-4 w-4" /></span>Add {k === 'fatherId' ? 'father' : 'mother'}
                </button>
              ))}
              {kin.partners.length > 0 && <><Heading>Partners</Heading>{kin.partners.map(x =>
                <Row key={x.id} person={x} note={charts ? (['yann','cendrine'].includes(p.id) ? 'Former spouse' : 'Partner') : undefined} />)}</>}
              {kin.children.length > 0 && <><Heading>Children</Heading>{kin.children.map(x => {
                const role = provisionalChild(x) ? 'Possible child' : x.sex==='f' ? 'Daughter' : x.sex==='m' ? 'Son' : 'Child';
                return <Row key={x.id} person={x} note={charts ? role : undefined} />;
              })}</>}
              {kin.siblings.length > 0 && <><Heading>Siblings</Heading>{kin.siblings.map(x => {
                const uncertain = x.standing==='likely' || p.standing==='likely' || x.id==='zuilenbaby' || p.id==='zuilenbaby';
                const role = uncertain ? 'Possible sibling' : x.sex==='f' ? 'Sister' : x.sex==='m' ? 'Brother' : 'Sibling';
                return <Row key={x.id} person={x} note={charts ? role : undefined} />;
              })}</>}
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

