import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import './story.css';
import { BookOpen, ChevronDown, Download, FileText, Printer, ArrowUpRight, ZoomIn } from 'lucide-react';
import type { Artifact, Family } from '../../../shared/family';
import { Menu, MenuItem } from '../../components/ui';
import { Controls, pictureUrl, useFamily } from './context';
import { download } from './transfer';
import { WijngaardsResource } from './WijngaardsResource';

/** *italics* and [[id|words]] in a chapter's text. */
function useRich() {
  const { person, openPerson } = useFamily();
  return (text: string): ReactNode[] =>
    text.split(/(\[\[[^\]]+\]\]|\*[^*]+\*)/).map((t, i) => {
      if (t.startsWith('[[')) {
        const [id, words] = t.slice(2, -2).split('|');
        const p = person(id!);
        return p ? <button key={i} type="button" onClick={() => openPerson(p.id)} className="reader-name">{words ?? p.name}</button> : (words ?? id);
      }
      return t.length > 2 && t.startsWith('*') && t.endsWith('*') ? <em key={i}>{t.slice(1, -1)}</em> : t;
    });
}
const plain = (f: Family, text: string) => text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, id: string, words?: string) => words ?? f.people.find((p) => p.id === id)?.name ?? id);
type ChapterGuide = {part: string; records: Artifact[]; images: Artifact[]; caption: string};
const num = (i: number) => String(i+1).padStart(2,'0');
const title = 'The names they carry';
const markdown = (f: Family, guide: ChapterGuide[]) => {
  const out = ['# '+title, '*'+f.title+'*'];
  let part = '';
  for(const [i,c] of f.chapters.entries()) {
    const g = guide[i];
    if (g.part !== part) out.push('## '+(part=g.part));
    out.push('### '+num(i)+' · '+c.title);
    const line = [c.line, c.year].filter(Boolean).join(' · ');
    if (line) out.push('*'+line+'*');
    out.push(plain(f,c.body));
    const citations = g.records.map(a=>{
      const s = a.source;
      const label = a.title+' · '+(s?.title || a.kind);
      return '- '+(s?.url ? '['+label+']('+s.url+')' : label);
    });
    if (citations.length) out.push('**Records**\n\n'+citations.join('\n'));
  }
  return out.join('\n\n');
};

function Facsimile({items, caption, cover=false}:{items:Artifact[]; caption:string; cover?:boolean}) {
  const { endpoint,openArtifact }=useFamily();
  const [unavailable, setUnavailable] = useState<Set<string>>(() => new Set());
  const pictures = items.filter(a => a.image && !unavailable.has(a.image));
  if (!pictures.length) return null;
  return <figure className={cover?'reader-cover':'reader-leaf'}>
    <div>{pictures.map(a=><button type="button" key={a.id} onClick={()=>openArtifact(a.id)} aria-label={'Examine '+a.title}>
      <img src={pictureUrl(a.image!, endpoint)} alt={a.title} onError={() => setUnavailable(prev => new Set(prev).add(a.image!))} />
      <span className="no-print"><ZoomIn size={15}/></span>
    </button>)}</div>
    {caption && <figcaption>{caption}</figcaption>}
  </figure>;
}

export function WijngaardsSummary(){
  const {family,openArtifact,reading}=useFamily();
  const rich=useRich();
  const chapters=family.chapters;
  const [params,setParams]=useSearchParams();
  const selected=params.get('chapter');
  const [now,setNow]=useState(-1);
  const scroller=useRef<HTMLDivElement>(null);
  const heads=useRef<(HTMLElement|null)[]>([]);
  const rail=useRef<HTMLElement>(null);
  const artifacts=useMemo(()=>new Map(family.artifacts.map(a=>[a.id,a])),[family.artifacts]);
  const cover=artifacts.get('ville0');
  // The owner can change a chapter or remove a document independently of the reading guide.
  const guide=useMemo(()=> {
    const resolve=(ids?:string[]) => Array.isArray(ids)
      ? [...new Set(ids)].map(id=>artifacts.get(id)).filter((a):a is Artifact=>!!a)
      : [];
    return chapters.map(({id}):ChapterGuide=>{
      const meta=reading?.[id];
      return {
        part:meta?.part?.trim() || 'Family history',
        records:resolve(meta?.records),
        images:resolve(meta?.images).filter(a=>a.image),
        caption:meta?.caption || ''
      };
    });
  },[chapters,reading,artifacts]);
  const sections=[...new Set(guide.map(g=>g.part))];
  const move=(i:number)=>{
    const el=scroller.current;
    if(!el)return;
    const target=heads.current[i];
    el.scrollTop=target?Math.max(0,el.scrollTop+target.getBoundingClientRect().top-el.getBoundingClientRect().top-93):0;
    setNow(i);
  };
  const visit=(i:number)=>{
    const q=new URLSearchParams(params);
    const id=chapters[i]?.id;
    if(id)q.set('chapter',id);else q.delete('chapter');
    if((id??null)===selected)move(i);
    else setParams(q);
  };
  useEffect(()=>{
    move(chapters.findIndex(c=>c.id===selected));
  },[selected,chapters]);
  useEffect(()=>{
    const el=scroller.current;
    if (!el) return;
    const sync=()=>{
      const top=el.getBoundingClientRect().top+Math.min(190,el.clientHeight*.35);
      const at=heads.current.findLastIndex(h=>h && h.getBoundingClientRect().top<=top);
      setNow(el.scrollTop+el.clientHeight >= el.scrollHeight-4 ? chapters.length-1 : at);
    };
    el.addEventListener('scroll',sync,{passive:true});
    return ()=>el.removeEventListener('scroll',sync);
  },[chapters]);
  useEffect(()=>{
    const n=rail.current;
    const link=n?.querySelector<HTMLElement>('[aria-current="location"]');
    if(n&&link){
      const offset=link.getBoundingClientRect().top-n.getBoundingClientRect().top;
      if(offset<20 || offset>n.clientHeight-45) n.scrollTop+=offset-n.clientHeight*.45;
      if(now<0)n.scrollTop=0;
    }
  },[now]);
  if (!chapters.length) return <div className="reader print-all">
    <article className="reader-heading"><h1 className="serif">{family.title}</h1>
      <p>The family history has no chapters yet.</p>
    </article>
  </div>;
  return <>
    <div ref={scroller} className="reader print-all">
      <article>
        <header className="reader-heading">
          <div className="reader-overline">{family.title} &nbsp; / &nbsp; A family history</div>
          <h1 className="serif">{title}</h1>
          {cover?.image && <Facsimile cover items={[cover]} caption="Neufchâteau, seen from a distance. The two churches on the skyline both have a place in this story."/>}
          <p className="reader-hint no-print">Select an underlined name to meet the person.{guide.some(g=>g.records.length || g.images.length) && ' Open a clipping or a chapter’s records to see the evidence.'}</p>
          <div className="no-print flex flex-wrap gap-x-6 text-left">
            <WijngaardsResource kind="guide" />
            <WijngaardsResource kind="book" />
          </div>
        </header>
        {chapters.map((c,i)=>{
          const g=guide[i];
          const first=!i||g.part!==guide[i-1].part;
          const paragraphs=c.body.split(/\n\n+/);
          return <section key={c.id} ref={x=>void(heads.current[i]=x)} id={'chapter-'+c.id}>
            {first && <div className="reader-part"><span>Part {sections.indexOf(g.part)+1}</span> {g.part}</div>}
            <div className="reader-overline">{[num(i),c.line,c.year].filter(Boolean).join(' · ')}</div>
            <h2 className="serif">{c.title}</h2>
            {paragraphs.map((t,j)=><div key={j}>
              <p className={'reader-body serif'+(t.startsWith('3116 ')?' reader-roll':'')}>{rich(t)}</p>
              {j===(c.id==='paper' && paragraphs.length>1 ? 1 : 0)&&g.images.length>0&&<Facsimile items={g.images} caption={g.caption}/>}
            </div>)}
            {(c.id==='paris-family' || c.id==='garbe-henry') && <WijngaardsResource kind="guide" />}
            {g.records.length>0 && <details className="reader-evidence no-print">
              <summary>Records for this chapter <span>{g.records.length}</span></summary>
              {g.records.map(a=><button key={a.id} type="button" onClick={()=>openArtifact(a.id)}>
                <span>{a.title}<small>{a.source?.title ?? a.kind}</small></span><ArrowUpRight size={16}/>
              </button>)}
            </details>}
            <div className="hidden print:block text-xs">{g.records.map(a=>a.source?.title||a.title).join('  ·  ')}</div>
          </section>;
        })}
        <footer className="reader-end">
          <h2 className="serif">A note on the sources</h2>
          <p>Family memories supply the familiar names and the connections closest to home. For earlier generations, the records include civil and parish indexes, newspaper announcements, census transcriptions and published genealogies. An entry can establish a date without proving who someone’s parents were.</p>
          {chapters.some(c=>c.id==='garbe-henry') && <p>The family supplied the names of Nicole’s parents. Their identification with the couple who married in La Rochelle in 1940 is provisional. The earlier branches depend on that match.</p>}
          <p>The link between the Paris family and the Dutch couple in the 1969 notice remains probable. The accounts of Java draw on John Wijngaards’s memoirs and albums alongside wartime records.</p>
          <button type="button" className="no-print underline" onClick={()=>visit(-1)}>Return to the beginning ↑</button>
        </footer>
      </article>
    </div>
    <nav ref={rail} aria-label="Story contents" className="no-print reader-rail">
      <button type="button" className="serif reader-start" aria-current={now===-1?'location':undefined} onClick={()=>visit(-1)}>{title}</button>
      {sections.map((s,k)=><div key={s}>
        <h3>{k+1} &nbsp; {s}</h3>
        {chapters.map((c,i)=>guide[i].part===s&&<button type="button" key={c.id} aria-current={i===now?'location':undefined} onClick={()=>visit(i)}>
          <span>{num(i)}</span>{c.title}
        </button>)}
      </div>)}
    </nav>
    <Controls>
      <label className="pill reader-picker">
        <BookOpen size={16}/> <span>Contents {now>=0?num(now)+' / '+chapters.length:''}</span>
        <select aria-label="Go to chapter" value={now} onChange={e=>visit(Number(e.currentTarget.value))}>
          <option value={-1}>{title}</option>
          {sections.map(s=><optgroup key={s} label={s}>{chapters.map((c,i)=>guide[i].part===s&&<option key={c.id} value={i}>{num(i)} · {c.title}</option>)}</optgroup>)}
        </select>
      </label>
      <Menu className="!top-auto bottom-full mb-2" label="Print or download the family story" button={({ toggle, open }) => (
        <button type="button" onClick={toggle} aria-label="Print or download" aria-expanded={open} className="pill flex h-10 items-center gap-2 px-4 text-[12.5px]"><Download className="h-4 w-4" /><span className="hidden sm:inline">Print or download</span><ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
      )}>
        <WijngaardsResource menu kind="book" />
        <MenuItem icon={<Printer />} onClick={() => setTimeout(() => window.print(), 50)}>Print or save as PDF</MenuItem>
        <MenuItem icon={<FileText />} onClick={() => download(title+'.md', markdown(family,guide), 'text/markdown')}>Story with sources (.md)</MenuItem>
      </Menu>
    </Controls>
  </>;
}
