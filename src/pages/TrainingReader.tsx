import { useState } from 'react';
import { Link } from 'react-router-dom';
import { addDays, format, parseISO } from 'date-fns';
import { ArrowLeft } from 'lucide-react';
import type { SportTotal, TrainingSummary } from '../../shared/training-reader';
import { Chart, tooltipStyle } from '../components/Chart';
import { Button, Card, Segmented, Spinner, SportBadge } from '../components/ui';
import { useApi } from '../lib/api';
import { fmtDistance, fmtDuration, iso } from '../lib/format';
import { useTokens } from '../lib/theme';

const ranges = [7, 28, 90, 365].map(value => ({ value, label: value + 'd' }));
const day = (date: string) => format(parseISO(date), 'EEE d MMM');

function Sessions({ rows, empty }: {rows: SportTotal[]; empty:string}) {
  const [limit, setLimit] = useState(7);
  if (!rows.length) return <p className="text-sm text-ink-2">{empty}</p>;
  return <>
    <ul className="divide-y divide-line">
      {rows.slice(0,limit).map(r => (
        <li key={r.date+r.sport} className="flex items-center gap-3 py-3 text-sm">
          <SportBadge sport={r.sport} size={36}/>
          <div className="flex-1">
            <div className="font-medium capitalize">{r.sport}{r.count>1 && ' × '+r.count}</div>
            <time className="text-xs text-ink-2" dateTime={r.date}>{day(r.date)}</time>
          </div>
          <div className="text-right tabular-nums">
            {r.seconds>0 && <span>{fmtDuration(r.seconds,{short:true})}</span>}
            <div className="text-xs text-ink-2">{[r.distance>0 && fmtDistance(r.distance,1,r.sport),r.load!=null && r.load+' TSS'].filter(Boolean).join(' · ')}</div>
          </div>
        </li>
      ))}
    </ul>
    {rows.length>limit && <Button onClick={()=>setLimit(limit+14)} className="mt-3">Show more</Button>}
  </>;
}

function Summary({data}:{data:TrainingSummary}) {
  const [days,setDays] = useState(28);
  const t = useTokens();
  const start = iso(addDays(parseISO(data.today),1-days));
  const rows = data.history.filter(r=>r.date>=start);
  const trend = data.trend.filter(r=>r.date>=start);
  const sum = (key:'count'|'seconds'|'distance'|'load') => rows.reduce((total,row)=>total+(row[key] ?? 0),0);
  const metrics = [
    ['Activities',sum('count')], ['Moving time',fmtDuration(sum('seconds'),{short:true})],
    ['Distance',fmtDistance(sum('distance'))], ['Training load',sum('load').toLocaleString()+' TSS'],
  ];
  const latest = trend.at(-1);
  const lines = [
    {name:'Fitness',color:t.ctl,data:trend.map(d=>d.fitness)},
    {name:'Fatigue',color:t.atl,data:trend.map(d=>d.fatigue)},
    {name:'Form',color:t.tsb,data:trend.map(d=>d.form)},
  ];
  return <>
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Training Analytics</h1>
        <p className="mt-1 text-sm text-ink-2">{format(parseISO(start),'d MMM yyyy')} – {format(parseISO(data.today),'d MMM yyyy')}</p>
      </div>
      <Segmented value={days} onChange={setDays} options={ranges}/>
    </div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {metrics.map(([label,value])=><Card key={label}>
        <div className="text-xs font-medium text-ink-2">{label}</div>
        <div className="mt-1 text-lg font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</div>
      </Card>)}
    </div>
    <Card title="Fitness and form" subtitle={latest?.projected ? 'Includes today’s planned training' : 'Daily training load and recovery'}>
      {latest ? <>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {lines.map(l=><div key={l.name} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{background:l.color}}/>{l.name} <strong>{l.data.at(-1)}</strong></div>)}
        </div>
        <Chart option={{
          animation:false, grid:{top:24,left:42,right:24,bottom:32},
          tooltip:{...tooltipStyle(t),trigger:'axis', confine:true},
          xAxis:{type:'category',boundaryGap:false,data:trend.map(p=>format(parseISO(p.date),'d MMM')),axisLabel:{color:t.muted,hideOverlap:true},axisTick:{show:false},axisLine:{show:false}},
          yAxis:{type:'value',axisLabel:{color:t.muted},splitLine:{lineStyle:{color:t.line}}},
          series:lines.map(l=>({...l,type:'line',showSymbol:trend.length===1,lineStyle:{width:2.5}}))
        }}/>
      </> : <p className="text-sm text-ink-2">No training recorded yet.</p>}
    </Card>
    <div className="grid items-start gap-4 md:grid-cols-2">
      <Card title="Activities" subtitle="Daily totals by sport">
        <Sessions key={days} rows={rows} empty="No activities in this period."/>
      </Card>
      <Card title="Next seven days" subtitle="Planned sessions by sport">
        <Sessions rows={data.planned} empty="No sessions planned for the next seven days."/>
      </Card>
    </div>
  </>;
}

export function TrainingReader() {
  const { data, error, refetch } = useApi<TrainingSummary>('/training-reader');
  return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-8 sm:py-10">
    <nav className="flex items-center justify-between text-sm text-ink-2">
      <Link to="/" className="inline-flex items-center gap-2 hover:underline"><ArrowLeft size={16}/>Home</Link>
      <span className="text-xs">Read only</span>
    </nav>
    {data ? <Summary data={data}/> : error ? <Card title="Training could not load"><Button onClick={()=>void refetch()}>Try again</Button></Card> : <Spinner />}
  </main>;
}
