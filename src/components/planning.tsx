/**
 * Races on the calendar, and how a ride measured up to what was planned. Workouts aren't added
 * here: the plan is TrainerRoad's.
 */
import { useState } from 'react';
import type { Activity, PlannedWorkout, Sport } from '../../shared/types';
import { http, useAction } from '../lib/api';
import { SPORT_LABEL } from '../lib/format';
import { Button, Field, Input, Modal, Segmented, Select } from './ui';

export function compliance(p: PlannedWorkout, a: Pick<Activity, 'tss' | 'movingTime'> | undefined | null, today: string): { ratio: number | null; color: string; label: string } {
  if (!a) {
    if (p.date < today) return { ratio: 0, color: 'var(--critical)', label: 'Missed' };
    return { ratio: null, color: 'var(--line-strong)', label: 'Planned' };
  }
  const ratio = p.plannedTss && a.tss ? a.tss / p.plannedTss : p.plannedDuration ? a.movingTime / p.plannedDuration : null;
  if (ratio == null) return { ratio, color: 'var(--good)', label: 'Completed' };
  if (ratio >= 0.8 && ratio <= 1.2) return { ratio, color: 'var(--good)', label: 'On plan' };
  if (ratio >= 0.5 && ratio <= 1.5) return { ratio, color: 'var(--warning)', label: ratio < 1 ? 'Under' : 'Over' };
  return { ratio, color: 'var(--serious)', label: ratio < 1 ? 'Well under' : 'Well over' };
}

export const PRIORITY_COLOR: Record<string, string> = { A: 'var(--critical)', B: 'var(--serious)', C: 'var(--muted)' };

/** Add a race: its name, day and how much it matters. (Workouts come from TrainerRoad.) */
export function AddRace({ date, onClose }: { date: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [raceDate, setRaceDate] = useState(date);
  const [priority, setPriority] = useState<'A' | 'B' | 'C'>('A');
  const [sport, setSport] = useState<Sport>('ride');
  const add = useAction((b: unknown) => http('/events', { method: 'POST', json: b }), { onSuccess: onClose, success: 'Race added' });
  return (
    <Modal open onClose={onClose} title="Add a race" width={520}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Gran Fondo" autoFocus />
        </Field>
        <Field label="Date">
          <Input type="date" value={raceDate} onChange={(e) => setRaceDate(e.target.value)} />
        </Field>
        <Field label="Sport">
          <Select value={sport} onChange={(e) => setSport(e.target.value as Sport)}>
            {Object.entries(SPORT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" hint="A: the goal you peak for · B: important · C: train through it" className="col-span-2">
          <Segmented value={priority} onChange={setPriority} options={[{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }]} />
        </Field>
        <p className="col-span-2 text-[12px] text-muted">The forecast rides TrainerRoad’s plan to it. Races planned in TrainerRoad show here on their own.</p>
        <div className="col-span-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={add.isPending} disabled={!name.trim() || !raceDate} onClick={() => add.mutate({ date: raceDate, name: name.trim(), priority, sport })}>
            Add race
          </Button>
        </div>
      </div>
    </Modal>
  );
}
