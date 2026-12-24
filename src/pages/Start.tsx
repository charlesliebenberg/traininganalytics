import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import './family/family.css';

const fanCells = () => {
  const lines = ['#d8cdbd', '#b5d8b3', '#b3c9dc', '#dcbcc1'];
  const at = (r: number, a: number) => `${(150 + r * Math.sin(a)).toFixed(1)},${(132 - r * Math.cos(a)).toFixed(1)}`;
  const spread = 3.5;
  return [1, 2, 3, 4, 5].flatMap((gen) =>
    Array.from({ length: 2 ** gen }, (_, i) => {
      // the outer rings thin out, as what's known of a family does
      if (gen > 3 && (i * 7 + gen * 3) % 5 > 6 - gen) return null;
      const [a0, a1] = [-spread / 2 + (spread * i) / 2 ** gen, -spread / 2 + (spread * (i + 1)) / 2 ** gen];
      const [r0, r1] = [2 + gen * 20, 22 + gen * 20];
      return <path key={`${gen}-${i}`} d={`M${at(r0, a0)}L${at(r1, a0)}A${r1},${r1} 0 0 1 ${at(r1, a1)}L${at(r0, a1)}A${r0},${r0} 0 0 0 ${at(r0, a0)}Z`} fill={gen === 1 ? lines[i * 2] : lines[Math.floor(i / 2 ** (gen - 2))]} stroke="#f5f6f0" strokeWidth={1} />;
    }),
  );
};

/** The way in: the training, or the family. */
export function Start() {
  const card = 'group relative flex flex-col overflow-hidden rounded-[28px] shadow-lg transition-transform duration-300 hover:-translate-y-1';
  const go = 'mt-auto flex items-center justify-between gap-3 p-6 sm:p-7';
  return (
    <main className="family-start flex min-h-full items-center justify-center bg-page p-4 sm:p-8">
      <h1 className="sr-only">Where to?</h1>
      <div className="grid w-full max-w-5xl gap-4 sm:gap-5 md:grid-cols-[1.25fr_1fr]">
        <Link to="/today" className={`${card} min-h-[38dvh] bg-[#0d1117] text-white md:min-h-[460px]`}>
          <svg viewBox="0 0 480 260" className="w-full flex-1" preserveAspectRatio="xMidYMid slice" aria-hidden>
            <defs><linearGradient id="start-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2563eb" stopOpacity="0.45" /><stop offset="1" stopColor="#2563eb" stopOpacity="0" /></linearGradient></defs>
            <path d="M0 205C50 200 70 165 115 170S180 190 220 150S290 120 325 128S400 80 425 62V260H0Z" fill="url(#start-fill)" />
            <path d="M0 205C50 200 70 165 115 170S180 190 220 150S290 120 325 128S400 80 425 62" fill="none" stroke="#6b9bff" strokeWidth="3" strokeLinecap="round" />
            <circle cx="425" cy="62" r="7" fill="#fff" />
          </svg>
          <span className={go}><span><span className="block text-[24px] font-semibold tracking-tight">Training Analytics</span><span className="mt-1 block text-[13.5px] text-white/65">Fitness, rides and the plan ahead</span></span><ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1" /></span>
        </Link>
        <Link to="/family" className={`${card} min-h-[34dvh] bg-[#f5f6f0] text-[#1a1b17]`}>
          <svg viewBox="0 0 300 175" className="w-full flex-1 px-6 pt-6" aria-hidden>{fanCells()}<circle cx="150" cy="132" r="19" fill="#fff" /></svg>
          <span className={go}><span><span className="serif block text-[28px] leading-8 italic">Family Tree</span><span className="mt-1 block text-[13.5px] text-[#5b5d53]">Family stories, photographs and records</span></span><ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1" /></span>
        </Link>
      </div>
    </main>
  );
}
