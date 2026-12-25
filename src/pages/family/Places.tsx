import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { Calendar, ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { byDate, showDate, yearOf, type FamilyEvent, type Person, type Place } from '../../../shared/family';
import { Menu, MenuItem } from '../../components/ui';
import worldUrl from '../../assets/world-50m.json?url';
import { Avatar, Controls, ZoomPill, useFamily } from './context';
import { roundButton, SidePanel } from './PersonPanel';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** An outline that crosses the date line, carried on past it rather than jumping back across the world. */
function unwrap(ring: number[][]): number[][] {
  let shift = 0;
  const out = ring.map(([x, y], i) => {
    const d = i ? x! - ring[i - 1]![0]! : 0;
    if (Math.abs(d) > 180) shift -= Math.sign(d) * 360;
    return [x! + shift, y!];
  });
  // one that goes all the way round (Antarctica) has no other side to carry on to
  return shift === 0 ? out : ring;
}

/** Where it happened. The map is drawn from public-domain outlines kept with the app, so no map service learns the family's places. */
export function Places({ selected, onSelect }: { selected: string | null; onSelect: (id: string | null) => void }) {
  const { family } = useFamily();
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [zoom, setZoom] = useState(3);
  const [failed, setFailed] = useState(false);
  const [century, setCentury] = useState<number | null>(null);
  const eventsAt = useMemo(() => {
    const out = new Map<string, FamilyEvent[]>();
    for (const e of family.events) {
      if (!e.placeId || (century != null && Math.floor((yearOf(e.date) ?? -1) / 100) !== century)) continue;
      out.set(e.placeId, [...(out.get(e.placeId) ?? []), e]);
    }
    return out;
  }, [family, century]);
  const centuries = [...new Set(family.events.filter((e) => e.placeId && e.date).map((e) => Math.floor(yearOf(e.date)! / 100)))].sort((a, b) => a - b);
  const shown = useMemo(() => family.places.filter((p) => eventsAt.has(p.id)), [family, eventsAt]);
  const all = useRef(family.places);
  all.current = shown;
  const whole = (m: L.Map) => {
    if (all.current.length) m.fitBounds(L.latLngBounds(all.current.map((p) => [p.lat, p.lng])), { paddingTopLeft: [50, 90], paddingBottomRight: [50, 110], maxZoom: 7 });
    else m.setView([10, 15], 2);
  };

  useEffect(() => {
    if (!box) return;
    const m = L.map(box, { zoomControl: false, attributionControl: false, minZoom: 2, maxZoom: 9, zoomSnap: 0.5, worldCopyJump: false, maxBounds: [[-75, -200], [85, 200]], preferCanvas: true });
    whole(m);
    setZoom(m.getZoom());
    m.on('zoomend', () => setZoom(m.getZoom()));
    setMap(m);
    let gone = false;
    fetch(worldUrl)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((world: Topology) => {
        if (gone) return;
        const countries = world.objects.countries as GeometryCollection;
        const land = feature(world, world.objects.land as GeometryCollection);
        for (const f of land.features) if (f.geometry.type === 'MultiPolygon') f.geometry.coordinates = f.geometry.coordinates.map((p) => p.map(unwrap));
        L.geoJSON(land, { interactive: false, style: { stroke: true, color: '#c5cfcc', weight: 0.8, fillColor: '#f8f7f2', fillOpacity: 1 } }).addTo(m);
        L.geoJSON(mesh(world, countries, (a, b) => a !== b), { interactive: false, style: { color: '#dcdcd2', weight: 0.8 } }).addTo(m);
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      m.remove();
      setMap(null);
    };
  }, [box]);

  // places too close to tell apart at this zoom share a dot, until you're close enough
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  useEffect(() => {
    if (!map) return;
    const clusters: { places: Place[]; at: L.Point }[] = [];
    const count = (p: Place) => eventsAt.get(p.id)!.length;
    for (const p of [...shown].sort((a, b) => count(b) - count(a))) {
      const at = map.project([p.lat, p.lng], zoom);
      const near = clusters.find((c) => c.at.distanceTo(at) < 40);
      if (near) near.places.push(p);
      else clusters.push({ places: [p], at });
    }
    const group = L.layerGroup().addTo(map);
    for (const c of clusters) {
      const n = c.places.reduce((s, p) => s + count(p), 0);
      const size = Math.min(44, 24 + Math.log2(n + 1) * 4);
      const on = c.places.some((p) => p.id === selected);
      const name = c.places.length > 1 ? `${c.places[0]!.name} +${c.places.length - 1}` : c.places[0]!.name;
      L.marker([c.places[0]!.lat, c.places[0]!.lng], { icon: L.divIcon({ className: '', iconSize: [size, size], html: `<div class="place-dot${on ? ' on' : ''}">${n}</div>` }), alt: `${name}: ${n} event${n === 1 ? '' : 's'}`, keyboard: true })
        .bindTooltip(esc(name), { permanent: true, direction: 'bottom', offset: [0, size / 2 - 4], className: 'place-name' })
        .on('click', () => {
          if (c.places.length > 1 && map.getZoom() < 9) map.flyToBounds(L.latLngBounds(c.places.map((p) => [p.lat, p.lng])), { padding: [120, 120], maxZoom: 9, duration: 0.7 });
          else selectRef.current(c.places[0]!.id);
        })
        .addTo(group);
    }
    return () => void group.remove();
  }, [map, zoom, shown, eventsAt, selected]);

  const place = family.places.find((p) => p.id === selected);
  useEffect(() => {
    if (!map || !place) return;
    const z = Math.max(map.getZoom(), 6.5);
    const wide = map.getSize().x >= 768;
    // left of the panel, or above the sheet
    map.flyTo(map.unproject(map.project([place.lat, place.lng], z).add(wide ? [200, 0] : [0, map.getSize().y * 0.3]), z), z, { duration: 0.8 });
  }, [map, place]);

  return (
    <>
      <div ref={setBox} className="absolute inset-0 isolate" aria-label="Family history map" />
      {failed && <p className="pill absolute top-20 left-1/2 z-10 -translate-x-1/2 px-4 py-2 text-[12.5px]">Map boundaries are unavailable. You can still select a place.</p>}
      <p className="pointer-events-none absolute bottom-1 left-1/2 z-10 -translate-x-1/2 text-[10px] text-muted max-lg:hidden">Natural Earth</p>
      <Controls>
        <Menu className="!top-auto bottom-full mb-2" label="Years" button={({ toggle, open }) => (
          <button type="button" onClick={toggle} aria-expanded={open} className="pill flex h-10 items-center gap-2 px-3.5 text-[12.5px] whitespace-nowrap"><Calendar className="h-4 w-4" />{century == null ? 'All years' : `${century}00s`}<ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
        )}>
          <MenuItem onClick={() => setCentury(null)} hint={century == null ? '✓' : undefined}>All years</MenuItem>
          {centuries.map((c) => <MenuItem key={c} onClick={() => setCentury(c)} hint={century === c ? '✓' : undefined}>{c}00s</MenuItem>)}
        </Menu>
        <ZoomPill k={2 ** (zoom - 6)} onZoom={(f) => map?.setZoom(map.getZoom() + (f > 1 ? 1 : -1))} onFit={() => map && whole(map)} />
      </Controls>
      {place && <PlacePanel key={place.id} place={place} events={eventsAt.get(place.id) ?? []} onClose={() => onSelect(null)} />}
    </>
  );
}

function PlacePanel({ place, events, onClose }: { place: Place; events: FamilyEvent[]; onClose: () => void }) {
  const { connection, relationshipHeading, person, openPerson } = useFamily();
  const [filter, setFilter] = useState('');
  const by = new Map<string, FamilyEvent[]>();
  for (const e of [...events].sort((a, b) => byDate(a.date, b.date))) for (const id of e.personIds) by.set(id, [...(by.get(id) ?? []), e]);
  const years = events.map((e) => yearOf(e.date)).filter((y): y is number => y != null);
  const text = filter.trim().toLowerCase();
  const rows = [...by].map(([id, list]) => ({ p: person(id) as Person, list })).filter(({ p, list }) => !text || `${p.name} ${list.map((e) => `${e.title} ${showDate(e.date)}`).join(' ')}`.toLowerCase().includes(text));
  return (
    <SidePanel label={place.name} onClose={onClose}>
      <header className="flex h-14 shrink-0 items-center justify-end px-4"><button type="button" className={roundButton} aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></button></header>
      <div className="flex-1 overflow-y-auto px-5 pb-10">
        <h2 className="serif text-[30px] leading-8">{place.name}</h2>
        <p className="mt-1.5 text-[13px]">{[place.region, years.length === events.length && years.length && (Math.min(...years) === Math.max(...years) ? years[0] : `${Math.min(...years)} – ${Math.max(...years)}`)].filter(Boolean).join(' · ')}</p>
        <p className="text-[12px] text-muted">{by.size} {by.size === 1 ? 'person' : 'people'} · {events.length} event{events.length === 1 ? '' : 's'}</p>
        <h3 className="serif mt-6 text-[19px]">People and events</h3>
        <p className="mt-1 text-[12px] text-muted">{relationshipHeading}</p>
        <label className="mt-2 flex h-9 items-center gap-2 rounded-xl bg-surface-2 px-3 text-muted"><Search className="h-4 w-4" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search by name, year or event" aria-label="Search by name, year or event" className="w-full bg-transparent text-[13px] text-ink outline-none max-md:text-[16px]" /></label>
        <ul className="mt-2 divide-y divide-line">
          {rows.map(({ p, list }) => (
            <li key={p.id} className="py-3.5">
              <button type="button" onClick={() => openPerson(p.id)} className="flex w-full items-center gap-3 text-left">
                <Avatar person={p} size={34} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium">{p.name}</span><span className="block text-[12px] text-muted">{connection(p).label}</span></span>
                <ChevronRight className="h-4 w-4 text-muted" />
              </button>
              {list.map((e) => <p key={e.id} className="mt-2 pl-[46px] text-[12.5px]">{[showDate(e.date) || 'Date unknown', e.title].filter(Boolean).join(' · ')}</p>)}
            </li>
          ))}
          {!rows.length && <li className="py-4 text-[13px] text-muted">{text ? 'No matching results.' : 'No family members linked to this place.'}</li>}
        </ul>
      </div>
    </SidePanel>
  );
}
