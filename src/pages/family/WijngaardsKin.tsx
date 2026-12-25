import { GarbResearch } from './GarbResearch';
import { Link, useSearchParams } from 'react-router-dom';
import {useFamily, Avatar} from './context';
import { WijngaardsResource } from './WijngaardsResource';

import { byDate, type Person } from '../../../shared/family';

const registers = [
  ['Wijngaards and Erkens','nl-nicolaas','nl-erkens','Carel had nine siblings. His brother Jozef’s birth, marriage and death entries use Wijngaarts with a t.'],
  ['Wijngaards and Gruendgens','nl-leather','nl-joanna','Bernardina arrived on 2 December 1833. Look at the Hoolhorst family for her cousin born the next day.'],
  ['Hoolhorst and Wijngaards','wv-hoolhorst','wv-aleida','The cousins shared all three given names. The Barneveld registrar entered their births one after the other, under numbers 127 and 128.'],
  ['Wijngaarts and Gieling','wv-jozef','wv-gieling','The 1911 birth entries give Johannes and Nicolaas the same birthday.'],
  ['Erkens and Jansen','nl-janerkens','nl-jansen','Everhardus and Catharina married thirteen days apart in 1870. An 1810 baptism for Joannes Erkes probably belongs to their father.'],
  ['Langen and Jansen','lg-h','erk-mm','Everdina Langen died in 1874. Her brother Stephanus married a different Everdina in 1875.'],
  ['Langen and Wijngaards','wv-langen','wv-everdina','These children were first cousins of Carel Joseph through their mother. The Jansen sisters appear to connect them a second time.'],
  ['Beek and Van Dam','nl-beek','nl-dam','The first Elisabeth Hendrika died at four. The second, born in 1880, married Petrus Johannes Sigon.'],
  ['Van Kan and Smeele','nl-anthonij','nl-theodora','Josina, the mother of Johannes Beek, was one of thirteen children recorded in Delft and nearby Vrijenban.'],
  ['Van Berkum and Visser','nl-anthb','nl-agida','Two sons were named Christiaan. The birth years distinguish the entries.'],
  ['Van Berkum and Kersjes','nl-august','nl-christina','Augustinus’s brother Gerrit married Christina’s sister Maria. Simon and Maria Willemina were twins.'],
  ['Visser and Brandhof','nl-visser','nl-brandhof','Two household registers give the same birthday for Agida Johanna. They help identify her mother under different given names.'],
  ['Van Hoesel and Van Ditshuizen','java-johannes','java-grandma','The nine children in the family photograph can be traced through the Apeldoorn birth registers. This is the maternal line of John Wijngaards.'],
  ['Teerling and Helder','vh-jak','vh-bij','Grietje and Dietje were born on 2 November, two years apart. The marriage record takes their father’s line to Borkum.'],
] as const;

// A census can establish a household without identifying both biological parents.
const households = [
  ['La Rochelle · 1940','A possible match for Nicole’s parents','garde-f garde-m','nicole mf gerard garde-alain garde1 garde2 garde3','The family names Jacqueline and Arnold Garbe. A marriage notice pairs Jacqueline Henry with Arnauld Garbe. The link to the household below remains provisional.','garbe-wedding'],
  ['Sainte-Marie-de-Ré · 1920','A sailor and a seamstress','gh-2 gh-3','garde-m gh-edouard','Family trees identify Jacqueline Henry as a daughter of this couple and a sister of Édouard. Her link to Nicole still needs a civil record.','henry-lebon'],
  ['Sainte-Marie-de-Ré · 1890','Joséphine and Just','gh-side-7 gh-side-10','gh-cousin-0 gh-cousin-1 gh-cousin-2','The first of three marriages between the Henry and Gilardy siblings. Children of the different couples shared all four grandparents.','gh-wedding-1890'],
  ['Sainte-Marie-de-Ré · September 1896','Fébronie and Julien','gh-side-9 gh-side-13','gh-cousin-3 gh-cousin-4','The bride’s brother Polydore and the groom’s brother Just were witnesses.','gh-wedding-1896'],
  ['Sainte-Marie-de-Ré · December 1896','Polydore and Justine','gh-4 gh-5','gh-2 gh-side-0 gh-side-1 gh-side-2 gh-side-3 gh-side-4','Polydore was the brother of Joséphine and Fébronie. Justine’s brothers were their husbands. Her surname appears as both Girardy and Gilardy.','henry-gilardy'],
  ['Sainte-Marie-de-Ré · 1882','Jacques and Adélina','gh-6 gh-7','gh-emile-volcy gh-alice-claire gh-3','Adélina worked as a seamstress, as did her daughter Marcelline. Jacques and his father were both stonemasons.','bernard-lebon'],
  ['Neufchâteau · 1936','Pol and Mathilde','bo0 bo1','fr-gast fr-paul fr-pierre bogard fr-roger fr-marie fr-michel','The index also lists a daughter named Simone. Gaston and Paulette lived with Pol before his marriage to Mathilde. The record leaves several mothers unnamed.','bogard36'],
  ['Rollainville · 1896','Auguste and Maria','bo2 bo3','fr-rob fr-marg bo0','Pol, the future railwayman, is two years old. The birthplace and age help distinguish him from other Bogards.','bogard96'],
  ['Chalvraines · 1921–1936','Edmond and Camille','edmond camille','rene-leg g-leg claudine colette','The 1921 return has René Edmond. Germaine appears in 1926. By 1936 Claudine and Colette have joined them.','legroll'],
  ['Noncourt · 1886–1896','The Cordel children','julesc emelie','fr-cord-chr fr-cord-mar fr-cord-elv fr-cord-lou fr-cord-edm fr-cord-luc fr-cord-adr fr-cord-geo eugenie','Six children in 1886 appear again in 1896 with three younger ones. Émélie died in 1895. Their births still need checking individually.','fr-n96-doc'],
  ['Noncourt · 1901–1906','Charles and Marie','julesc fr-gros','fr-alb','In 1906 Marie appears as Charles’s wife. Albert, a commercial employee, is described as his stepson.',''],
  ['Courcelles-sous-Châtenois','Myrtil’s two marriages','myrtil fr-math alice','fr-bar5 fr-bar6 fr-bar1 marc fr-bar2 fr-bar3 fr-bar4','The family genealogy names Marie Mathilde as the mother of Marguerite and Gustave. They later appear with Myrtil, Alice and younger half-siblings.','fr-b06-doc'],
  ['Merrey · 1901','The Cahez brothers','ca2 ca3','fr-luc marcel','Lucien and Marcel are eight and six in the census. The military index and a published family tree differ over Marcel’s birth month.','fr-c01-doc'],
  ['Rouceux · 1936','Marcel and Germaine','marcel germaine','jacques jacqueline','A railway family. An earlier return gives Germaine’s occupation as typist. Jacqueline went on to teach.','census'],
  ['Landange and Bonnemay','Marie Emélie’s family','ca4 fr-bon','fr-cam germaine','Maurice and Germaine appear to have the same mother. The Bonnemay marriage comes from a published genealogy.',''],
  ['Chalvraines · Devel and Gény','Victor and Eugénie','camillem camillef','fr-victor-d fr-paul-d fr-gaston-d camille fr-roger-d fr-jeanne','Camille appears with her parents at seven months old. Eugénie is recorded as a glove maker at seventeen.','glove86'],
  ['Chalvraines · Gény and Rollet','Hippolyte and Rose','camillefm camilleff','camillef fr-const fr-paul-g fr-alex','The entry for Paul does not establish his mother’s name.',''],
  ['Chalvraines · Devel and Flogny','Auguste and Marie Emélie','camillemm camillemf','fr-emile fr-marie-d fr-aug camillem','Their son Victor married Eugénie Gény. Both grandmothers of Camille worked as glove makers.',''],
  ['Chalvraines · Devel and Thiebaut','Charles and Anne Thérèse','camillemmm camillemmf','fr-sera fr-blaise camillemm','Some of the early identifications rely on ages and other members of the household.',''],
  ['Chalvraines · Flogny and Laurent','Charles and Jeanne','camillemfm camillemff','camillemf fr-bapt fr-ana','The Flogny line leads to Marie Emélie, one of the glove makers in the story.',''],
  ['Tressignaux · 1936','The two Josephs','lan-jy lan-ma','lan-joseph','The census transcription reads Pirtou for both father and son. Several children appear as Piriou on the same page.','breton36'],
  ['Tréguidel · 1841','A Breton household','lan-olivier lan-yvonne','lan-anne lan-fg','A possible three-generation group. The transcription varies from the family spellings of Quéray and Gouarin.','breton41']
] as const;

const groups = [
  ['Wijngaards', 'Quentin and Sandrine', ['quentin sandrine','leontine jules rosalie']],
  ['Wijngaards', 'Carel and Nicole', ['carel43 nicole','carel68 christelle cendrine quentin']],
  ['Wijngaards', 'Quentin’s brother', ['carel68','carelyoung mother-carelyoung','pablo mother-pablo']],
  ['Soulet', 'Christelle and Arnaud', ['christelle arnaud','abiline odon emilie claire']],
  ['Laniray', 'Cendrine and Yann', ['cendrine yann','loic erwan paul']],
  ['Laniray and Piriou', 'Xavier and Claudine', ['lan-xavier lan-claudine','yann lan-marc lan-pierre']],
  ['Garbe', 'Nicole and her siblings', ['garde-f garde-m','nicole mf gerard garde-alain garde1 garde2 garde3']],
  ['Wijngaards', 'Carel’s Dutch family', ['carel agatha','carel43 frida third zuilenbaby']],
  ['Germany', 'Frida and Hans', ['frida hans','visque']],
  ['Wijngaards and Beek', 'Carel and Hendrika', ['nl-cj nl-hendrika','java-rika java-niek carel java-mathieu java-truus']],
  ['Java', 'Niek and Dietze', ['java-niek java-dietze','java-carel java-john java-niekjr java-aloys java-guus']],
  ['Van Berkum', 'Petrus and Wilhelmina', ['nl-petrusb nl-wilhelmina','agatha berkum-j berkum-h']],
  ['Barret', 'Alain and Jocelyne', ['alain jocelyne','sandrine aline','leontine jules rosalie chloe']],
  ['Bogard', 'Marcel and Claudine', ['bogard claudine','jocelyne jacquie annie jc']],
  ['Barret', 'François and Lili', ['francois jacqueline','alain brigitte eric','sandrine aline amaury brian']],
  ['Bogard', 'Jacquie and Florianne', ['jacquie','florianne']],
  ['Janny', 'Annie and Guy', ['annie guy','aude jerome','numa eline fille']],
  ['Bogard', 'Jean-Claude’s family', ['jc','leanne mareline','thimote son']],
  ['Barret', 'Brigitte’s family', ['brigitte','amaury','ninon alois']],
  ['Barret', 'Éric and Brian', ['eric','brian']],
  ['Blended family', 'Amaury and Stéphanie', ['amaury stephanie','ninon alois step1 step2']],
] as const;
export function WijngaardsKin(){
  const {person,openPerson,openArtifact,family,base}=useFamily();
  const [params]=useSearchParams();
  const target=(view:string,key:string,value:string)=>{
    const query=new URLSearchParams(params);
    if(value)query.set(key,value);else query.delete(key);
    return {pathname:base+view,search:query.toString()};
  };
  const hasRecord=(id:string)=>family.artifacts.some(a=>a.id===id);
  const known=(ids:string)=>ids.split(' ').map(person).filter((p):p is Person=>!!p);
  const garb = hasRecord('naomi-account');
  if (garb && params.get('line')==='garb') return <GarbResearch/>;
  const french=params.get('line')==='french';
  const dutch=params.get('line')==='dutch';
  const registerName=(p:Person)=>[p.name.split(' ')[0],p.born?.slice(0,p.born.startsWith('c.')?7:4) ?? (p.died?'d. '+p.died.slice(0,4):'')].filter(Boolean).join(' · ');
  const notes:Record<string,string>={
    'Carel and Nicole':'Their four children have twelve children between them.',
    'Quentin’s brother':'Carel and Pablo have the same father and different mothers.',
    'Cendrine and Yann':'Loïc, Erwan and Paul are the sons of Cendrine and her former husband Yann.',
    'Xavier and Claudine':'Yann’s family in Brittany is part of the ancestry of Loïc, Erwan and Paul.',
    'Nicole and her siblings':'Nicole was one of seven children. The names of three siblings are still unknown.',
    'Carel’s Dutch family':'The identification of Carel and Agatha as the parents of the three surviving children is probable. The 1946 stillbirth is documented.',
    'Frida and Hans':'The family is uncertain whether the couple had a daughter named Visque.',
    'Carel and Hendrika':'Their sons Niek and Carel were teachers. Niek worked in Java and Carel in the Netherlands.',
    'Niek and Dietze':'The four eldest boys were interned with their mother in Java. Guus was born after the war.',
    'Petrus and Wilhelmina':'This family in The Hague is the likely household of Agatha, the teacher who married Carel Joseph Wijngaards.',
    'François and Lili':'Jacqueline Cahez may be the woman remembered as Lili.',
    'Amaury and Stéphanie':'Ninon and Aloïs are Amaury’s children. Stéphanie has two daughters from before the marriage.',
    'Jean-Claude’s family':'Thimoté and his brother are Maréline’s sons.',
    'Annie and Guy':'Numa and Éline are Aude’s children.',
    'Alain and Jocelyne':'Léontine, Jules and Rosalie are Sandrine’s children. Chloé is Aline’s daughter.'
  };
  const labels:Record<string,string>={
    carel43:'Carel · 1943', carel68:'Carel · Quentin’s brother', carelyoung:'Young Carel',
    carel:'Carel · 1915', 'nl-cj':'Carel · 1878', 'java-niek':'Niek', 'java-dietze':'Dietze',
    'java-john':'John', 'java-truus':'Truus', 'java-carel':'Carel · 1934', third:'Other sibling',
    visque:'Visque ?', zuilenbaby:'Child · 1946', 'berkum-j':'Johannes', 'berkum-h':'Helena'
  };
  const frenchGroups=households.filter(([, ,adults,relatives])=>known(adults).length && known(relatives).length && (adults!=='garde-f garde-m' || hasRecord('garbe-wedding')));
  const dutchGroups=registers.filter(([,f,m])=>person(f) && person(m));
  const familyGroups=groups.filter(([, ,rows])=>known(rows[0]).length && rows.slice(1).some(r=>known(r).length));
  const hasGroups=!!(french?frenchGroups:dutch?dutchGroups:familyGroups).length;
  return <section className="absolute inset-0 overflow-y-auto px-4 pb-44 pt-24">
    <h1 className="serif mb-4 text-center text-4xl">Family groups</h1>
    <nav aria-label="Choose family groups" className="mb-6 flex flex-wrap justify-center gap-1">
      {(['family','french','dutch'] as const).map(v=>{
        const active=v===(dutch?'dutch':french?'french':'family');
        return <Link key={v} aria-current={active?'page':undefined}
          className={'rounded-full px-3 py-2 text-center text-sm '+(active?'bg-inverse text-inverse-ink':'bg-surface-2 hover:bg-surface-3')}
          to={target('/groups','line',v==='family'?'':v)}>{v==='family'?'Family groups':v==='dutch'?'Dutch registers':'French households'}</Link>
      })}
      {garb && <Link className="rounded-full bg-surface-2 px-3 py-2 text-center text-sm hover:bg-surface-3" to={target('/groups','line','garb')}>Arnold’s family and Israel</Link>}
    </nav>
    {!hasGroups && <p className="text-center text-ink-2">There are no family groups in this section yet.</p>}
    {french && hasGroups && <div className="mx-auto mb-7 max-w-2xl text-base leading-6 text-ink-2">
      <p>These groups bring together relatives found across several censuses and family histories. Some lived together for only part of that time. A question mark flags an uncertain identification or link. Open a name for the sources and notes.</p>
      {family.chapters.some(c=>c.id==='paper') && <Link to={target('/summary','chapter','paper')} className="mt-3 block text-accent underline">Read the story of the two newspaper pages</Link>}
    </div>}
    {dutch && hasGroups && <div className="mx-auto mb-7 max-w-2xl text-base leading-6 text-ink-2">
      <p>These households appear in Dutch civil and church records. Choose a name and open Sources to see the records behind it. The years beside children’s names distinguish relatives with similar names. A year marked “c.” is approximate.</p>
      {hasRecord('households') && person('carel43') && <p className="mt-3">The link to Paris remains open. The 1915 birth and 1969 death records identify Carel Joseph’s parents. The death record also names his wife. The <button className="text-accent underline" onClick={()=>openArtifact('households')}>1969 notice</button> lists a family in Paris, but gives no birth date for the man believed to be <button className="text-accent underline" onClick={()=>openPerson('carel43')}>Carel, born in 1943</button>.</p>}
    </div>}
    <div className="mx-auto grid max-w-6xl gap-5 md:grid-cols-2 xl:grid-cols-3">
    {french ? frenchGroups.map(([place,title,adults,relatives,note,record])=>
      <article key={title} className="paper rounded-2xl p-5">
        <p className="text-sm text-accent">{place}</p>
        <h2 className="serif mt-2 mb-3 text-2xl">{title}</h2>
        {[adults,relatives].map(row=><div key={row} className="flex flex-wrap gap-2 border-t border-line py-3">
          {known(row).map(p=>{
            const id=p.id;
            return <button key={id} type="button" className="rounded-full bg-surface-2 px-3 py-2 text-left text-sm hover:bg-surface-3" onClick={()=>openPerson(id)}>{p.name}{p.standing==='likely'?' ?':''}</button>
          })}
        </div>)}
        <p className="text-sm leading-6 text-ink-2">{note}</p>
        {record && hasRecord(record) && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact(record)}>Open the record</button>}
      </article>
    ) : dutch ? dutchGroups.map(([line,f,m,note])=>{
      const parents=known(f+' '+m);
      const children=family.people.filter(c=>c.fatherId===f && c.motherId===m).sort((a,b)=>byDate(a.born,b.born));
      return <article key={f} className="paper rounded-2xl p-5">
        <p className="text-sm text-accent">{line}</p>
        <h2 className="serif mt-2 mb-3 text-2xl">{parents.map(p=>p.name.split(' ')[0]).join(' and ')}</h2>
        <div className="flex flex-col items-start gap-2 pb-3">{parents.map(p=>
          <button key={p.id} className="text-left text-base underline decoration-line-strong hover:decoration-ink" onClick={()=>openPerson(p.id)}>{p.name}</button>)}</div>
        {children.length>0 && <div className="flex flex-wrap gap-2 border-t border-line py-3">{children.map(p=>
          <button key={p.id} className="rounded-full bg-surface-2 px-3 py-2 text-sm hover:bg-surface-3" title={p.name} onClick={()=>openPerson(p.id)}>{registerName(p)}</button>)}</div>}
        <p className="text-sm leading-6 text-ink-2">{note}</p>
        {f==='nl-janerkens' && hasRecord('erk-bapt') && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact('erk-bapt')}>See the baptism entry</button>}
        {f==='nl-august' && hasRecord('vb-mar37') && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact('vb-mar37')}>See the 1837 marriage</button>}
        {f==='java-johannes' && person('java-john') && <Link className="mt-3 block text-sm text-accent underline" to={target('','branch','java-john')}>Explore John’s tree</Link>}
        {f==='vh-jak' && hasRecord('vh-sea') && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact('vh-sea')}>See the marriage entry</button>}
      </article>
    }) : familyGroups.map(([line,title,rows])=><article key={title} className="paper rounded-2xl p-5">
      <p className="text-sm text-accent">{line}</p>
      <h2 className="serif mb-3 mt-2 text-2xl">{title}</h2>
      {rows.filter(r=>known(r).length).map(r=><div key={r} className="flex flex-wrap gap-2 border-t border-line py-3">
        {known(r).map(p=>{
          const id=p.id;
          return <button type="button" className="flex items-center gap-2 rounded-full bg-surface-2 p-1.5 pr-3 text-sm hover:bg-surface-3" key={id} onClick={()=>openPerson(id)} title={p.name}><Avatar person={p} size={28}/>{labels[id] ?? (p.name.includes('’')?p.name:p.name.split(' ')[0])}</button>
        })}
      </div>)}
      {notes[title] && <p className="mt-1 text-sm leading-6 text-ink-2">{notes[title]}</p>}
      {title==='Xavier and Claudine' && person('yann') && <Link className="mt-3 block text-sm text-accent underline" to={target('','branch','yann')}>Explore Yann’s family</Link>}
      {title==='Carel and Nicole' && person('quentin') && <Link className="mt-3 block text-sm text-accent underline" to={target('','branch','quentin')}>Explore Quentin’s family</Link>}
      {title==='Carel and Nicole' && <WijngaardsResource kind="book" />}
      {title==='Nicole and her siblings' && person('nicole') && hasRecord('nic-seven') &&
        <Link className="mt-3 block text-sm text-accent underline" to={target('','branch','nicole')}>Explore Nicole’s family</Link>}
      {title==='Nicole and her siblings' && <WijngaardsResource kind="guide" />}
      {title==='Niek and Dietze' && hasRecord('java-register') && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact('java-register')}>Read the camp register</button>}
      {title==='Carel’s Dutch family' && hasRecord('households') && <button className="mt-3 text-sm text-accent underline" onClick={()=>openArtifact('households')}>See the 1969 notice</button>}
    </article>)}
    </div>
  </section>
}
