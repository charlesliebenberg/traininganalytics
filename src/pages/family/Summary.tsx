import { useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ChevronDown, Download, FileText, Printer } from 'lucide-react';
import type { Chapter, Family } from '../../../shared/family';
import { Menu, MenuItem } from '../../components/ui';
import { Controls, useFamily } from './context';
import { download } from './transfer';

/** *italics* and [[id|words]] in a chapter's text. */
function useRich() {
  const { person, openPerson } = useFamily();
  return (text: string): ReactNode[] =>
    text.split(/(\[\[[^\]]+\]\]|\*[^*]+\*)/).map((t, i) => {
      if (t.startsWith('[[')) {
        const [id, words] = t.slice(2, -2).split('|');
        const p = person(id!);
        return p ? <button key={i} type="button" onClick={() => openPerson(p.id)} className="inline text-left underline decoration-[#c9cabd] decoration-1 underline-offset-4 hover:decoration-ink">{words ?? p.name}</button> : (words ?? id);
      }
      return t.length > 2 && t.startsWith('*') && t.endsWith('*') ? <em key={i}>{t.slice(1, -1)}</em> : t;
    });
}
export const plain = (f: Family, text: string) => text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, id: string, words?: string) => words ?? f.people.find((p) => p.id === id)?.name ?? id);
const markdown = (f: Family) => [`# ${f.title}`, ...f.chapters.map((c) => `## ${c.title}\n\n*${[c.line, c.year].filter(Boolean).join(' · ')}*\n\n${plain(f, c.body)}`)].join('\n\n');

/** The family's story, written out in chapters. */
export function Summary() {
  const { family } = useFamily();
  const rich = useRich();
  const [now, setNow] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const heads = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const h = () => {
      const top = el.getBoundingClientRect().top + el.clientHeight * 0.35;
      const at = heads.current.findLastIndex((x) => x && x.getBoundingClientRect().top <= top);
      setNow(Math.max(0, at));
    };
    el.addEventListener('scroll', h, { passive: true });
    return () => el.removeEventListener('scroll', h);
  }, []);
  return (
    <>
      <div ref={scroller} className="print-all absolute inset-0 overflow-y-auto bg-white">
        <article className="serif mx-auto max-w-[600px] px-6 pt-28 pb-44">
          <h1 className="text-center text-[42px] leading-[46px] sm:text-[58px] sm:leading-[62px]">{family.title}</h1>
          <hr className="mx-auto my-12 w-10 border-line-strong" />
          {!family.chapters.length && <p className="text-center text-[19px] text-muted">The family history has no chapters yet.</p>}
          {family.chapters.map((c: Chapter, i) => (
            <section key={c.id} ref={(x) => void (heads.current[i] = x)} className="mb-20 scroll-mt-24">
              <p className="text-center text-[15px] text-accent italic">{[c.line, `Chapter ${i + 1}`, c.year].filter(Boolean).join(' · ')}</p>
              <h2 className="mt-1 mb-6 text-center text-[28px] leading-9">{c.title}</h2>
              {c.body.split(/\n\n+/).map((t, j) => <p key={j} className="mb-5 text-[18.5px] leading-[30px]">{rich(t)}</p>)}
            </section>
          ))}
        </article>
      </div>
      <nav aria-label="Table of contents" className="no-print absolute top-1/2 left-5 hidden -translate-y-1/2 flex-col lg:flex">
        {family.chapters.map((c, i) => (
          <button key={c.id} type="button" aria-label={c.title} aria-current={now === i} onClick={() => heads.current[i]?.scrollIntoView({ behavior: 'smooth' })} className="group flex h-4 items-center gap-3">
            <span className={clsx('h-px transition-all', now === i ? 'w-5 bg-ink' : 'w-3 bg-[#a9ab9d] group-hover:w-5')} />
            <span className="rounded-full bg-[#1d1e1a] px-2.5 py-0.5 text-[11px] whitespace-nowrap text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">{c.title}</span>
          </button>
        ))}
      </nav>
      <Controls>
        <Menu className="!top-auto bottom-full mb-2" label="Print or download the family story" button={({ toggle, open }) => (
          <button type="button" onClick={toggle} aria-expanded={open} className="pill flex h-10 items-center gap-2 px-4 text-[12.5px]"><Download className="h-4 w-4" />Print or download<ChevronDown className="h-3.5 w-3.5 text-muted" /></button>
        )}>
          <MenuItem icon={<Printer />} onClick={() => setTimeout(() => window.print(), 50)}>Print or save as PDF</MenuItem>
          <MenuItem icon={<FileText />} onClick={() => download(`${family.title}.md`, markdown(family), 'text/markdown')}>Download as Markdown</MenuItem>
        </Menu>
      </Controls>
    </>
  );
}
