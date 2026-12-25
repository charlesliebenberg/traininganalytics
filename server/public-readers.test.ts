import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';

process.env.DB_PATH = ':memory:';
process.env.APP_PASSWORD = 'local-test-password';
const app = new Hono();
let day: string;

beforeAll(async () => {
  const { q } = await import('./db');
  const { today } = await import('./aggregate');
  const { familyReader } = await import('./family-reader');
  const { LIEBENBERG_EDITION } = await import('./family-edition');
  const { trainingReader } = await import('./training-reader');
  const { requireAuth } = await import('./auth');
  app.route('/api/family-reader', familyReader);
  app.route('/api/training-reader', trainingReader);
  app.use('/api/*', requireAuth);
  app.all('/api/*', c => c.text('private'));
  day = today();
  for (const distance of [1200, 3400]) {
    q.run(`INSERT INTO activities(source,name,sport,local_date,start_time,moving_time,distance,tss,tss_override,polyline,description,avg_hr)
      VALUES('manual','private','run',?,?,300,?,40,25,'route','secret',130)`, day,day,distance);
  }
  q.run("INSERT INTO planned_workouts(date,sport,title,planned_duration,planned_tss) VALUES(?,'ride','private',3600,70)",day);
  q.run("INSERT INTO family (rev,data) VALUES(1,?)",JSON.stringify({title:'Private draft'}));
  q.run("INSERT INTO family_public VALUES (?,?)",LIEBENBERG_EDITION,JSON.stringify({
    title: 'The Liebenberg Family',
    rootId: 'family-root',
    people: [{id:'family-root',name:'Liebenberg & Roux',sources:[]}],
    artifacts: [{image:'published'}],
  }));
  q.run("INSERT INTO family_public VALUES (?,?)",createHash('sha256').update('a'.repeat(40)).digest('hex'),JSON.stringify({title:'Existing link'}));
  for (const id of ['published','private']) q.run("INSERT INTO family_files(id,type,data) VALUES(?,'image/png',?)",id,new Uint8Array([1]));
});

describe('password-free tiles', () => {
  it('only serves grouped training fields, even when extra data is requested', async () => {
    const res = await app.request('/api/training-reader?streams=1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['history','planned','today','trend']);
    expect(body.history).toEqual([{date:day,sport:'run',count:2,seconds:600,distance:4600,load:50}]);
    expect(body.planned).toEqual([{date:day,sport:'ride',count:1,seconds:3600,distance:0,load:70}]);
    expect(body.trend).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/private|secret|route|avg_hr/);
  });
  it('pins the public tree and image lookup to the published edition', async () => {
    const read = async (id:string) => (await app.request('/api/family-reader/'+id)).json();
    expect(await read('public')).toEqual({family:{
      title: 'The Liebenberg Family',
      rootId: 'family-root',
      people: [{id:'family-root',name:'Charles Liebenberg',sources:[]}],
      artifacts: [{image:'published'}],
    }});
    expect(await read('a'.repeat(40))).toMatchObject({family:{title:'Existing link'}});
    expect((await app.request('/api/family-reader/public/files/published')).status).toBe(200);
    expect((await app.request('/api/family-reader/public/files/private')).status).toBe(404);
  });
  it('still requires authentication for mutations and private data', async () => {
    for(const path of ['training-reader','family-reader/public','family','preferences','activities/1','sync']){
      for(const method of ['POST','PUT','PATCH','DELETE'])
        expect((await app.request('/api/'+path,{method})).status).toBe(401);
    }
    for(const path of ['family','admin/snapshot','activities','preferences','sleep','auth/strava/start'])
      expect((await app.request('/api/'+path)).status).toBe(401);
  });
});
