import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Columns2, Crosshair, ExternalLink, FileText, Info, Minus, Pencil, Plus, SquareDashed, Trash2, X } from 'lucide-react';
import { byDate, showDate, type Artifact, type Region } from '../../../shared/family';
import { isTyping } from '../../lib/hooks';
import { Segmented } from '../../components/ui';
import { ArtifactFace, Avatar, Controls, ZoomPill, useFamily } from './context';
import { fit, usePanZoom } from './panzoom';

export const inOrder = (list: Artifact[]) => [...list].sort((a, b) => byDate(a.date, b.date));

/** Every document, laid out on a table to wander over; or as a list. */
export function Artifacts() {
  const { family, openArtifact, edit, readOnly } = useFamily();
  const [mode, setMode] = useState<'gallery' | 'index'>('gallery');
  const items = useMemo(() => inOrder(family.artifacts), [family]);
  if (!items.length)
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
        <FileText className="h-7 w-7 text-muted" />
        <h2 className="serif text-[26px]">No records yet</h2>
        {!readOnly && <p className="max-w-sm text-[13.5px] text-ink-2">Add a photo, scan a certificate or type out a letter.</p>}
        {!readOnly && <button type="button" onClick={() => edit({ kind: 'artifact', id: null })} className="h-10 rounded-full bg-inverse px-5 text-[13px] text-inverse-ink">Add a record</button>}
      </div>
    );
  return (
    <>
      <div className="no-print absolute top-4 left-1/2 z-20 -translate-x-1/2 max-sm:top-[68px]"><Segmented className="!rounded-full" value={mode} onChange={setMode} options={[{ value: 'gallery', label: 'Gallery' }, { value: 'index', label: 'List' }]} /></div>
      {mode === 'gallery' ? <Gallery items={items} /> : (
        <div className="absolute inset-0 overflow-y-auto px-5 pt-32 pb-36 sm:pt-24">
          <ul className="mx-auto max-w-3xl divide-y divide-line">
            {items.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => openArtifact(a.id)} className="flex w-full items-center gap-4 py-3 text-left hover:bg-surface-2">
                  <span className="h-14 w-16 shrink-0 overflow-hidden rounded-md"><ArtifactFace artifact={a} className={a.image ? 'h-full w-full object-cover' : 'h-full !p-1.5 !text-[6px] !leading-[8px]'} /></span>
                  <span className="min-w-0 flex-1"><span className="serif block truncate text-[17px]">{a.title}</span><span className="block truncate text-[12px] text-muted">{[a.kind, a.source?.title].filter(Boolean).join(' · ')}</span></span>
                  <span className="shrink-0 text-[12.5px] text-ink-2">{showDate(a.date)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const CELL = { w: 300, h: 300 };
function Gallery({ items }: { items: Artifact[] }) {
  const { openArtifact } = useFamily();
  const { ref, el, view, zoomBy, flyTo } = usePanZoom(0.15, 3);
  const cols = el && el.clientWidth < 640 ? 2 : Math.max(3, Math.ceil(Math.sqrt(items.length * 1.7)));
  const box = { x: 0, y: 0, w: Math.min(cols, items.length) * CELL.w, h: Math.ceil(items.length / cols) * CELL.h };
  // a phone shows it by the width, to wander down; a wide screen shows it whole
  const whole = (e: HTMLElement) => {
    const v = fit(e, box, 1, { x: 16, top: 110, bottom: 90 });
    const k = (e.clientWidth - 16) / box.w;
    return e.clientWidth < 640 && k > v.k ? { k: Math.min(1, k), x: 8, y: 110 } : v;
  };
  const placed = useRef(false);
  useEffect(() => {
    if (!el || placed.current) return;
    placed.current = true;
    flyTo(whole(el), 0);
  });
  return (
    <>
      <div ref={ref} className="absolute inset-0 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing">
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
          {items.map((a, i) => {
            // a little off the grid, always the same way: things put down on a table
            const n = (i * 7919) % 97;
            return (
              <button key={a.id} type="button" onClick={() => openArtifact(a.id)} aria-label={a.title} className="group absolute flex items-center justify-center" style={{ left: (i % cols) * CELL.w, top: Math.floor(i / cols) * CELL.h, width: CELL.w, height: CELL.h }}>
                <span className="block transition-transform duration-200 group-hover:scale-[1.03]" style={{ translate: `${(n % 17) - 8}px ${(n % 29) - 14}px`, rotate: `${((n % 7) - 3) * 0.35}deg` }}>
                  <ArtifactFace artifact={a} className={a.image ? 'max-h-60 max-w-60 shadow-md' : 'max-h-60 w-56'} />
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <Controls><ZoomPill k={view.k} onZoom={zoomBy} onFit={() => el && flyTo(whole(el))} /></Controls>
    </>
  );
}

type Box = Pick<Region, 'x' | 'y' | 'w' | 'h'>;
const darkButton = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#b9b9b2] hover:bg-white/10 hover:text-white';

/** A document to move over, whole at first, with a marked part flown to and outlined. */
function Page({ artifact: a, part, onZoom, drawing, onDraw }: { artifact: Artifact; part?: Region | null; onZoom?: (z: { k: number; by: (f: number) => void; whole: () => void }) => void; drawing?: boolean; onDraw?: (b: Box) => void }) {
  const { ref, el, view, zoomBy, flyTo } = usePanZoom(0.05, 12);
  const page = useRef<HTMLDivElement>(null);
  const size = () => ({ w: page.current?.offsetWidth || 1, h: page.current?.offsetHeight || 1 });
  const whole = (ms: number) => el && page.current && flyTo(fit(el, { x: 0, y: 0, ...size() }, a.image ? 4 : 1.15, { x: 20, top: 16, bottom: 16 }), ms);
  const show = (ms: number) => {
    if (!part || !el) return whole(ms);
    const { w, h } = size();
    flyTo(fit(el, { x: part.x * w, y: part.y * h, w: part.w * w, h: part.h * h }, 5, { x: 36, top: 60, bottom: 60 }), ms);
  };
  const now = useRef(show);
  now.current = show;
  // again for each document, and when its picture arrives or the room for it changes
  useEffect(() => {
    if (!el || !page.current) return;
    const o = new ResizeObserver(() => now.current(0));
    o.observe(page.current);
    o.observe(el);
    return () => o.disconnect();
  }, [el, a.id]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else now.current(700);
  }, [part]);
  const report = useRef(onZoom);
  report.current = onZoom;
  useEffect(() => report.current?.({ k: view.k, by: zoomBy, whole: () => now.current(400) }), [view.k, zoomBy]);

  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const at = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const { w, h } = size();
    const in01 = (n: number) => Math.min(1, Math.max(0, n));
    return { x: in01((e.clientX - r.left - view.x) / view.k / w), y: in01((e.clientY - r.top - view.y) / view.k / h) };
  };
  const box = (d: NonNullable<typeof drag>): Box => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) });
  const outline = drag ? box(drag) : part;
  return (
    <>
      <div ref={ref} className="absolute inset-0 cursor-grab touch-none overflow-hidden active:cursor-grabbing">
        <div ref={page} className="absolute top-0 left-0 w-max origin-top-left" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
          <ArtifactFace key={a.id} artifact={a} large className={a.image ? 'block max-w-none' : 'w-[560px]'} />
          {outline && <span aria-hidden className="pointer-events-none absolute rounded-[3px] bg-[#ffd95a]/20" style={{ left: `${outline.x * 100}%`, top: `${outline.y * 100}%`, width: `${outline.w * 100}%`, height: `${outline.h * 100}%`, boxShadow: `0 0 0 ${2 / view.k}px #d9a520` }} />}
        </div>
      </div>
      {drawing && (
        <div className="absolute inset-0 z-10 cursor-crosshair touch-none"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); const p = at(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
          onPointerMove={(e) => { const p = at(e); setDrag((d) => d && { ...d, x1: p.x, y1: p.y }); }}
          onPointerCancel={() => setDrag(null)}
          onPointerUp={() => { const b = drag && box(drag); setDrag(null); if (b && b.w > 0.01 && b.h > 0.005) onDraw?.(b); }} />
      )}
    </>
  );
}

/** One document, close up on a dark ground, with what is known about it beside it. */
export function Viewer({ artifact: a }: { artifact: Artifact }) {
  const { family, openArtifact, openPerson, person, edit, change, readOnly } = useFamily();
  const items = useMemo(() => inOrder(family.artifacts), [family]);
  const i = items.findIndex((x) => x.id === a.id);
  const go = (d: number) => openArtifact(items[(i + d + items.length) % items.length]!.id);
  const [info, setInfo] = useState(() => matchMedia('(min-width: 768px)').matches);
  const [part, setPart] = useState<Region | null>(null);
  const [other, setOther] = useState<Artifact['compare'][number] | null>(null);
  const [english, setEnglish] = useState(true);
  const [marking, setMarking] = useState<'draw' | Box | null>(null);
  const [label, setLabel] = useState('');
  const [zoom, setZoom] = useState<{ k: number; by: (f: number) => void; whole: () => void } | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const beside = family.artifacts.find((x) => x.id === other?.artifactId);
  // each document starts fresh
  const [on, setOn] = useState(a.id);
  if (on !== a.id) {
    setOn(a.id);
    setPart(null);
    setOther(null);
    setMarking(null);
  }
  const latest = useRef({ go, back: () => {} });
  latest.current = { go, back: () => (marking ? setMarking(null) : beside ? (setOther(null), setPart(null)) : part ? setPart(null) : openArtifact(null)) };
  useEffect(() => {
    dialog.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (document.querySelectorAll('[role=dialog]').length > 1) return;
      if (e.key === 'Escape') latest.current.back();
      if (isTyping(e)) return;
      if (e.key === 'ArrowLeft') latest.current.go(-1);
      if (e.key === 'ArrowRight') latest.current.go(1);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const pad = (n: number) => String(n).padStart(4, '0');
  const look = (r: Region) => {
    setMarking(null);
    setPart(part?.id === r.id ? null : r);
    // on a phone the notes would cover what they point at
    if (!matchMedia('(min-width: 768px)').matches) setInfo(false);
  };
  const saveMark = async () => {
    if (!marking || marking === 'draw' || !label.trim()) return;
    const r: Region = { id: crypto.randomUUID(), label: label.trim(), note: '', ...marking };
    if (await change((d) => void d.artifacts.find((x) => x.id === a.id)?.regions.push(r))) {
      setMarking(null);
      setLabel('');
      setPart(r);
    }
  };
  const unmark = async (id: string) => {
    if (await change((d) => { const x = d.artifacts.find((y) => y.id === a.id); if (x) x.regions = x.regions.filter((r) => r.id !== id); })) setPart(null);
  };
  const row = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[12.5px]';
  const words = english && a.translation ? a.translation : a.text;
  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal aria-label={a.title} className="animate-fade fixed inset-0 z-50 flex flex-col bg-[#131311] text-[#ecebe4] outline-none">
      <header className="flex h-14 shrink-0 items-center px-4 md:px-5">
        <span className="tnum font-mono text-[12px] text-[#a3a39a]">{pad(i + 1)} <span className="opacity-50">/</span> {pad(items.length)}</span>
        <div className="ml-auto flex gap-1">
          {beside && <button type="button" className="mr-1 h-9 rounded-full bg-white/10 px-4 text-[12.5px] hover:bg-white/15" onClick={() => { setOther(null); setPart(null); }}>Close comparison</button>}
          {!readOnly && <button type="button" className={darkButton} aria-label="Edit" onClick={() => edit({ kind: 'artifact', id: a.id })}><Pencil className="h-4 w-4" /></button>}
          <button type="button" className={clsx(darkButton, info && 'bg-white/10 text-white')} aria-label="Record details" aria-pressed={info} onClick={() => setInfo((v) => !v)}><Info className="h-4 w-4" /></button>
          <button type="button" className={darkButton} aria-label="Close" onClick={() => openArtifact(null)}><X className="h-4 w-4" /></button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className={clsx('relative min-h-0 min-w-0 flex-1', beside && 'flex flex-col gap-1 sm:flex-row')}>
          <div className={clsx(beside ? 'relative min-h-0 min-w-0 flex-1' : 'absolute inset-0')}>
            <Page key={a.id} artifact={a} part={part} onZoom={setZoom} drawing={marking === 'draw'} onDraw={(b) => { setMarking(b); setLabel(''); }} />
            {beside && <Caption artifact={a} />}
          </div>
          {beside && (
            <div className="relative min-h-0 min-w-0 flex-1 border-white/10 max-sm:border-t sm:border-l">
              <Page key={beside.id} artifact={beside} part={beside.regions.find((r) => r.id === other?.there)} />
              <Caption artifact={beside} onOpen={() => openArtifact(beside.id)} />
            </div>
          )}
          {items.length > 1 && !beside && !marking && (
            <>
              <button type="button" className={clsx(darkButton, 'absolute top-1/2 left-2 -translate-y-1/2 bg-black/40')} aria-label="Previous record" onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" /></button>
              <button type="button" className={clsx(darkButton, 'absolute top-1/2 right-2 -translate-y-1/2 bg-black/40')} aria-label="Next record" onClick={() => go(1)}><ChevronRight className="h-5 w-5" /></button>
            </>
          )}
          {!beside && (marking || part) && (
            <div className="absolute inset-x-3 bottom-3 z-20 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-[#262622] py-2 pr-2 pl-4 text-[13px] shadow-lg">
              {marking === 'draw' ? <p className="flex-1 py-1.5">Drag a box around the detail you want to label.</p> : marking ? (
                <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); void saveMark(); }}>
                  <input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} placeholder="Enter a label" aria-label="Label for the selected area" className="h-9 min-w-0 flex-1 bg-transparent text-[16px] outline-none sm:text-[13px]" />
                  <button type="submit" disabled={!label.trim()} className="h-9 rounded-full bg-[#ecebe4] px-4 text-[12.5px] font-medium text-[#1a1b17] disabled:opacity-50">Save</button>
                </form>
              ) : <p className="min-w-0 flex-1 py-1"><b className="font-medium">{part!.label}</b>{part!.note && <span className="block leading-[18px] text-[#b9b9b2]">{part!.note}</span>}</p>}
              <button type="button" className={darkButton} aria-label={marking ? 'Cancel' : 'Show full image'} onClick={() => (marking ? setMarking(null) : setPart(null))}><X className="h-4 w-4" /></button>
            </div>
          )}
        </div>
        {info && (
          <aside className="max-h-[45dvh] shrink-0 overflow-y-auto border-white/10 bg-[#1b1b18] px-5 py-5 max-md:border-t md:my-1 md:mr-3 md:max-h-none md:w-[340px] md:rounded-2xl">
            <p className="text-[12px] text-[#a3a39a]">{[a.kind, showDate(a.date)].filter(Boolean).join(' · ')}</p>
            <h2 className="serif mt-1.5 text-[24px] leading-7">{a.title}</h2>
            {a.description && <p className="mt-3 text-[13px] leading-5 whitespace-pre-line text-[#c9c8bf]">{a.description}</p>}
            {(a.image || a.compare.length > 0) && (
              <div className="mt-5 space-y-1.5">
                {a.regions.map((r) => (
                  <div key={r.id} className={clsx('flex items-center rounded-lg', part?.id === r.id ? 'bg-white/15' : 'bg-white/5 hover:bg-white/10')}>
                    <button type="button" aria-pressed={part?.id === r.id} onClick={() => look(r)} className={row}><Crosshair className="h-3.5 w-3.5 shrink-0 text-[#a3a39a]" />{r.label}</button>
                    {!readOnly && part?.id === r.id && <button type="button" aria-label={`Remove the label “${r.label}”`} onClick={() => { if (confirm(`Remove the label “${r.label}”?`)) void unmark(r.id); }} className={darkButton}><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                ))}
                {a.compare.map((c) => <button key={c.artifactId} type="button" aria-pressed={beside?.id === c.artifactId} onClick={() => { const off = beside?.id === c.artifactId; setPart(off ? null : (a.regions.find((r) => r.id === c.here) ?? null)); setMarking(null); setOther(off ? null : c); if (!matchMedia('(min-width: 768px)').matches) setInfo(false); }} className={clsx(row, beside?.id === c.artifactId ? 'bg-white/15' : 'bg-white/5 hover:bg-white/10')}><Columns2 className="h-3.5 w-3.5 shrink-0 text-[#a3a39a]" /><span><span className="text-[#a3a39a]">Compare · </span>{c.label}</span></button>)}
                {!readOnly && a.image && !beside && <button type="button" onClick={() => { setPart(null); setMarking('draw'); if (!matchMedia('(min-width: 768px)').matches) setInfo(false); }} className={clsx(row, 'text-[#a3a39a] hover:bg-white/5 hover:text-white')}><SquareDashed className="h-3.5 w-3.5 shrink-0" />Label a detail</button>}
              </div>
            )}
            {(a.image || a.translation) && a.text && (
              <div className="mt-6 border-t border-white/10 pt-4">
                <div className="flex items-center gap-1 text-[12px]" role="group" aria-label="Record text">
                  {a.translation ? ([['Original', false], ['English', true]] as const).map(([t, v]) => <button key={t} type="button" aria-pressed={english === v} onClick={() => setEnglish(v)} className={clsx('h-8 rounded-full px-3', english === v ? 'bg-white/15' : 'text-[#a3a39a] hover:text-white')}>{t}</button>) : <h3 className="text-[#a3a39a]">Original text</h3>}
                </div>
                <p className="serif mt-2.5 text-[15px] leading-6 whitespace-pre-line text-[#dcdbd2]">{words}</p>
              </div>
            )}
            {a.source && (
              <div className="mt-6 border-t border-white/10 pt-4 text-[13px]">
                <h3 className="text-[12px] text-[#a3a39a]">Source</h3>
                {a.source.url ? <a href={a.source.url} target="_blank" rel="noreferrer" className="mt-1.5 inline-flex items-start gap-1.5 underline underline-offset-3">{a.source.title}<ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" /></a> : <p className="mt-1.5">{a.source.title}</p>}
                {a.source.note && <p className="mt-1.5 leading-5 text-[#a3a39a]">{a.source.note}</p>}
              </div>
            )}
            {a.personIds.length > 0 && (
              <div className="mt-6 border-t border-white/10 pt-4">
                <h3 className="serif text-[18px]">People in this record</h3>
                {a.personIds.map((id) => person(id)).map((p) => p && (
                  <button key={p.id} type="button" onClick={() => openPerson(p.id)} className="-mx-2 mt-1 flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-[13px] hover:bg-white/5"><Avatar person={p} size={30} />{p.name}</button>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
      <footer className="flex h-16 shrink-0 items-center gap-3 px-5">
        <div className="min-w-0 flex-1 text-center">
          <p className="serif truncate text-[16px] italic">{a.title}</p>
          <p className="truncate text-[11px] text-[#a3a39a]">{[showDate(a.date), a.source?.title].filter(Boolean).join(' · ')}</p>
        </div>
        {zoom && (
          <div className="hidden items-center sm:flex">
            <button type="button" className={darkButton} aria-label="Zoom out" onClick={() => zoom.by(1 / 1.4)}><Minus className="h-4 w-4" /></button>
            <button type="button" className="tnum w-12 text-center text-[12px] text-[#b9b9b2] hover:text-white" onClick={() => (part ? setPart(null) : zoom.whole())} title="Fit to screen">{Math.round(zoom.k * 100)}%</button>
            <button type="button" className={darkButton} aria-label="Zoom in" onClick={() => zoom.by(1.4)}><Plus className="h-4 w-4" /></button>
          </div>
        )}
      </footer>
    </div>
  );
}

/** What each of two documents side by side is. */
function Caption({ artifact: a, onOpen }: { artifact: Artifact; onOpen?: () => void }) {
  const text = [a.title, showDate(a.date)].filter(Boolean).join(' · ');
  const c = 'absolute top-2 left-1/2 z-10 max-w-[90%] -translate-x-1/2 truncate rounded-full bg-black/70 px-3.5 py-1.5 text-[12px]';
  return onOpen ? <button type="button" onClick={onOpen} title="Open record" className={clsx(c, 'hover:bg-black')}>{text}</button> : <p className={c}>{text}</p>;
}
