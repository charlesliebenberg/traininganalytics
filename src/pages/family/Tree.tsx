import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers, Network } from 'lucide-react';
import { ancestorName, ancestorSlots, generationOf, lifespan, type Slot } from '../../../shared/family';
import { Menu, MenuItem } from '../../components/ui';
import { Avatar, Controls, ZoomPill, useFamily } from './context';
import { fit, usePanZoom, type View } from './panzoom';

type Shape = { slot: Slot; cx: number; cy: number };
type Box = { x: number; y: number; w: number; h: number };

/** One colour for each grandparent's line. */
const LINES = ['#d8cdbd', '#b5d8b3', '#b3c9dc', '#dcbcc1'];
const colorOf = (slot: number) => {
  const gen = generationOf(slot);
  if (gen === 0) return '#ffffff';
  if (gen === 1) return slot === 2 ? LINES[0]! : LINES[2]!;
  return LINES[(slot >> (gen - 2)) - 4]!;
};

// ---------- the fan ----------
const SPREAD = (212 * Math.PI) / 180;
const RADII = [120, 290, 480, 710];
const outer = (gen: number) => RADII[gen] ?? RADII[3]! + (gen - 3) * 200;
const FONT = [0, 46, 44, 30, 25, 22, 20, 19];
const at = (r: number, a: number) => [r * Math.sin(a), -r * Math.cos(a)] as const;

interface Wedge extends Shape { a0: number; a1: number; r0: number; r1: number }

/** The least of the room a parent gets, near the middle: a line hard to trace still has its place. */
const LEAST = [0.36, 0.3, 0.2];
/** Each line gets room for the people known in it, so a line traced far back isn't crushed. */
function fan(slots: Map<number, Slot>): Wedge[] {
  const weight = new Map<number, number>();
  const weigh = (n: number): number => {
    const s = slots.get(n);
    if (!s) return 0;
    const w = Math.max(s.person ? 1 : 0.5, weigh(n * 2) + weigh(n * 2 + 1));
    weight.set(n, w);
    return w;
  };
  weigh(1);
  const out: Wedge[] = [];
  const place = (n: number, a0: number, a1: number) => {
    const slot = slots.get(n);
    if (!slot) return;
    const r0 = n === 1 ? 0 : outer(slot.gen - 1);
    const r1 = outer(slot.gen);
    const [cx, cy] = n === 1 ? [0, 0] : at((r0 + r1) / 2, (a0 + a1) / 2);
    out.push({ slot, a0, a1, r0, r1, cx, cy });
    const share = (m: number) => (weight.get(m) ?? 0) ** 0.8;
    const total = share(n * 2) + share(n * 2 + 1);
    if (!total) return;
    const least = LEAST[slot.gen] ?? 0;
    const mid = a0 + (a1 - a0) * Math.min(1 - least, Math.max(least, share(n * 2) / total));
    place(n * 2, a0, mid);
    place(n * 2 + 1, mid, a1);
  };
  place(1, -SPREAD / 2, SPREAD / 2);
  return out;
}

const wedgePath = ({ a0, a1, r0, r1 }: Wedge) => {
  const big = a1 - a0 > Math.PI ? 1 : 0;
  const [p, q, r, s] = [at(r0, a0), at(r1, a0), at(r1, a1), at(r0, a1)];
  return `M${p}L${q}A${r1},${r1} 0 ${big} 1 ${r}L${s}A${r0},${r0} 0 ${big} 0 ${p}Z`;
};

/** A name on one line or two, whichever sets larger in the room there is. */
function setName(name: string, width: number, height: number, max: number): { lines: string[]; size: number } {
  const options = [[name]];
  const words = name.split(' ');
  for (let i = 1; i < words.length; i++) options.push([words.slice(0, i).join(' '), words.slice(i).join(' ')]);
  const longest = (lines: string[]) => Math.max(...lines.map((l) => l.length));
  return options
    .map((lines) => ({ lines, size: Math.min(max, width / (longest(lines) * 0.47), height / (lines.length * 1.12 + 0.9)) }))
    .reduce((a, b) => (b.size > a.size * 1.08 || (a.lines.length === 2 && b.size >= a.size && longest(b.lines) < longest(a.lines)) ? b : a));
}

const FanLabel = memo(function FanLabel({ w }: { w: Wedge }) {
  const { person, gen, slot } = w.slot;
  const {charts} = useFamily();
  const name = person ? person.name + (charts && gen > 2 && person.standing === 'likely' ? ' ?' : '') : 'Unknown';
  const mid = (w.a0 + w.a1) / 2;
  const fill = person ? '#23231d' : '#8b8c80';
  if (gen <= 2) {
    // near the middle, first names, along the ring
    const r = (w.r0 + w.r1) / 2;
    const arc = (w.a1 - w.a0) * r - 16;
    const text = charts && (person?.id === 'garde-f' || person?.id === 'garde-m') ? name
      : person ? name.split(' ')[0]! + (charts && person.standing === 'likely' ? ' ?' : '') : name;
    const size = Math.min(FONT[gen]!, arc / (text.length * 0.5));
    const base = r - size * 0.3;
    const id = `arc-${slot}`;
    return (
      <>
        <path id={id} d={`M${at(base, w.a0)}A${base},${base} 0 0 1 ${at(base, w.a1)}`} fill="none" />
        <text className="serif" fontSize={size} fill={fill} fontStyle={person ? undefined : 'italic'}>
          <textPath href={`#${id}`} startOffset="50%" textAnchor="middle">{text}</textPath>
        </text>
      </>
    );
  }
  const years = person ? lifespan(person) : '';
  // Narrow, distant slots still need a label when zoomed into the outer rings.
  const room = (w.a1 - w.a0) * w.r0;
  const { lines, size } = setName(name, w.r1 - w.r0 - 24, Math.max(room * 0.75, room - 8), FONT[gen] ?? 18);
  const turn = (mid * 180) / Math.PI + (mid < 0 ? 90 : -90);
  const small = size * 0.62;
  const height = lines.length * size * 1.1 + (years ? small * 1.35 : 0);
  return (
    <g transform={`translate(${w.cx} ${w.cy}) rotate(${turn})`} textAnchor="middle" fill={fill}>
      <text className="serif" fontSize={size} fontStyle={person ? undefined : 'italic'}>
        {lines.map((l, i) => <tspan key={i} x={0} y={-height / 2 + size * (0.85 + i * 1.1)}>{l}</tspan>)}
      </text>
      {years && <text fontSize={small} y={height / 2 - small * 0.25} fill="#6d6a5c">{years}</text>}
    </g>
  );
});

// ---------- the pedigree ----------
const CARD = { w: 230, h: 66, dx: 290, dy: 84 };
interface Card extends Shape { from: { x: number; y: number } | null }
/** The same people, read left to right. */
function pedigree(slots: Map<number, Slot>): Card[] {
  let next = 0;
  const ys = new Map<number, number>();
  const place = (n: number): number | null => {
    if (!slots.has(n)) return null;
    const [f, m] = [place(n * 2), place(n * 2 + 1)];
    const y = f != null && m != null ? (f + m) / 2 : next++ * CARD.dy;
    ys.set(n, y);
    return y;
  };
  place(1);
  return [...slots.values()].map((slot) => {
    const child = ys.get(Math.floor(slot.slot / 2));
    return { slot, cx: slot.gen * CARD.dx + CARD.w / 2, cy: ys.get(slot.slot)!, from: child == null ? null : { x: (slot.gen - 1) * CARD.dx + CARD.w, y: child } };
  });
}

// ---------- the view ----------
export function Tree({ selected, focus }: { selected: string | null; focus: { id: string; n: number } | null }) {
  const { family, person, openPerson, edit, readOnly, charts } = useFamily();
  const slots = useMemo(() => ancestorSlots(family), [family]);
  const deepest = Math.max(0, ...[...slots.values()].map((s) => s.gen));
  const [gens, setGens] = useState<number | null>(null);
  const [kind, setKind] = useState<'fan' | 'pedigree'>('fan');
  const openingGenerations = charts ? (window.innerWidth < 640 ? 4 : 7) : 10;
  // The centre person counts as the first generation, but occupies depth zero.
  const shown = Math.min(gens ?? (openingGenerations - 1), deepest);
  const visible = useMemo(() => new Map([...slots].filter(([, s]) => s.gen <= shown)), [slots, shown]);
  const wedges = useMemo(() => (kind === 'fan' ? fan(visible) : []), [visible, kind]);
  const cards = useMemo(() => (kind === 'pedigree' ? pedigree(visible) : []), [visible, kind]);
  const shapes: Shape[] = kind === 'fan' ? wedges : cards;
  const { ref, el, view, zoomBy, flyTo } = usePanZoom(0.005, 4);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);

  const box = useMemo<Box>(() => {
    if (kind === 'pedigree') {
      const ys = cards.map((c) => c.cy);
      return { x: 0, y: Math.min(...ys) - CARD.h / 2, w: shown * CARD.dx + CARD.w, h: Math.max(...ys) - Math.min(...ys) + CARD.h };
    }
    let [x0, x1, y0, y1] = [-120, 120, -120, 120];
    for (const w of wedges)
      for (const a of [w.a0, (w.a0 + w.a1) / 2, w.a1]) {
        const [x, y] = at(w.r1, a);
        [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
      }
    // Keep the centre person on the midline even when one side reaches further.
    const halfWidth = Math.max(-x0, x1);
    return { x: -halfWidth, y: y0, w: 2 * halfWidth, h: y1 - y0 };
  }, [kind, cards, wedges, shown]);

  const whole = (): View | null => el && fit(el, box, 1.1);
  const drawn = useRef('');
  useEffect(() => {
    if (!el) return;
    const key = `${kind}:${shown}`;
    // a new layout is shown whole at once; the same one, resized, keeps the reader's place
    if (drawn.current === key) return;
    drawn.current = key;
    flyTo(fit(el, box, 1.1), 0);
  }, [el, box, kind, shown, flyTo]);

  // "Show in tree": over to them, clear of the panel
  const done = useRef(0);
  useEffect(() => {
    if (!el || !focus || done.current === focus.n) return;
    const shape = shapes.find((s) => s.slot.person?.id === focus.id);
    if (!shape) {
      const generation = Math.min(...[...slots.values()].filter(s => s.person?.id === focus.id).map(s => s.gen));
      if (Number.isFinite(generation) && generation > shown) setGens(generation);
      return;
    }
    // A pedigree card stays legible when the corresponding fan wedge is too thin.
    const wedge = wedges.find(w => w.slot === shape.slot);
    if (wedge && shape.slot.gen > 2 && (wedge.a1 - wedge.a0) * wedge.r0 < 34) {
      setKind('pedigree');
      return;
    }
    done.current = focus.n;
    const wide = el.clientWidth >= 768;
    const k = (kind === 'fan' && shape.slot.gen <= 2 ? 0.7 : 1.1) * (wide ? 1 : 0.7);
    flyTo({ k, x: (wide ? (el.clientWidth - 420) / 2 : el.clientWidth / 2) - shape.cx * k, y: el.clientHeight * (wide ? 0.5 : 0.17) - shape.cy * k }, 900);
  }, [focus, el, shapes, slots, shown, wedges, kind, flyTo]);

  const line = useMemo(() => {
    const out = new Set<number>();
    for (const s of slots.values()) if (selected && s.person?.id === selected) for (let n = s.slot; n >= 1; n >>= 1) out.add(n);
    return out;
  }, [slots, selected]);

  const choose = (s: Slot) => (s.person ? openPerson(s.person.id) : edit({ kind: 'person', id: null, child: { id: s.childId!, as: s.slot % 2 ? 'motherId' : 'fatherId' } }));
  const label = (s: Slot) => (s.person ? s.person.name : `Add ${person(s.childId!)!.name}’s ${s.slot % 2 ? 'mother' : 'father'}`);
  const slotProps = (s: Slot) => readOnly && !s.person ? {} : ({
    className: 'slot',
    role: 'button',
    tabIndex: 0,
    'aria-label': label(s),
    onClick: () => choose(s),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      choose(s);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse' || !el) return;
      const r = el.getBoundingClientRect();
      const text = s.person && s.gen > 0
        ? `${label(s)} · ${ancestorName(s.gen, s.person.sex)} of ${slots.get(1)!.person!.name}`
        : label(s);
      setHover({ x: e.clientX - r.left, y: e.clientY - r.top, text });
    },
    onPointerLeave: () => setHover(null),
  });
  const root = slots.get(1)!.person!;
  const rootName = charts && root.id === 'leontine' ? 'Léontine Wijngaards'
    : charts && root.id === 'java-john' ? 'John Wijngaards' : root.name;
  // At overview scale the full name is too small to read inside the centre circle.
  const overview = view.k < 0.72;

  const drawing = useMemo(
    () =>
      kind === 'fan' ? (
        <>
          {wedges.filter((w) => w.slot.slot > 1).map((w) => (
            <g key={w.slot.slot} {...slotProps(w.slot)}>
              <path
                className="wedge"
                d={wedgePath(w)}
                fill={w.slot.person ? colorOf(w.slot.slot) : '#f5f6f0'}
                fillOpacity={line.size && !line.has(w.slot.slot) ? 0.55 : w.slot.person?.standing === 'likely' ? 0.72 : 1}
                stroke={w.slot.person ? '#f5f6f0' : colorOf(w.slot.slot)}
                strokeWidth={2.5}
                strokeDasharray={w.slot.person ? undefined : '8 7'}
              />
              <FanLabel w={w} />
            </g>
          ))}
        </>
      ) : (
        cards.map((c) => {
          const p = c.slot.person;
          const { lines, size } = setName(p ? p.name + (charts && p.standing === 'likely' ? ' ?' : '') : 'Unknown', CARD.w - 34, 46, 18);
          const x = c.cx - CARD.w / 2;
          const years = p ? lifespan(p) : '';
          return (
            <g key={c.slot.slot} {...slotProps(c.slot)}>
              {c.from && <path d={`M${c.from.x},${c.from.y}H${(c.from.x + x) / 2}V${c.cy}H${x}`} fill="none" stroke={line.has(c.slot.slot) ? '#7a5230' : '#cfd0c4'} strokeWidth={line.has(c.slot.slot) ? 2.5 : 1.5} />}
              <rect x={x} y={c.cy - CARD.h / 2} width={CARD.w} height={CARD.h} rx={12} fill={p ? '#fff' : '#f5f6f0'} stroke={line.has(c.slot.slot) ? '#7a5230' : colorOf(c.slot.slot) === '#ffffff' ? '#cfd0c4' : colorOf(c.slot.slot)} strokeWidth={1.5} strokeDasharray={p ? undefined : '6 5'} />
              {p && <rect x={x + 9} y={c.cy - 21} width={4} height={42} rx={2} fill={colorOf(c.slot.slot) === '#ffffff' ? '#1a1b17' : colorOf(c.slot.slot)} />}
              <text className="serif" fontSize={size} fill={p ? '#23231d' : '#8b8c80'} fontStyle={p ? undefined : 'italic'}>
                {lines.map((l, i) => <tspan key={i} x={x + 24} y={c.cy + size * 0.33 + (i - (lines.length - 1) / 2) * size * 1.05 - (years ? 8 : 0)}>{l}</tspan>)}
              </text>
              {years && <text x={x + 24} y={c.cy + 24} fontSize={11} fill="#74766b">{years}</text>}
            </g>
          );
        })
      ),
    // the handlers only read what is listed here
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, wedges, cards, line, slots, el, family],
  );

  const pill = 'pill flex h-10 items-center gap-2 px-3.5 text-[12.5px] whitespace-nowrap';
  return (
    <>
      <div ref={ref} className="absolute inset-0 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing">
        <svg className="h-full w-full" role="group" aria-label={`Ancestors of ${rootName}`}>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {drawing}
            {kind === 'fan' && (
              <g {...slotProps(slots.get(1)!)}>
                <circle r={114} fill="#fff" />
                <foreignObject x={-105} y={-85} width={210} height={170} style={{ pointerEvents: 'none' }}>
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                    <Avatar person={root} size={overview ? 154 : 84} />
                    {!overview && <div className="serif px-3 text-[20px] leading-[21px]">{rootName}</div>}
                  </div>
                </foreignObject>
                {overview && (
                  <g transform={`translate(0 114) scale(${1 / view.k})`}>
                    <rect x={-20} y={-3} width={40} height={40} fill="transparent" />
                    <text className="serif" textAnchor="middle" fill="currentColor" y={30} fontSize={19}>
                      {rootName}
                    </text>
                  </g>
                )}
              </g>
            )}
          </g>
        </svg>
        {hover && (
          <div className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-full bg-[#1d1e1a] px-3 py-1 text-[12px] whitespace-nowrap text-white" style={{ left: hover.x, top: hover.y - 38 }}>
            {hover.text}
          </div>
        )}
      </div>
      <Controls>
        <Menu className="!top-auto bottom-full mb-2 max-h-80 overflow-y-auto" label="Generations" button={({ toggle, open }) => (
          <button type="button" className={pill} onClick={toggle} aria-expanded={open} aria-label={`${shown + 1} generations`}><Layers className="h-4 w-4" /><span className="sm:hidden">{shown + 1}</span><span className="hidden sm:inline">{shown < deepest ? `${shown + 1} of ${deepest + 1}` : shown + 1} generations</span><ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
        )}>
          {Array.from({ length: deepest }, (_, i) => deepest - i).map((g) => <MenuItem key={g} onClick={() => setGens(g)} hint={g === shown ? '✓' : undefined}>{g + 1} generations</MenuItem>)}
        </Menu>
        <Menu className="!top-auto bottom-full mb-2" label="Tree layout" button={({ toggle, open }) => (
          <button type="button" className={pill} onClick={toggle} aria-expanded={open} aria-label="Tree layout"><Network className="h-4 w-4" /><span className="hidden sm:inline">{kind === 'fan' ? 'Fan chart' : 'Pedigree chart'}</span><ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
        )}>
          <MenuItem onClick={() => setKind('fan')} hint={kind === 'fan' ? '✓' : undefined}>Fan chart</MenuItem>
          <MenuItem onClick={() => setKind('pedigree')} hint={kind === 'pedigree' ? '✓' : undefined}>Pedigree chart</MenuItem>
        </Menu>
        <ZoomPill k={view.k} onZoom={zoomBy} onFit={() => { const v = whole(); if (v) flyTo(v); }} />
      </Controls>
    </>
  );
}
