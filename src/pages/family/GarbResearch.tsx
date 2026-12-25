import { ArrowLeft, ArrowUpRight, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useFamily } from './context';

// Keep the Givatayim household separate. Neither the Haifa entry nor the
// memoir establishes a parent or sibling link to the French family.
export function GarbResearch() {
  const { base, family, person, openPerson, openArtifact } = useFamily();
  const link = 'inline-flex min-h-10 items-center gap-1 text-sm text-accent underline underline-offset-4';
  const names = (...ids: string[]) => <div className="flex flex-wrap justify-center gap-2">
    {ids.map(id => {
      const p = person(id);
      return p && <button key={id} type="button" className="min-h-11 rounded-xl bg-surface-2 px-3 py-2 hover:bg-surface-3" onClick={()=>openPerson(id)}>
        <span className="serif block text-xl">{p.name}</span>
        {p.otherNames?.[0] && <bdi className="block text-xs text-ink-2">{p.otherNames[0]}</bdi>}
      </button>;
    })}
  </div>;
  const records = (...ids: string[]) => <ul className="mt-3 divide-y divide-line border-t border-line text-left">
    {ids.map(id => {
      const record = family.artifacts.find(a => a.id === id);
      return record && <li key={id}>
        <button type="button" className="flex min-h-11 w-full items-center gap-2 py-2 text-left text-sm text-accent hover:underline" onClick={()=>openArtifact(id)}>
          <FileText size={15} className="shrink-0"/>{record.title}
          <span className="ml-auto text-xs tabular-nums text-ink-2">{record.date?.slice(0,4)}</span>
        </button>
      </li>;
    })}
  </ul>;
  const read = (chapter: string) => {
    const c = family.chapters.find(ch => ch.id === chapter);
    return c && <Link className={link} to={base+'/summary?chapter='+chapter}>{c.title} <ArrowUpRight size={14}/></Link>;
  };
  return <section aria-label="Arnold’s family research" className="absolute inset-0 overflow-y-auto px-3 pb-36 pt-24 sm:px-6 lg:pt-12">
    <div className="mx-auto max-w-4xl text-center">
      <Link to={base+'?branch=nicole'} className={link}><ArrowLeft size={14}/> Nicole’s family</Link>
      <h1 className="serif mx-auto mt-2 text-balance text-4xl sm:text-5xl">Who were Nicole’s cousins in Israel?</h1>
      <p className="mx-auto my-5 max-w-2xl text-balance leading-6 text-ink-2">
        A family tree gives Arnold a brother named Nikola Garb. In Givatayim, a pilot’s sister called their father Nikola–Nissan.
        If he was the brother of Nicole’s father, the two children would be Nicole’s first cousins. That link is still unproven.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <article className="rounded-2xl border border-line-strong px-4 py-5 sm:px-6">
          <h2 className="serif text-3xl">The couple in Rochefort</h2>
          <p className="mb-4 mt-2 text-sm text-ink-2">France · A widow’s entry in 1964</p>
          {names('ga-2','ga-3')}
          <p className="my-4 text-left text-sm leading-6 text-ink-2">
            The register calls Frida a doctor and the widow of Moïse. Four years later, Arnauld Garbe appears in the same neighbourhood with Jacqueline Henry named as his wife.
          </p>
          <p className="mb-2 text-sm text-ink-2">Two sons proposed by one family tree</p>
          {names('garde-f','ga-nikola')}
          {records('frida-rochefort','arnold-rochefort','garb-brothers')}
          <Link className={link} to={base+'?branch=garde-f'}>Arnold’s ancestral chart <ArrowUpRight size={14}/></Link>
        </article>
        <article className="rounded-2xl border border-line-strong px-4 py-5 sm:px-6">
          <h2 className="serif text-3xl">The family in Givatayim</h2>
          <p className="mb-4 mt-2 text-sm text-ink-2">Israel · Possible relatives</p>
          {names('il-nisan','il-leah')}
          <blockquote className="my-4">
            <p dir="rtl" lang="he" className="text-sm text-ink-2">ההורים שלי היו לאה וניקולה – ניסן.</p>
            <p className="serif mt-1 text-xl italic">“My parents were Leah and Nikola–Nissan.”</p>
            <footer className="mt-1 text-xs text-ink-2">Naomi Leon, writing about her younger brother</footer>
          </blockquote>
          {names('il-moshe')}
          <p className="mt-2 text-sm text-ink-2">Pilot · 1954–1976</p>
          {records('naomi-account','moshe-givatayim','moshe-grove')}
        </article>
      </div>
      <div className="mx-auto my-7 max-w-2xl">
        <h2 className="serif text-3xl">A third clue in Haifa</h2>
        <p className="mt-3 text-left leading-7 text-ink-2">
          Row 67 in the 1928–29 register lists <strong>Nisan Garb, son of Moshe</strong>. That matches the two names in Arnold’s family tree.
          The row gives no mother or birthplace. We cannot yet tell if this was the father from Givatayim.
        </p>
        {records('nisan-haifa')}
        <p className="mt-4 text-left leading-7 text-ink-2">
          Two records could settle the question. Arnauld’s Toulouse birth entry could identify his parents.
          A marriage or immigration record naming the Israeli father’s mother as Frida Levikoff would tie the families much more closely together.
        </p>
        <h2 className="serif mb-2 mt-7 text-3xl">Behind the names</h2>
        <div className="flex flex-col items-center">{read('frida-doctor')}{read('arnold-officer')}{read('garb-israel')}</div>
        <p className="mb-2 mt-5 text-sm text-ink-2">Frida’s possible parents</p>
        {names('ga-6','ga-7')}
        {records('rodnya-name','garb-plunge','plunge-books','garbe-thesis')}
      </div>
    </div>
  </section>;
}
