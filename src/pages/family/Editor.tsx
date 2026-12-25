import { useState, type FormEvent, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { isDate, type Artifact, type FamilyEvent, type Person, type Source, type Standing } from '../../../shared/family';
import { Button, Field, Input, Modal, Select, Toggle } from '../../components/ui';
import { pictureUrl, useFamily, type Editing } from './context';
import { uploadPicture } from './transfer';
import { toast } from '../../lib/toast';

const area = 'w-full rounded-[10px] border border-line bg-surface px-3 py-2 text-[13px] leading-5 text-ink shadow-sm focus:border-accent focus:outline-none max-md:text-[16px]';
const input = 'w-full max-md:text-[16px]';
const HINT = '1910, 1910-10-11 or c. 1910';
const newId = () => crypto.randomUUID();
const dateOk = (...d: (string | null)[]) => d.every((x) => !x || isDate(x));

export function Editor({ editing }: { editing: Editing }) {
  if (editing.kind === 'person') return <PersonForm key={editing.id ?? 'new'} editing={editing} />;
  if (editing.kind === 'event') return <EventForm key={editing.id ?? 'new'} editing={editing} />;
  return <ArtifactForm key={editing.id ?? 'new'} editing={editing} />;
}

function Form({ title, onSave, onDelete, children }: { title: string; onSave: () => Promise<boolean>; onDelete?: { ask: string; run: () => Promise<boolean> }; children: ReactNode }) {
  const { edit } = useFamily();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    try {
      if (await fn()) edit(null);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(onSave);
  };
  return (
    <Modal open onClose={() => edit(null)} title={title}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {children}
        <div className="sticky bottom-[-20px] -mx-5 -mb-5 flex items-center gap-2 border-t border-line bg-surface px-5 py-3">
          {onDelete && <Button variant="danger" disabled={busy} icon={<Trash2 className="h-4 w-4" />} onClick={() => confirm(onDelete.ask) && void run(onDelete.run)}>Delete</Button>}
          <Button className="ml-auto" onClick={() => edit(null)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}
const badDate = () => {
  toast(`Enter a year or date, such as ${HINT}.`, 'error');
  return false;
};

function PeoplePicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const { family, person } = useFamily();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-ink-2">People</span>
      <div className="flex flex-wrap gap-1.5">
        {ids.map((id) => <button key={id} type="button" aria-label={`Remove ${person(id)?.name}`} onClick={() => onChange(ids.filter((x) => x !== id))} className="rounded-full bg-surface-2 px-2.5 py-1 text-[12px] hover:line-through">{person(id)?.name} ×</button>)}
      </div>
      <Select aria-label="Add a person" className={input} value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])}>
        <option value="">Select a person…</option>
        {family.people.filter((p) => !ids.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </div>
  );
}

function PersonForm({ editing }: { editing: Extract<Editing, { kind: 'person' }> }) {
  const { family, storedFamily, person, change, openPerson } = useFamily();
  const old = editing.id ? storedFamily.people.find((p) => p.id === editing.id) : undefined;
  const child = editing.child && person(editing.child.id);
  const [p, setP] = useState<Person>(() => old ? structuredClone(old) : { id: newId(), name: '', sex: editing.child ? (editing.child.as === 'fatherId' ? 'm' : 'f') : null, born: null, died: null, fatherId: null, motherId: null, standing: 'family', story: '', notes: '', sources: [] });
  const [childOf, setChildOf] = useState('');
  const set = (x: Partial<Person>) => setP((v) => ({ ...v, ...x }));
  const source = (i: number, x: Partial<Source>) => set({ sources: p.sources.map((s, j) => (j === i ? { ...s, ...x } : s)) });
  const others = family.people.filter((x) => x.id !== p.id);
  const save = async () => {
    if (!dateOk(p.born, p.died)) return badDate();
    const ok = await change((d) => {
      const i = d.people.findIndex((x) => x.id === p.id);
      const next = { ...p, sources: p.sources.filter((s) => s.title.trim()) };
      if (i >= 0) d.people[i] = next;
      else d.people.push(next);
      const c = d.people.find((x) => x.id === (editing.child?.id ?? childOf));
      if (c) c[editing.child?.as ?? (p.sex === 'f' ? 'motherId' : 'fatherId')] = p.id;
    });
    if (ok && !old) openPerson(p.id);
    return ok;
  };
  const remove = async () => {
    const ok = await change((d) => {
      d.people = d.people.filter((x) => x.id !== p.id);
      for (const x of d.people) {
        if (x.fatherId === p.id) x.fatherId = null;
        if (x.motherId === p.id) x.motherId = null;
      }
    });
    if (ok) openPerson(null);
    return ok;
  };
  const parent = (k: 'fatherId' | 'motherId', label: string) => (
    <Field label={label}><Select className={input} value={p[k] ?? ''} onChange={(e) => set({ [k]: e.target.value || null })}><option value="">Unknown</option>{others.filter((x) => x.sex !== (k === 'fatherId' ? 'f' : 'm')).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
  );
  return (
    <Form title={old ? `Edit ${old.name}` : child ? `Add ${child.name}’s ${editing.child!.as === 'fatherId' ? 'father' : 'mother'}` : 'Add a person'} onSave={save} onDelete={old && old.id !== family.rootId ? { ask: `Remove ${old.name} and their family links from the tree?`, run: remove } : undefined}>
      <Field label="Name"><Input autoFocus required className={input} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Birth date" hint={HINT}><Input className={input} value={p.born ?? ''} onChange={(e) => set({ born: e.target.value.trimStart() || null })} /></Field>
        <Field label="Death date"><Input className={input} value={p.died ?? ''} onChange={(e) => set({ died: e.target.value.trimStart() || null })} /></Field>
        <Field label="Sex"><Select className={input} value={p.sex ?? ''} onChange={(e) => set({ sex: (e.target.value || null) as Person['sex'] })}><option value="">Unknown</option><option value="f">Female</option><option value="m">Male</option></Select></Field>
        <Field label="Evidence"><Select className={input} value={p.standing} onChange={(e) => set({ standing: e.target.value as Standing })}><option value="family">Family account</option><option value="sourced">Documented</option><option value="likely">Possible match</option><option value="unknown">Name unknown</option></Select></Field>
        {parent('fatherId', 'Father')}
        {parent('motherId', 'Mother')}
      </div>
      {!old && !editing.child && family.people.length > 0 && <Field label="Parent of" hint="Choose a child to link to this parent"><Select className={input} value={childOf} onChange={(e) => setChildOf(e.target.value)}><option value="">Select a child…</option>{family.people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>}
      <Field label="Biography"><textarea rows={5} className={area} value={p.story} onChange={(e) => set({ story: e.target.value })} /></Field>
      <Field label="Research notes"><textarea rows={3} className={area} value={p.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-ink-2">Sources</span>
        {p.sources.map((s, i) => (
          <div key={i} className="grid gap-1.5 rounded-xl bg-surface-2 p-2.5">
            <Input aria-label="Source" placeholder="Source" className={input} value={s.title} onChange={(e) => source(i, { title: e.target.value })} />
            <Input aria-label="Source link" type="url" placeholder="https://…" className={input} value={s.url ?? ''} onChange={(e) => source(i, { url: e.target.value || null })} />
            <Input aria-label="Source note" placeholder="What does this source tell us?" className={input} value={s.note ?? ''} onChange={(e) => source(i, { note: e.target.value || null })} />
          </div>
        ))}
        <Button size="sm" className="self-start" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => set({ sources: [...p.sources, { title: '', url: null, note: null }] })}>Add a source</Button>
      </div>
    </Form>
  );
}

function EventForm({ editing }: { editing: Extract<Editing, { kind: 'event' }> }) {
  const { family, change } = useFamily();
  const old = editing.id ? family.events.find((e) => e.id === editing.id) : undefined;
  const [e, setE] = useState<FamilyEvent>(() => old ? structuredClone(old) : { id: newId(), date: null, title: '', text: '', placeId: null, personIds: editing.personId ? [editing.personId] : [], artifactIds: [], story: false });
  const [place, setPlace] = useState({ name: '', region: '', lat: '', lng: '' });
  const set = (x: Partial<FamilyEvent>) => setE((v) => ({ ...v, ...x }));
  const save = async () => {
    if (!dateOk(e.date)) return badDate();
    return change((d) => {
      const next = { ...e };
      if (e.placeId === 'new') {
        next.placeId = newId();
        d.places.push({ id: next.placeId, name: place.name, region: place.region, lat: Number(place.lat), lng: Number(place.lng) });
      }
      const i = d.events.findIndex((x) => x.id === e.id);
      if (i >= 0) d.events[i] = next;
      else d.events.push(next);
    });
  };
  const doc = e.artifactIds[0] ?? '';
  return (
    <Form title={old ? 'Edit event' : 'Add an event'} onSave={save} onDelete={old && { ask: `Delete “${old.title}”?`, run: () => change((d) => { d.events = d.events.filter((x) => x.id !== e.id); }) }}>
      <Field label="Event title"><Input autoFocus required className={input} value={e.title} onChange={(x) => set({ title: x.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" hint={HINT}><Input className={input} value={e.date ?? ''} onChange={(x) => set({ date: x.target.value.trimStart() || null })} /></Field>
        <Field label="Place"><Select className={input} value={e.placeId ?? ''} onChange={(x) => set({ placeId: x.target.value || null })}><option value="">Unknown</option>{[...family.places].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}<option value="new">Add a place…</option></Select></Field>
      </div>
      {e.placeId === 'new' && (
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface-2 p-3">
          <Field label="Place"><Input required className={input} value={place.name} onChange={(x) => setPlace({ ...place, name: x.target.value })} /></Field>
          <Field label="Region or country"><Input className={input} value={place.region} onChange={(x) => setPlace({ ...place, region: x.target.value })} /></Field>
          <Field label="Latitude" hint="Use a minus sign for south"><Input required type="number" step="any" min={-90} max={90} className={input} value={place.lat} onChange={(x) => setPlace({ ...place, lat: x.target.value })} /></Field>
          <Field label="Longitude" hint="Use a minus sign for west"><Input required type="number" step="any" min={-180} max={180} className={input} value={place.lng} onChange={(x) => setPlace({ ...place, lng: x.target.value })} /></Field>
        </div>
      )}
      <Field label="Details"><textarea rows={5} className={area} value={e.text} onChange={(x) => set({ text: x.target.value })} /></Field>
      <PeoplePicker ids={e.personIds} onChange={(personIds) => set({ personIds })} />
      <Field label="Related record"><Select className={input} value={doc} onChange={(x) => set({ artifactIds: [...(x.target.value ? [x.target.value] : []), ...e.artifactIds.slice(1).filter((i) => i !== x.target.value)] })}><option value="">None</option>{family.artifacts.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</Select></Field>
      <Toggle checked={e.story} onChange={(story) => set({ story })} label="Feature this event on the timeline" />
    </Form>
  );
}

function ArtifactForm({ editing }: { editing: Extract<Editing, { kind: 'artifact' }> }) {
  const { family, change, openArtifact, endpoint } = useFamily();
  const old = editing.id ? family.artifacts.find((a) => a.id === editing.id) : undefined;
  const [a, setA] = useState<Artifact>(() => old ? structuredClone(old) : { id: newId(), title: '', date: null, kind: 'Document', description: '', text: '', source: null, personIds: editing.personId ? [editing.personId] : [], image: null, translation: '', regions: [], compare: [] });
  const [uploading, setUploading] = useState(false);
  const set = (x: Partial<Artifact>) => setA((v) => ({ ...v, ...x }));
  const source = (x: Partial<Source>) => set({ source: { title: '', url: null, note: null, ...a.source, ...x } });
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const image = await uploadPicture(file, endpoint);
      // parts marked on the old picture mean nothing on a new one
      set({ image, regions: [] });
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };
  const save = async () => {
    if (!dateOk(a.date)) return badDate();
    if (uploading) {
      toast('Wait for the image to finish uploading, then save.', 'error');
      return false;
    }
    const ok = await change((d) => {
      const i = d.artifacts.findIndex((x) => x.id === a.id);
      if (i >= 0) d.artifacts[i] = a;
      else d.artifacts.push(a);
    });
    if (ok && !old) openArtifact(a.id);
    return ok;
  };
  const remove = async () => {
    const ok = await change((d) => {
      d.artifacts = d.artifacts.filter((x) => x.id !== a.id);
      for (const x of d.artifacts) x.compare = x.compare.filter((c) => c.artifactId !== a.id);
      for (const e of d.events) e.artifactIds = e.artifactIds.filter((x) => x !== a.id);
    });
    if (ok) openArtifact(null);
    return ok;
  };
  return (
    <Form title={old ? 'Edit record' : 'Add a record'} onSave={save} onDelete={old && { ask: `Delete “${old.title}”?`, run: remove }}>
      <Field label="Photo or scan" hint="If you leave this blank, the record opens with the text below.">
        {a.image && <img src={pictureUrl(a.image, endpoint)} alt="" className="max-h-40 self-start rounded-lg" />}
        <input type="file" accept="image/*" onChange={(e) => void pick(e.target.files?.[0])} className="text-[13px] file:mr-3 file:h-9 file:rounded-[10px] file:border-0 file:bg-surface-2 file:px-3 file:text-[13px]" />
        {uploading && <span className="text-[12px] text-muted">Uploading…</span>}
      </Field>
      <Field label="Title"><Input required className={input} value={a.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Type" hint="Choose “Portrait” for a profile photo."><Input className={input} list="artifact-kinds" value={a.kind} onChange={(e) => set({ kind: e.target.value })} /></Field>
        <datalist id="artifact-kinds">{['Portrait', 'Photograph', 'Letter', 'Certificate', 'Record', 'Newspaper'].map((k) => <option key={k} value={k} />)}</datalist>
        <Field label="Date" hint={HINT}><Input className={input} value={a.date ?? ''} onChange={(e) => set({ date: e.target.value.trimStart() || null })} /></Field>
      </div>
      <Field label="Description"><textarea rows={3} className={area} value={a.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      <Field label="Original text"><textarea rows={4} className={area} value={a.text} onChange={(e) => set({ text: e.target.value })} /></Field>
      <Field label="English translation"><textarea rows={3} className={area} value={a.translation} onChange={(e) => set({ translation: e.target.value })} /></Field>
      <PeoplePicker ids={a.personIds} onChange={(personIds) => set({ personIds })} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Source"><Input className={input} value={a.source?.title ?? ''} onChange={(e) => source({ title: e.target.value })} /></Field>
        <Field label="Source link"><Input type="url" className={input} value={a.source?.url ?? ''} onChange={(e) => source({ url: e.target.value || null })} /></Field>
      </div>
    </Form>
  );
}
