import { Link } from 'react-router-dom';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import './family/family.css';

function Fan() {
  const lines = ['#d3c09d', '#a6caa7', '#9cbdcc', '#d2a8a1'];
  const at = (r: number, a: number) => `${(150 + r * Math.sin(a)).toFixed(1)},${(132 - r * Math.cos(a)).toFixed(1)}`;
  const spread = 3.5;
  return <svg viewBox="0 0 300 175" className="h-full w-full" aria-hidden="true">
    {[1, 2, 3, 4, 5].flatMap((gen) =>
      Array.from({ length: 2 ** gen }, (_, i) => {
        if (gen > 3 && (i * 7 + gen * 3) % 5 > 6 - gen) return null;
        const a = -spread / 2 + spread * i / 2 ** gen;
        const b = a + spread / 2 ** gen;
        const [r, R] = [2 + gen * 20, 22 + gen * 20];
        return <path key={gen+'-'+i} d={`M${at(r,a)}L${at(R,a)}A${R},${R} 0 0 1 ${at(R,b)}L${at(r,b)}A${r},${r} 0 0 0 ${at(r,a)}Z`} fill={lines[gen===1 ? i*2 : Math.floor(i / 2 ** (gen-2))]} stroke="#f3f5ec" />;
      })
    )}
    <circle cx="150" cy="132" r="19" fill="white" />
  </svg>;
}

function Pedigree() {
  return <svg viewBox="0 0 300 175" className="h-full w-full" aria-hidden="true">
    {[0,1,2,3].map(g => {
      const w = 248 / 2 ** g;
      const y = 143 - 39*g;
      return Array.from({length: 2 ** g}, (_,i) => (
        <g key={g+'-'+i} transform={`translate(${26+w*(i+.5)} ${y})`}>
          {g<3 && <path d={`M0 0V-20M${-w/4} -39V-20H${w/4}V-39`} stroke="#9c8985" strokeWidth="1.6" fill="none" />}
          <circle r={18-g*2.7} stroke="#fbf1e9" strokeWidth="2" fill={g===0?'#fff':g===1?['#c58372','#7788ab'][i]:['#d59b83','#e0b76c','#98a9c8','#a598b4'][Math.floor(i/2**(g-2))]} />
        </g>
      ));
    })}
  </svg>;
}

function LoadChart() {
  const line = 'M20 133 C51 131 59 95 89 99 S121 120 148 90 S176 71 194 75 S237 55 274 30';
  return <svg viewBox="0 0 300 175" className="h-full w-full" aria-hidden="true">
    <defs><linearGradient id="start-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#468fff" stopOpacity=".5" /><stop offset="1" stopColor="#2563eb" stopOpacity="0" /></linearGradient></defs>
    {[33,70,107,144].map(y=><path key={y} d={`M20 ${y}H280`} stroke="#ffffff16"/>)}
    <path d={line+'V158H20Z'} fill="url(#start-fill)" />
    <path d={line} fill="none" stroke="#78a8ff" strokeWidth="3" strokeLinecap="round" />
    <circle cx="274" cy="30" r="11" fill="#6b9bff44" /><circle cx="274" cy="30" r="5" fill="#fff" />
  </svg>;
}

const tiles = [
  { title: 'Training Analytics', subtitle: 'Fitness, activities and the week ahead', path: '/training', art: LoadChart, style: 'bg-[#101927] text-white' },
  { title: 'Liebenberg family', subtitle: 'Family tree, stories and records', path: '/liebenbergs/public', art: Fan, style: 'bg-[#f3f5ec] text-[#21322a]' },
  { title: 'Wijngaards family', subtitle: 'Family tree, stories and records', path: 'https://wijngaards-family.cloudlesssmile32.chatgpt.site/', art: Pedigree, style: 'bg-[#fbf1e9] text-[#482f26]' },
];

export function Start() {
  return (
    <main className="family-start flex min-h-dvh items-center justify-center bg-page p-4 sm:p-8">
      <div className="w-full max-w-6xl">
        <h1 className="sr-only">Training Analytics and family trees</h1>
        <nav aria-label="Choose a destination" className="grid gap-4 md:grid-cols-3 lg:gap-6">
          {tiles.map(({title, subtitle, path, art: Art, style},i) => (
            <Link key={path} to={path} reloadDocument={path.startsWith('https:')} className={`group flex flex-col overflow-hidden rounded-[26px] border border-black/5 shadow-sm transition hover:-translate-y-1 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent motion-reduce:transform-none md:min-h-80 lg:min-h-96 ${style}`}>
              <div className="my-auto h-[clamp(82px,16dvh,165px)] px-4 pt-3 md:h-auto md:py-7"><Art /></div>
              <div className="flex items-center justify-between gap-2 p-5 pt-2 lg:p-7">
                <div>
                  <span className={i===0 ? 'block text-[clamp(18px,2vw,25px)] font-semibold tracking-tight' : 'serif block text-[clamp(24px,2.4vw,31px)] leading-9 italic'}>{title}</span>
                  <span className="mt-1 block text-[13px] opacity-75">{subtitle}</span>
                </div>
                <ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden />
              </div>
            </Link>
          ))}
        </nav>
        <div className="mt-5 flex items-center justify-between px-2 text-xs text-ink-2">
          <span>Read-only access</span>
          <Link className="flex items-center gap-1.5 py-2 hover:underline" to="/today"><LockKeyhole size={13} />Owner access</Link>
        </div>
      </div>
    </main>
  );
}
