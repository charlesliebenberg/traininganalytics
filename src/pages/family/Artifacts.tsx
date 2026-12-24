import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { ChevronLeft, ChevronRight, ExternalLink, FileText, Info, Minus, Pencil, Plus, X } from 'lucide-react';
import { byDate, showDate, type Artifact } from '../../../shared/family';
import { Segmented } from '../../components/ui';
import { ArtifactFace, Avatar, Controls, ZoomPill, useFamily } from './context';
import { fit, usePanZoom } from './panzoom';

export const inOrder = (list: Artifact[]) => [...list].sort((a, b) => byDate(a.date, b.date));

/** Every document, laid out on a table to wander over; or as a list. */
export function Artifacts() {
  const { family, openArtifact, edit } = useFamily();
  const [mode, setMode] = useState<'gallery' | 'index'>('gallery');
  const items = useMemo(() => inOrder(family.artifacts), [family]);
  if (!items.length)
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
        <FileText className="h-7 w-7 text-muted" />
        <h2 className="serif text-[26px]">No documents yet</h2>
        <p className="max-w-sm text-[13.5px] text-ink-2">Photograph a letter, a certificate or an old portrait and add it here.</p>
        <button type="button" onClick={() => edit({ kind: 'artifact', id: null })} className="h-10 rounded-full bg-inverse px-5 text-[13px] text-inverse-ink">Add a document</button>
      </div>
    );
  return (
    <>
      <div className="no-print absolute top-4 left-1/2 z-20 -translate-x-1/2 max-sm:top-[68px]"><Segmented className="!rounded-full" value={mode} onChange={setMode} options={[{ value: 'gallery', label: 'Gallery' }, { value: 'index', label: 'Index' }]} /></div>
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

/** One document, close up on a dark ground, with what is known about it beside it. */
export function Viewer({ artifact: a }: { artifact: Artifact }) {
  const { family, openArtifact, openPerson, person, edit } = useFamily();
  const items = useMemo(() => inOrder(family.artifacts), [family]);
  const i = items.findIndex((x) => x.id === a.id);
  const go = (d: number) => openArtifact(items[(i + d + items.length) % items.length]!.id);
  const [info, setInfo] = useState(() => matchMedia('(min-width: 768px)').matches);
  const { ref, el, view, zoomBy, flyTo } = usePanZoom(0.1, 12);
  const page = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const center = (ms: number) => el && page.current && flyTo(fit(el, { x: 0, y: 0, w: page.current.offsetWidth || 1, h: page.current.offsetHeight || 1 }, a.image ? 4 : 1.15, { x: 20, top: 16, bottom: 16 }), ms);
  const fitNow = useRef(center);
  fitNow.current = center;
  // whole again for each document, and when its picture arrives or the room for it changes
  useEffect(() => {
    if (!el || !page.current) return;
    const o = new ResizeObserver(() => fitNow.current(0));
    o.observe(page.current);
    o.observe(el);
    return () => o.disconnect();
  }, [el, a.id]);
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    dialog.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (document.querySelectorAll('[role=dialog]').length > 1) return;
      if (e.key === 'Escape') openArtifact(null);
      if (e.key === 'ArrowLeft') goRef.current(-1);
      if (e.key === 'ArrowRight') goRef.current(1);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [openArtifact]);
  const pad = (n: number) => String(n).padStart(4, '0');
  const b = 'flex h-9 w-9 items-center justify-center rounded-full text-[#b9b9b2] hover:bg-white/10 hover:text-white';
  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal aria-label={a.title} className="animate-fade fixed inset-0 z-50 flex flex-col bg-[#131311] text-[#ecebe4] outline-none">
      <header className="flex h-14 shrink-0 items-center px-4 md:px-5">
        <span className="tnum font-mono text-[12px] text-[#a3a39a]">{pad(i + 1)} <span className="opacity-50">/</span> {pad(items.length)}</span>
        <div className="ml-auto flex gap-1">
          <button type="button" className={b} aria-label="Edit" onClick={() => edit({ kind: 'artifact', id: a.id })}><Pencil className="h-4 w-4" /></button>
          <button type="button" className={clsx(b, info && 'bg-white/10 text-white')} aria-label="About this document" aria-pressed={info} onClick={() => setInfo((v) => !v)}><Info className="h-4 w-4" /></button>
          <button type="button" className={b} aria-label="Close" onClick={() => openArtifact(null)}><X className="h-4 w-4" /></button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-0 min-w-0 flex-1">
          <div ref={ref} className="absolute inset-0 cursor-grab touch-none overflow-hidden active:cursor-grabbing">
            <div ref={page} className="absolute top-0 left-0 w-max origin-top-left" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
              <ArtifactFace key={a.id} artifact={a} large className={a.image ? 'max-w-none' : 'w-[560px]'} />
            </div>
          </div>
          {items.length > 1 && (
            <>
              <button type="button" className={clsx(b, 'absolute top-1/2 left-2 -translate-y-1/2 bg-black/40')} aria-label="Previous document" onClick={() => go(-1)}><ChevronLeft className="h-5 w-5" /></button>
              <button type="button" className={clsx(b, 'absolute top-1/2 right-2 -translate-y-1/2 bg-black/40')} aria-label="Next document" onClick={() => go(1)}><ChevronRight className="h-5 w-5" /></button>
            </>
          )}
        </div>
        {info && (
          <aside className="max-h-[45dvh] shrink-0 overflow-y-auto border-white/10 bg-[#1b1b18] px-5 py-5 max-md:border-t md:my-1 md:mr-3 md:max-h-none md:w-[340px] md:rounded-2xl">
            <p className="text-[12px] text-[#a3a39a]">{[a.kind, showDate(a.date)].filter(Boolean).join(' · ')}</p>
            <h2 className="serif mt-1.5 text-[24px] leading-7">{a.title}</h2>
            {a.description && <p className="mt-3 text-[13px] leading-5 whitespace-pre-line text-[#c9c8bf]">{a.description}</p>}
            {a.image && a.text && <><h3 className="mt-6 text-[12px] text-[#a3a39a]">Text</h3><p className="mt-2 text-[13px] leading-5 whitespace-pre-line text-[#c9c8bf]">{a.text}</p></>}
            {a.source && (
              <div className="mt-6 border-t border-white/10 pt-4 text-[13px]">
                <h3 className="text-[12px] text-[#a3a39a]">Source</h3>
                {a.source.url ? <a href={a.source.url} target="_blank" rel="noreferrer" className="mt-1.5 inline-flex items-start gap-1.5 underline underline-offset-3">{a.source.title}<ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" /></a> : <p className="mt-1.5">{a.source.title}</p>}
                {a.source.note && <p className="mt-1.5 leading-5 text-[#a3a39a]">{a.source.note}</p>}
              </div>
            )}
            {a.personIds.length > 0 && (
              <div className="mt-6 border-t border-white/10 pt-4">
                <h3 className="serif text-[18px]">Linked people</h3>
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
        <div className="hidden items-center sm:flex">
          <button type="button" className={b} aria-label="Zoom out" onClick={() => zoomBy(1 / 1.4)}><Minus className="h-4 w-4" /></button>
          <button type="button" className="tnum w-12 text-center text-[12px] text-[#b9b9b2] hover:text-white" onClick={() => center(400)} title="Show it whole">{Math.round(view.k * 100)}%</button>
          <button type="button" className={b} aria-label="Zoom in" onClick={() => zoomBy(1.4)}><Plus className="h-4 w-4" /></button>
        </div>
      </footer>
    </div>
  );
}
