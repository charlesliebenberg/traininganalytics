import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, NavLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import './family.css';
import { Activity, BookOpen, ChevronDown, Download, FileText, MapPin, Plus, Search, Upload, UserPlus, CalendarPlus } from 'lucide-react';
import { familyForDisplay, familyRelationships, lifespan, wijngaardsRelationship, showDate, type Family as FamilyData } from '../../../shared/family';
import { http, queryClient, useApi } from '../../lib/api';
import { isTyping } from '../../lib/hooks';
import { toast } from '../../lib/toast';
import { Menu, MenuItem, Spinner } from '../../components/ui';
import { Avatar, FamilyContext, useFamily, type Editing, type FamilyApp } from './context';
import { NicoleFamily } from './NicoleFamily';
import { Tree } from './Tree';
import { PersonPanel } from './PersonPanel';
import { Artifacts, Viewer } from './Artifacts';
import { Timeline } from './Timeline';
import { Summary, plain } from './Summary';
import { WijngaardsSummary } from './WijngaardsSummary';
import { WijngaardsKin } from './WijngaardsKin';
import { WijngaardsResource } from './WijngaardsResource';
import { aliases, chartOf, createCharts } from './wijngaards';
import { Editor } from './Editor';
import { exportTree, importTree } from './transfer';

const Places = lazy(() => import('./Places').then((m) => ({ default: m.Places })));
const VIEWS = ['tree', 'artifacts', 'timeline', 'places', 'summary'] as const;
const VIEW_LABELS = { tree: 'Tree', artifacts: 'Records', timeline: 'Timeline', places: 'Map', summary: 'Story' };
type Saved = { rev: number; family: FamilyData; reading?: FamilyApp['reading'] };

/**
 * The family tree: five views of one family (who, the documents, when, where, and the story), with
 * a person's panel beside whichever is open. The URL holds what's open, so Back closes it.
 */
export function Family({wijngaards=false, published=false}: {wijngaards?: boolean; published?: boolean}) {
  const { view = 'tree', share } = useParams();
  const readOnly = published || share !== undefined;
  const link = share && /^(public|[a-f0-9]{40})$/.test(share) ? share : 'invalid';
  const base = wijngaards ? (readOnly ? '/wijngaards/public' : '/wijngaards-editor') : readOnly ? `/liebenbergs/${link}` : '/family';
  const endpoint = wijngaards ? (readOnly ? '/wijngaards-reader/public' : '/wijngaards') : readOnly ? `/family-reader/${link}` : '/family';
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { data, error, refetch } = useApi<Saved>(endpoint, { staleTime: Infinity });
  const charts = useMemo(()=>wijngaards && data ? createCharts(data.family) : undefined, [wijngaards,data]);
  const chart = charts?.find(c=>c.id === params.get('branch')) ?? charts?.find(c=>c.id===data?.family.rootId);
  const branch = chart && chart.id!==data?.family.rootId ? chart.id : null;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [searching, setSearching] = useState(false);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const latest = useRef(data);
  latest.current = data;

  const open = useCallback((key: 'p' | 'a' | 'at', id: string | null) => setParams((q) => {
    const next = new URLSearchParams(q);
    // one thing open at a time: a person opened from a document takes its place
    for (const k of key === 'a' ? ['a'] : ['p', 'a', 'at']) next.delete(k);
    if (id) next.set(key, id);
    return next;
  }), [setParams]);
  const save = useCallback(async (next: FamilyData) => {
    if (readOnly) return false;
    try {
      const saved = await http<Saved>(endpoint, { method: 'PUT', json: { rev: latest.current?.rev ?? 0, family: next } });
      latest.current = saved;
      queryClient.setQueryData([endpoint], saved);
      return true;
    } catch (e) {
      toast((e as Error).message, 'error');
      return false;
    }
  }, [readOnly,endpoint]);
  const app = useMemo<FamilyApp | null>(() => {
    if (!data) return null;
    // Viewing another branch never changes the stored root.
    const family = chart?.tree ?? familyForDisplay(data.family);
    const byId = new Map(family.people.map((p) => [p.id, p]));
    return {
      readOnly, base, endpoint,
      family, storedFamily: data.family, charts, reading: data.reading,
      connection: charts ? (p) => ({ label: wijngaardsRelationship(family, p), path: [] }) : familyRelationships(family),
      relationshipHeading: family.rootId ? `Relationship to ${byId.get(family.rootId)!.name}` : '',
      person: (id) => byId.get(id),
      openPerson: (id) => open('p', id),
      openArtifact: (id) => open('a', id),
      showInTree: (id) => {
        const query = new URLSearchParams({p:id});
        const centre = charts && chartOf(charts,id,chart?.id);
        if(centre && centre.id!==data.family.rootId) query.set('branch',centre.id);
        nav(base+'?'+query);
        setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
      },
      edit: readOnly ? () => {} : setEditing,
      change: (fn) => {
        if (readOnly) return Promise.resolve(false);
        const draft = structuredClone(latest.current!.family);
        fn(draft);
        return save(draft);
      },
    };
  }, [data, open, nav, save, readOnly, base, endpoint, charts, chart]);

  useEffect(() => {
    document.title = data?.family.title ?? 'Family Tree';
    return () => void (document.title = 'Training Analytics');
  }, [data?.family.title]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !isTyping(e))) {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  if (!(wijngaards && view==='groups') && !VIEWS.includes(view as (typeof VIEWS)[number])) return <Navigate to={base} replace />;
  if (!app || !data)
    return (
      <div className="family flex h-full items-center justify-center">
        {error ? <div role="alert" className="text-center text-[13.5px]"><p>The family tree couldn’t load.</p><p>{(error as Error).message}</p><button type="button" className="mt-3 rounded-full bg-inverse px-4 py-2 text-inverse-ink" onClick={() => void refetch()}>Try again</button></div> : <Spinner />}
      </div>
    );

  const { family, storedFamily } = app;
  const empty = !family.people.length;
  const hasGarb = wijngaards && family.artifacts.some(a=>a.id==='naomi-account');
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setImporting(true);
    try {
      const next = await importTree(f, storedFamily, endpoint);
      if (JSON.stringify(next) === JSON.stringify(storedFamily)) return toast('The tree is already up to date.');
      if (!(await save(next))) return;
      nav(base);
      const added = next.people.length - family.people.length;
      if (!empty) toast(added > 0 ? `Added ${added} ${added === 1 ? 'person' : 'people'} to the tree.` : 'Family tree updated.');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };
  const person = params.get('p') ? app.person(params.get('p')!) : undefined;
  const artifact = family.artifacts.find((a) => a.id === params.get('a'));

  return (
    <FamilyContext.Provider value={app}>
      <div className="family fixed inset-0 overflow-hidden">
        {!readOnly && <input ref={file} type="file" accept=".json,application/json" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />}
        {empty && readOnly ? (
          <p className="absolute inset-0 grid place-items-center text-sm">This edition has no people yet.</p>
        ) : empty ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
            <h1 className="serif text-[44px] leading-none">Family Tree</h1>
            <p className="mt-4 max-w-sm text-[14px] leading-6 text-ink-2">Import a family tree file or add the first person. You can open the same tree on any device when you sign in.</p>
            <div className="mt-7 flex flex-wrap justify-center gap-2.5">
              <button type="button" disabled={importing} onClick={() => file.current?.click()} className="h-11 rounded-full bg-inverse px-5 text-[13.5px] font-medium text-inverse-ink disabled:opacity-60">{importing ? 'Importing…' : 'Import a tree'}</button>
              <button type="button" disabled={importing} onClick={() => setEditing({ kind: 'person', id: null })} className="pill h-11 px-5 text-[13.5px] font-medium">Add the first person</button>
            </div>
          </div>
        ) : (
          <main className="print-all absolute inset-0">
            {wijngaards && view==='groups' && <WijngaardsKin />}
            {view === 'tree' && (branch === 'nicole'
              ? <NicoleFamily selected={person?.id ?? null} />
              : <Tree key={chart?.id} selected={person?.id ?? null} focus={focus} />)}
            {view === 'artifacts' && <Artifacts />}
            {view === 'timeline' && <Timeline />}
            {view === 'places' && <Suspense fallback={<Spinner className="h-full" />}><Places selected={params.get('at')} onSelect={(id) => open('at', id)} /></Suspense>}
            {view === 'summary' && (wijngaards ? <WijngaardsSummary/> : <Summary />)}
          </main>
        )}

        <div className="no-print pointer-events-none absolute inset-x-3 top-[calc(12px+env(safe-area-inset-top))] z-30 flex items-start justify-between lg:inset-x-5 lg:top-5 [&>*]:pointer-events-auto">
          <div className="flex flex-col items-start gap-2">
          {readOnly ? <Link to="/" aria-label={(wijngaards?'Wijngaards':'Liebenberg')+' family · Back to home'} className="pill serif flex h-10 items-center px-4 text-[17px] italic">← {wijngaards?'Wijngaards':'Liebenberg'} family</Link> : <Menu align="left" label="Family Tree" button={({ toggle, open: o }) => (
            <button type="button" onClick={toggle} aria-expanded={o} aria-haspopup="menu" className="pill serif flex h-10 items-center gap-1.5 pr-3 pl-4 text-[17px] italic">{wijngaards?"Wijngaards":"Family Tree"}<ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
          )}>
            <Link to="/today" role="menuitem" className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink-2 hover:bg-surface-2 hover:text-ink"><Activity className="h-4 w-4 text-muted" />Training Analytics</Link>
            {wijngaards && <Link to="/wijngaards/public" role="menuitem" className="flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13px] text-ink-2 hover:bg-surface-2"><BookOpen size={16}/>Public edition</Link>}
            {!empty && <MenuItem icon={<Upload />} onClick={() => file.current?.click()}>Update from a file</MenuItem>}
            {!empty && <MenuItem icon={<Download />} onClick={() => void exportTree(storedFamily, endpoint).catch((e: Error) => toast(e.message, 'error'))}>Download a backup</MenuItem>}
          </Menu>}
          {charts && !empty && view==='tree' && <Menu align="left" label="Family branches and groups" className="max-h-[calc(100dvh-180px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain" button={({toggle,open:o})=>(
            <button type="button" className="pill flex h-9 max-w-[190px] items-center gap-1.5 px-3 text-[12.5px]" aria-expanded={o} onClick={toggle}>
              {branch?chart?.title:'Branches and relatives'}<ChevronDown size={14}/>
            </button>)}>
            <MenuItem onClick={()=>nav(base+'/groups')}>Family groups</MenuItem>
            {hasGarb && <MenuItem onClick={()=>nav(base+'/groups?line=garb')}>Arnold’s family and Israel</MenuItem>}
            <MenuItem onClick={()=>nav(base+'/groups?line=french')}>French households</MenuItem>
            <MenuItem onClick={()=>nav(base+'/groups?line=dutch')}>Dutch registers</MenuItem>
            {charts.filter(c=>c.id==='nicole').map(c=><MenuItem key={c.id} onClick={()=>{setFocus(null);nav(base+'?branch=nicole')}} hint={branch==='nicole'?'✓':''}>{c.label}</MenuItem>)}
            <WijngaardsResource menu kind="guide" />
            <WijngaardsResource menu kind="book" />
            {charts.filter(c=>c.id!=='nicole').map(c=><MenuItem key={c.id} onClick={()=>{setFocus(null);nav(c.id===data.family.rootId?base:base+'?branch='+c.id)}} hint={c.id===chart?.id?'✓':''}>{c.label}</MenuItem>)}
          </Menu>}
          </div>
          {!empty && (
            <div className="flex gap-2">
              <button type="button" onClick={() => setSearching(true)} aria-label="Search" className="pill flex h-10 items-center gap-2 px-3 text-[12.5px] sm:px-4"><Search className="h-4 w-4" /><span className="hidden sm:inline">Search</span><kbd className="hidden font-sans text-[10.5px] text-muted sm:inline">⌘K</kbd></button>
              {!readOnly && <Menu label="Add" button={({ toggle, open: o }) => <button type="button" onClick={toggle} aria-expanded={o} aria-label="Add" className="pill flex h-10 w-10 items-center justify-center"><Plus className="h-4 w-4" /></button>}>
                <MenuItem icon={<UserPlus />} onClick={() => setEditing({ kind: 'person', id: null })}>Person</MenuItem>
                <MenuItem icon={<CalendarPlus />} onClick={() => setEditing({ kind: 'event', id: null })}>Event</MenuItem>
                <MenuItem icon={<FileText />} onClick={() => setEditing({ kind: 'artifact', id: null })}>Record or photo</MenuItem>
              </Menu>}
            </div>
          )}
        </div>

        {!empty && (
          <nav aria-label="Family history" className="no-print pill absolute bottom-[calc(12px+env(safe-area-inset-bottom))] left-1/2 z-30 flex -translate-x-1/2 p-1 lg:bottom-5 lg:left-5 lg:translate-x-0">
            {VIEWS.map((v) => <NavLink key={v} to={(v === 'tree' ? base : base+'/'+v)+(branch?'?branch='+branch:'')} end className={() => clsx('flex h-9 items-center rounded-full px-2.5 text-[12.5px] sm:px-3.5 lg:h-8', (view === v || v==='tree' && view==='groups') ? 'bg-surface-3 font-medium' : 'text-ink-2 hover:text-ink')}>{VIEW_LABELS[v]}</NavLink>)}
          </nav>
        )}
        {person && <PersonPanel person={person} />}
        {artifact && <Viewer artifact={artifact} />}
        {!readOnly && editing && <Editor editing={editing} />}
        {importing && !empty && <div role="status" className="panel absolute top-1/2 left-1/2 z-[60] flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-2xl px-5 py-4 text-[13.5px]"><Spinner />Saving changes…</div>}
        {searching && <Finder onClose={() => setSearching(false)} />}
      </div>
    </FamilyContext.Provider>
  );
}

/** Find a person, a document, or a place by name. */
function Finder({ onClose }: { onClose: () => void }) {
  const { base, family, connection, relationshipHeading, openPerson, openArtifact, person, charts } = useFamily();
  const nav = useNavigate();
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const items = useMemo(() => {
    const fold = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const words = fold(text).split(/\s+/).filter(Boolean);
    const hit = (...t: (string | null | undefined)[]) => words.every((w) => fold(t.join(' ')).includes(w));
    return [
      ...family.people.filter((p) => hit(
        p.name, p.otherNames?.join(' '), lifespan(p), charts ? aliases[p.id] : connection(p).label,
      )).slice(0, words.length ? undefined : 40).map(p=>({
        id:p.id,icon:<Avatar person={p} size={30}/>,label:p.name,hint:[connection(p).label,lifespan(p)].filter(Boolean).join(' · '),run:()=>openPerson(p.id)
      })),
      ...family.chapters.filter(c=>charts && words.length && hit(c.title,c.line,c.year,plain(family,c.body))).slice(0,8).map(c=>({
        id:'chapter-'+c.id,icon:<BookOpen className="mx-1.5 h-[18px] w-[18px] text-accent"/>,label:c.title,
        hint:'Story · '+c.line,run:()=>nav(base+'/summary?chapter='+encodeURIComponent(c.id))
      })),
      ...family.places.filter((p) => words.length && hit(p.name, p.region)).map((p) => ({ id: `at-${p.id}`, icon: <MapPin className="mx-1.5 h-[18px] w-[18px] text-muted" />, label: p.name, hint: p.region, run: () => nav(`${base}/places?at=${encodeURIComponent(p.id)}`) })),
      ...family.artifacts.filter((a) => words.length && hit(a.title, a.kind, a.text, a.description, a.translation, a.source?.title, a.source?.note)).map((a) => ({ id: `a-${a.id}`, icon: <FileText className="mx-1.5 h-[18px] w-[18px] text-muted" />, label: a.title, hint: showDate(a.date), run: () => openArtifact(a.id) })),
    ];
  }, [base, family, text, nav, openPerson, openArtifact, charts, connection]);
  const list = useRef<HTMLUListElement>(null);
  const move = (d: number) => {
    const n = (active + d + items.length) % Math.max(1, items.length);
    setActive(n);
    list.current?.children[n]?.scrollIntoView({ block: 'nearest' });
  };
  const run = (i: number) => {
    const item = items[i];
    if (!item) return;
    onClose();
    item.run();
  };
  return (
    <div className="animate-fade fixed inset-0 z-[60] flex items-start justify-center bg-black/25 px-3 pt-[10dvh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal aria-label="Search the family tree" className="panel w-full max-w-lg overflow-hidden rounded-3xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-14 items-center gap-3 border-b border-line px-5">
          <Search className="h-4 w-4 text-muted" />
          <input autoFocus value={text} onChange={(e) => { setText(e.target.value); setActive(0); }} placeholder={charts ? "Search people, chapters and records" : "Search people, places and records"} aria-label="Search" className="flex-1 bg-transparent text-[16px] outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
              else if (e.key === 'Enter') run(active);
            }} />
        </div>
        {!charts && items.some((item) => person(item.id)) && (
          <p className="px-5 pt-3 text-[12px] font-medium text-muted">{relationshipHeading}</p>
        )}
        <ul ref={list} className="max-h-[52dvh] overflow-y-auto p-2">
          {items.map((it, i) => (
            <li key={it.id}><button type="button" onMouseMove={() => setActive(i)} onClick={() => run(i)} className={clsx('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', i === active && 'bg-surface-2')}>{it.icon}<span className="min-w-0 flex-1 break-words text-[13.5px]">{it.label}</span><span className="max-w-[48%] text-right text-[12px] text-muted">{it.hint}</span></button></li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-[13px] text-muted">No results for “{text}”.</li>}
        </ul>
      </div>
    </div>
  );
}
