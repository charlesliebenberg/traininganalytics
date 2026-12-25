import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, MapPin } from 'lucide-react';
import { useFamily } from './context';
import { WijngaardsResource } from './WijngaardsResource';
import type { Person } from '../../../shared/family';

// Keep Nicole’s siblings and descendants visible alongside both ancestral charts.
// These rows come from the parent links, not from an extra copy of the tree.
export function NicoleFamily({ selected }: { selected: string | null }) {
  const { base, family, person, openPerson, openArtifact } = useFamily();
  const nicole = person('nicole')!;
  const parentsOf = (child: Person) => [child.fatherId, child.motherId].map(id => id ? person(id) : undefined).filter((p): p is Person => !!p);
  const parents = parentsOf(nicole);
  const siblings = family.people.filter(p => p.id !== nicole.id && parents.some(parent =>
    p.fatherId === parent.id || p.motherId === parent.id));
  const childrenOf = (id: string) => family.people.filter(p => p.fatherId === id || p.motherId === id);
  const children = childrenOf(nicole.id);
  const has = (id: string) => family.artifacts.some(a => a.id === id);
  const traced = has('garbe-wedding') && parents.some(p => p.fatherId || p.motherId);
  const name = (p: Person) => {
    const short = p.name.replace('Nicole’s unnamed sibling ', 'Unnamed ');
    return <button key={p.id} type="button" onClick={() => openPerson(p.id)} title={p.name} aria-label={p.name}
      className={'min-h-10 rounded-full px-3 py-2 text-sm transition-colors hover:underline ' + (p.id === selected || (!selected && p === nicole)
        ? 'bg-inverse text-inverse-ink' : 'bg-surface-2 hover:bg-surface-3')}>
      {short.includes('Unnamed ') ? short : short.split(' ')[0]}
    </button>;
  };
  const branch = <div aria-hidden className="mx-auto h-5 w-px bg-line-strong"/>;
  const linkStyle = 'inline-flex min-h-10 items-center gap-1 text-sm text-accent underline underline-offset-4';
  return <section aria-label="Nicole’s family" className="absolute inset-0 overflow-y-auto px-3 pb-32 pt-28 sm:px-6 lg:pt-9">
    <div className="mx-auto max-w-4xl text-center">
      <Link to={base} className={linkStyle}><ArrowLeft size={15}/> Full family tree</Link>
      <h1 className="serif mt-1 text-4xl sm:text-5xl">Nicole’s family</h1>
      {has('nic-versailles') && <Link to={base+'/places?at=versailles&branch=nicole'} className={linkStyle}>
        <MapPin size={15}/> Nicole grew up in Versailles
      </Link>}
      {traced && <div className="mx-auto mb-4 mt-2 max-w-2xl text-sm leading-6 text-ink-2">
        <p>Nicole’s parents were Jacqueline and Arnold Garbe. A
          {' '}<button className="text-accent underline underline-offset-2" onClick={()=>openArtifact('garbe-wedding')}>1940 marriage announcement</button>
          {' '}pairs Jacqueline Henry with Sergeant Arnauld Garbe. Two trees list seven unnamed children.
          The link to Nicole and the earlier generations is provisional.</p>
        {has('naomi-account') && <div className="mt-3">
          <Link to={base+'/groups?line=garb'} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-inverse px-4 py-2 text-inverse-ink">
            Arnold’s family and the cousins in Israel <ArrowUpRight size={15} className="shrink-0"/>
          </Link>
        </div>}
        <Link className={linkStyle} to={base+'/summary?chapter=garbe-henry'}>Read the La Rochelle story <ArrowUpRight size={15}/></Link>
      </div>}
      {traced && <h2 className="serif mb-3 text-2xl">Possible grandparents</h2>}
      <div className="mx-auto grid max-w-2xl grid-cols-2 gap-x-3 sm:gap-x-5">
        {parents.map(p => {
          const earlier = parentsOf(p);
          const father = p.id === 'garde-f';
          return <div key={p.id} className="row-span-3 grid min-w-0 grid-rows-subgrid">
            {traced && earlier.length > 0 && <>
              <div className="grid grid-rows-[1fr_1fr_auto] rounded-xl border border-line-strong px-2 pt-1.5 pb-2 sm:px-4">
                {earlier.map(x => <button key={x.id} type="button" onClick={()=>openPerson(x.id)}
                  className="serif min-h-10 border-b border-line py-1 text-[17px] leading-5 hover:text-accent hover:underline sm:text-xl">
                  {x.name}
                  {x.otherNames?.[0] && <span className="block font-sans text-xs text-ink-2">{x.otherNames[0]}</span>}
                </button>)}
                <Link className={linkStyle+' justify-center text-balance pt-1.5 max-sm:min-h-12'} to={base+'?branch='+p.id}>
                  {father ? 'Explore Arnold’s line' : 'Explore Jacqueline’s line'}<ArrowUpRight size={15} className="shrink-0"/>
                </Link>
              </div>
              {branch}
            </>}
            <button type="button" onClick={()=>openPerson(p.id)} aria-label={p.name}
              className={'paper flex min-h-32 flex-col rounded-2xl p-3 text-left hover:ring-1 hover:ring-accent sm:min-h-28 sm:p-4 '+(selected===p.id?'ring-1 ring-accent':'')}>
              <span className="text-xs text-accent">{father ? 'Nicole’s father' : 'Nicole’s mother'}</span>
              <span className="serif my-1 flex w-full items-center justify-between gap-1 text-xl leading-6 sm:text-2xl">{p.name}<ArrowUpRight className="shrink-0 text-accent" size={15}/></span>
              <span className="block text-[13px] leading-5 text-ink-2">{traced
                ? father ? 'Possibly Arnauld Garbe, a sergeant in 1940.' : 'Possibly Jacqueline Henry, a shorthand typist.'
                : p.story.split('\n')[0]}</span>
            </button>
          </div>;
        })}
      </div>
      {branch}
      <section className="paper rounded-2xl px-3 py-5">
        <h2 className="serif text-2xl">Nicole and her siblings</h2>
        <div className="mt-3 flex flex-wrap justify-center gap-2">{[nicole,...siblings].map(name)}</div>
        {siblings.some(p => p.name.includes('unnamed sibling')) && <p className="mt-3 text-xs text-ink-2">The letters distinguish siblings whose names are unknown. Birth order is uncertain.</p>}
      </section>
      {branch}
      <h2 className="serif text-2xl">Nicole and {person('carel43') ? <button className="underline decoration-line-strong underline-offset-4 hover:decoration-accent" onClick={() => openPerson('carel43')}>Carel Wijngaards</button> : 'her children'}</h2>
      <p className="mb-3 text-sm text-ink-2">Children and grandchildren</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {children.map(child => <section key={child.id} className="paper rounded-2xl px-3 py-4">
          <h3 className="serif text-xl"><button type="button" onClick={() => openPerson(child.id)} className="min-h-9 hover:underline">{child.name.split(' ')[0]}</button></h3>
          <div className="mt-1 flex flex-wrap justify-center gap-1.5 border-t border-line pt-3">{childrenOf(child.id).map(name)}</div>
        </section>)}
      </div>
      <section className="mx-auto mt-8 max-w-xl">
        <h2 className="serif text-2xl">Following the family back</h2>
        <p className="mt-2 text-left text-sm leading-6 text-ink-2">
          The family first gave Nicole’s birth name as <em>Garde</em>. A Dutch notice from 1969 prints <em>Garbe</em> under Paris{traced && <>, matching the surname the family gives for her parents</>}.
          {has('nic-versailles') && <> The <a className="text-accent underline" href="/wijngaards/public/nicole#versailles">Versailles birth tables</a> list one Garde and two Garbe births from 1941 to 1965. They give no first names.</>}
          {' '}A full marriage entry for Nicole and Carel could name both parents.
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-x-5">
          {traced && <>
            <button className={linkStyle} onClick={() => openArtifact('jacqueline-index')}>1921 birth index</button>
            <button className={linkStyle} onClick={() => openArtifact('garbe-correction')}>1953 spelling correction</button>
            <Link className={linkStyle} to={base+'/groups?line=french'}>French households</Link>
          </>}
          {has('households') && <button className={linkStyle} onClick={() => openArtifact('households')}>Read the 1969 notice</button>}
          {has('nic-versailles') && <button className={linkStyle} onClick={() => openArtifact('nic-versailles')}>Versailles family account</button>}
          <WijngaardsResource kind="guide"/>
        </div>
      </section>
    </div>
  </section>;
}
