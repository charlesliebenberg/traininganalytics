import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'ta-calendar-'));
process.env.DB_PATH = join(dir, 'test.db');
let api: typeof import('./api')['api'];
let db: typeof import('./db');
let ingest: typeof import('./ingest');

beforeAll(async () => {
  db = await import('./db');
  ingest = await import('./ingest');
  ({ api } = await import('./api'));
  db.setPreferences({ autoThresholds: { ride: false, run: false, swim: false, hr: false } });
});
beforeEach(() => {
  for (const table of ['activities', 'planned_workouts', 'season_plans', 'events']) db.q.run(`DELETE FROM ${table}`);
});
afterAll(() => { db.db.close(); rmSync(dir, { recursive: true, force: true }); });

async function request(path: string, method: string, body?: unknown) {
  const res = await api.request(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(res.status).toBe(200);
  return res.json();
}
const ride = () => ingest.saveActivity({
  source: 'strava', externalId: '1', name: 'Morning ride', sport: 'ride',
  startTime: '2027-01-05T08:00:00.000Z', localDate: '2027-01-05',
  summary: { sport: 'ride', elapsedTime: 600, movingTime: 600, avgPower: 200 },
})!;

describe('calendar links', () => {
  it('relinks an activity when its sport changes', async () => {
    const p = await request('/planned', 'POST', { date: '2027-01-05', sport: 'ride', title: 'Ride' });
    const run = await request('/planned', 'POST', { date: '2027-01-05', sport: 'run', title: 'Run' });
    const id = ride();
    expect(db.getActivity(id)?.plannedId).toBe(p.id);
    await request(`/activities/${id}`, 'PATCH', { sport: 'run' });
    expect(db.q.get('SELECT activity_id FROM planned_workouts WHERE id = ?', p.id)?.activity_id).toBeNull();
    expect(db.getActivity(id)?.plannedId).toBe(run.id);
  });

  it('unlinks a completed workout when its sport changes in the builder', async () => {
    const p = await request('/planned', 'POST', { date: '2027-01-05', sport: 'ride', title: 'Ride' });
    const id = ride();
    const edited = await request(`/planned/${p.id}`, 'PATCH', { sport: 'run' });
    expect(edited.activityId).toBeNull();
    expect(db.getActivity(id)?.plannedId).toBeNull();
  });

  it('upgrades a summary to imported streams without losing the activity ID, edits or plan link', async () => {
    const p = await request('/planned', 'POST', { date: '2027-01-05', sport: 'ride', title: 'Ride' });
    const id = ride();
    await request(`/activities/${id}`, 'PATCH', { rpe: 7, tssOverride: 55, description: 'Felt strong' });
    const imported = ingest.saveActivity({
      source: 'file', externalId: 'fit-1', name: 'Imported ride', sport: 'ride',
      startTime: '2027-01-05T08:00:00.000Z', localDate: '2027-01-05',
      streams: { time: Array.from({ length: 600 }, (_, i) => i), watts: Array(600).fill(200) },
    });
    expect(imported).toBe(id);
    expect(db.getActivity(id)).toMatchObject({ plannedId: p.id, rpe: 7, tss: 55, tssMethod: 'manual', description: 'Felt strong', detailed: true });
    expect(db.q.get('SELECT activity_id FROM planned_workouts WHERE id = ?', p.id)?.activity_id).toBe(id);
    expect(db.loadStreams(id)?.watts).toHaveLength(600);
  });

  it('notifies analytics after sport edits and deletions', async () => {
    const id = ride();
    const changed = vi.fn();
    ingest.ingestEvents.onSaved.push(changed);
    try {
      await request(`/activities/${id}`, 'PATCH', { sport: 'run' });
      expect(changed).toHaveBeenCalledTimes(1);
      await request(`/activities/${id}`, 'DELETE');
      expect(changed).toHaveBeenCalledTimes(2);
    } finally { ingest.ingestEvents.onSaved.splice(ingest.ingestEvents.onSaved.indexOf(changed), 1); }
  });

  it('clears a completion when Strava deletes the activity', async () => {
    const p = await request('/planned', 'POST', { date: '2027-01-05', sport: 'ride', title: 'Ride' });
    const id = ride();
    const { stravaHandleWebhook } = await import('./providers/strava');
    stravaHandleWebhook({ object_type: 'activity', object_id: 1, aspect_type: 'delete', owner_id: 1 });
    expect(db.getActivity(id)).toBeNull();
    expect(db.q.get('SELECT activity_id FROM planned_workouts WHERE id = ?', p.id)?.activity_id).toBeNull();
  });

  it('unlinks an external workout when its sport changes', async () => {
    const { applyExternalPlan } = await import('./external-plan');
    const workout = { id: 'tr-1', date: '2027-01-05', sport: 'ride' as const, title: 'Session', description: null, duration: 600, tss: 20, if: null, structure: null };
    const plan = { from: '2027-01-04', to: '2027-01-10', workouts: [workout], races: [] };
    applyExternalPlan('trainerroad', plan);
    const id = ride();
    const plannedId = db.getActivity(id)!.plannedId;
    expect(plannedId).not.toBeNull();
    applyExternalPlan('trainerroad', { ...plan, workouts: [{ ...workout, sport: 'run' }] });
    expect(db.getActivity(id)?.plannedId).toBeNull();
    expect(db.q.get('SELECT activity_id FROM planned_workouts WHERE id = ?', plannedId)?.activity_id).toBeNull();
  });

  it('keeps one of a workout read both ways in, the copy with the ride', async () => {
    const { applyExternalPlan } = await import('./external-plan');
    const base = { sport: 'ride' as const, description: null, tss: 20, if: null, structure: null };
    const rows = () => db.q.all("SELECT title, external_id, planned_duration, activity_id FROM planned_workouts WHERE source = 'trainerroad' ORDER BY id");
    // the account's reading, and the ride done to it
    applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [{ ...base, id: 'acct-1', date: '2027-01-05', title: 'Solo ride', duration: 600 }] });
    const id = ride();
    // the calendar export's, named its way: the same workout, the ride still on it
    const cal = { ...base, id: 'acct-1_20270105T000000Z', date: '2027-01-05', title: 'Solo Ride', duration: 900 };
    expect(applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [cal] })).toEqual({ added: 0, changed: 1, removed: 0 });
    expect(rows()).toEqual([{ title: 'Solo Ride', external_id: cal.id, planned_duration: 900, activity_id: id }]);
    // two copies left by an earlier reading: the one with the ride stays, taking the export's details
    db.q.run('UPDATE planned_workouts SET title = ?, external_id = ? WHERE activity_id = ?', 'Solo ride', 'acct-1', id);
    db.q.run("INSERT INTO planned_workouts(date, sport, title, planned_duration, source, external_id) VALUES('2027-01-05', 'ride', 'Solo Ride', 900, 'trainerroad', ?)", cal.id);
    expect(applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [cal] })).toEqual({ added: 0, changed: 1, removed: 1 });
    expect(rows()).toEqual([{ title: 'Solo Ride', external_id: cal.id, planned_duration: 900, activity_id: id }]);
    expect(db.getActivity(id)?.plannedId).not.toBeNull();
    // a workout's level, which the export leaves off, is the same workout too
    applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [{ ...base, id: 'acct-2', date: '2027-01-05', title: 'Antelope +2', duration: 600 }] });
    expect(applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [{ ...base, id: 'cal-2', date: '2027-01-05', title: 'Antelope', duration: 600 }] })).toMatchObject({ added: 0 });
    // and two of the same on a day, both in the plan, stay two
    const twice = [1, 2].map((n) => ({ ...base, id: `cal-${n + 2}`, date: '2027-01-06', title: 'Solo Ride', duration: 600 }));
    applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: twice });
    expect(db.q.get("SELECT COUNT(*) AS n FROM planned_workouts WHERE date = '2027-01-06'")?.n).toBe(2);
  });

  it('knows a workout by its name however TrainerRoad spaces it or names its level', async () => {
    const { applyExternalPlan, sameWorkoutName } = await import('./external-plan');
    expect(sameWorkoutName('Antelope +2 ', 'Antelope')).toBe(true);
    expect(sameWorkoutName('Gibbs -1', 'gibbs')).toBe(true);
    expect(sameWorkoutName('Solo  ride', 'Solo Ride')).toBe(true);
    expect(sameWorkoutName('Antelope', 'Pettit')).toBe(false);
    // the account's "Antelope +2 " with the ride, the export's "Antelope" beside it: one stays, the ride on it
    const base = { sport: 'ride' as const, description: null, tss: 20, if: null, structure: null };
    applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [{ ...base, id: 'acct-3', date: '2027-01-05', title: 'Antelope +2 ', duration: 600 }] });
    const id = ride();
    db.q.run("INSERT INTO planned_workouts(date, sport, title, planned_duration, source, external_id) VALUES('2027-01-05', 'ride', 'Antelope', 600, 'trainerroad', 'cal-9')");
    expect(applyExternalPlan('trainerroad', { from: '2027-01-04', to: '2027-01-10', races: [], workouts: [{ ...base, id: 'cal-9', date: '2027-01-05', title: 'Antelope', duration: 600 }] })).toEqual({ added: 0, changed: 1, removed: 1 });
    expect(db.q.all("SELECT title, external_id, activity_id FROM planned_workouts WHERE source = 'trainerroad'")).toEqual([{ title: 'Antelope', external_id: 'cal-9', activity_id: id }]);
  });
});

