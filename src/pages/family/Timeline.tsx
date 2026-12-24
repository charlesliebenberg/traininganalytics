import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { byDate, showDate, yearOf } from '../../../shared/family';
import { Segmented } from '../../components/ui';
import { allEvents, ArtifactFace, People, useFamily } from './context';

/** The family's history down one line of years: the stories in it, or everything known. */
export function Timeline() {
  const { family, openArtifact } = useFamily();
  const [mode, setMode] = useState<'stories' | 'all'>('stories');
  const events = useMemo(() => allEvents(family).filter((e) => e.date && (mode === 'all' || e.story)).sort((a, b) => byDate(a.date, b.date)), [family, mode]);
  const places = new Map(family.places.map((p) => [p.id, p]));
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="pointer-events-none sticky top-4 z-20 flex justify-center max-sm:top-[68px]"><Segmented className="pointer-events-auto !rounded-full" value={mode} onChange={setMode} options={[{ value: 'stories', label: 'Featured' }, { value: 'all', label: 'All events' }]} /></div>
      <ol className="mx-auto max-w-4xl px-4 pt-28 pb-40 sm:pt-16">
        {!events.length && <li className="serif py-20 text-center text-[20px] text-muted">{mode === 'stories' ? 'No featured events. Choose All events to see the full timeline.' : 'Add an event with a date to start the timeline.'}</li>}
        {events.map((e, i) => {
          const a = e.artifactIds.map((id) => family.artifacts.find((x) => x.id === id)).find((x) => !!x);
          const year = yearOf(e.date);
          const first = i === 0 || yearOf(events[i - 1]!.date) !== year;
          const place = e.placeId && places.get(e.placeId);
          return (
            <li key={e.id} className={clsx('grid grid-cols-[58px_1fr] sm:grid-cols-[110px_1fr]', mode === 'stories' ? 'min-h-36' : '')}>
              <div className="serif pt-0.5 pr-3 text-right text-[21px] leading-7 text-ink-2 sm:pr-5 sm:text-[27px]">{first && year}</div>
              <div className={clsx('relative border-l border-line-strong pl-5 sm:pl-8', mode === 'stories' ? 'pb-12' : 'pb-6')}>
                {first && <span className="absolute top-3 -left-[3.5px] h-[7px] w-[7px] rounded-full bg-[#8b8d80]" />}
                <div className="flex flex-col gap-4 sm:flex-row sm:gap-7">
                  {mode === 'stories' && a && (
                    <button type="button" aria-label={`Open ${a.title}`} onClick={() => openArtifact(a.id)} className="max-h-32 w-40 shrink-0 self-start overflow-hidden">
                      <ArtifactFace artifact={a} className={a.image ? 'max-h-32 w-40 object-cover shadow-md' : 'max-h-32 !p-3 !text-[10px] !leading-[14px]'} />
                    </button>
                  )}
                  <div className="min-w-0 max-w-md">
                    <h3 className={mode === 'stories' ? 'serif text-[22px] leading-7' : 'pt-1 text-[14px] font-medium'}>{e.title}</h3>
                    <p className="mt-0.5 text-[12px] text-muted">{[showDate(e.date), place && [place.name, place.region].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</p>
                    {e.text && <p className="mt-2 text-[13.5px] leading-[21px] text-ink-2">{e.text}</p>}
                    {mode === 'stories' && <People ids={e.personIds} />}
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
