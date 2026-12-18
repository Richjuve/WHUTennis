const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'whu-profiles-'));
process.env.TENNIS_DATABASE_PATH=path.join(temp,'workflow.db');
const db=require('../db');
const express=require('express');
const bcrypt=require('bcryptjs');
const xlsx=require('xlsx');
const app=express();
for (const name of ['auth','tournaments','players','profiles','events','entries','teams','draws','stages']) {
  app.use('/'+name,require('../routes/'+name));
}
let token;
async function request(url,body,status=200,method) {
  const {IncomingMessage,ServerResponse}=require('node:http');
  const req=new IncomingMessage(new (require('node:net').Socket)());
  req.method=method || (body?'POST':'GET');
  req.url=url;
  req.headers.authorization='Bearer '+(token || '');
  if (body?.xlsx) {
    const boundary='profile-roster-fixture';
    const bytes=Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="event_id"\r\n\r\n${body.event_id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="mode"\r\n\r\n${body.mode || 'preview'}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="roster.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      body.xlsx,Buffer.from(`\r\n--${boundary}--\r\n`)
    ]);
    req.headers['content-type']='multipart/form-data; boundary='+boundary;
    req.headers['content-length']=String(bytes.length);
    req.complete=true;req.push(bytes);req.push(null);
  } else req.body=body;
  const res=new ServerResponse(req);
  const bytes=await new Promise((resolve,reject)=>{res.end=data=>resolve(data);app.handle(req,res,reject);});
  assert.equal(res.statusCode,status,url+' '+(Buffer.isBuffer(bytes)?'binary response':bytes));
  return res.getHeader('Content-Type')?.includes('json')?JSON.parse(bytes):bytes;
}
async function test() {
  while(!db.ready)await pause(10);
  const jwt=require('jsonwebtoken');
  const admin=db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get();
  token=jwt.sign({id:admin.id,role:'admin'},require('../utils/sessionSecret'));
  const make=async name=>(await request('/tournaments',{name})).id;
  const first=await make('Delete me'),second=await make('Keep me');
  const player=async(tid,name,sid)=>(await request('/players',{tournament_id:tid,name,gender:'男',student_id:sid})).id;
  const a=await player(first,'Shared','shared'),b=await player(second,'Shared','shared');
  const profile=db.prepare('SELECT profile_id FROM players WHERE id=?').get(a).profile_id;
  const event=(await request('/events',{tournament_id:first,name:'单打',event_type:'mens_singles'})).id;
  const entry=(await request('/entries',{event_id:event,entry_type:'individual',player_ids:[a]},201)).id;
  const stage=db.prepare("INSERT INTO stages(tournament_id,event_id,name,type) VALUES(?,?,?,'group')").run(first,event,'Group').lastInsertRowid;
  const group=db.prepare("INSERT INTO groups(stage_id,name) VALUES(?,'A')").run(stage).lastInsertRowid;
  db.prepare('INSERT INTO group_players(group_id,player_id,final_rank) VALUES(?,?,1)').run(group,a);
  const match=db.prepare("INSERT INTO matches(stage_id,group_id,round,position,player1_id,player2_id) VALUES(?,?,'group',1,?,?)").run(stage,group,a,a).lastInsertRowid;
  db.prepare("INSERT INTO match_schedule(match_id,starts_at,ends_at,venue,court) VALUES(?,'2026-01-01T09:00','2026-01-01T10:00','Venue','1')").run(match);
  db.prepare("UPDATE tournament_events SET results_locked=1 WHERE id=?").run(event);
  await request('/tournaments/'+first,null,400,'DELETE');
  assert.ok(db.prepare('SELECT id FROM tournaments WHERE id=?').get(first));
  assert.ok(db.prepare('SELECT id FROM entries WHERE event_id=?').get(event));
  db.prepare("UPDATE tournament_events SET results_locked=0 WHERE id=?").run(event);
  await request('/tournaments/'+first,null,200,'DELETE');
  for(const [table,condition,id] of [['players','tournament_id',first],['stages','tournament_id',first],['tournament_events','tournament_id',first],['groups','id',group],['entry_members','player_id',a],['matches','id',match],['match_schedule','match_id',match]])
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${condition}=?`).get(id).n,0);
  const list=await request('/profiles');
  assert.equal(list.rows.find(p=>p.id===profile).registration_count,1);
  assert.equal((await request('/profiles/'+profile)).registrations.length,1);
  await request('/profiles/'+profile,{previous:1},400,'DELETE');
  assert.ok(db.prepare('SELECT id FROM players WHERE id=?').get(b));
  // Simulate a tournament deleted by the old route: orphan snapshots must not count.
  const old=await make('Previously deleted');
  const orphanPlayer=await player(old,'Orphan','orphan');
  const orphanProfile=db.prepare('SELECT profile_id FROM players WHERE id=?').get(orphanPlayer).profile_id;
  db.prepare('DELETE FROM tournaments WHERE id=?').run(old);
  assert.equal((await request('/profiles')).rows.find(p=>p.id===orphanProfile).registration_count,0);
  assert.equal((await request('/profiles/'+orphanProfile)).registrations.length,0);
  await request('/profiles/'+orphanProfile,{previous:999},400,'DELETE');
  const referee=jwt.sign({id:admin.id,role:'referee'},require('../utils/sessionSecret'));
  const saved=token;token=referee;
  await request('/profiles/'+orphanProfile,{previous:1},403,'DELETE');token=saved;
  await request('/profiles/'+orphanProfile,{previous:1},200,'DELETE');
  await request('/profiles/'+orphanProfile,null,404);
  execFileSync(process.execPath,['-e',`const db=require(${JSON.stringify(path.resolve(__dirname,'../db'))});const timer=setInterval(()=>{if(!db.ready)return;clearInterval(timer);if(db.prepare('SELECT id FROM player_profiles WHERE id=?').get(${orphanProfile}))process.exit(1);if(db.prepare('SELECT profile_id FROM players WHERE id=?').get(${orphanPlayer}).profile_id!==null)process.exit(2);},10);`],{env:process.env});
  db.prepare('UPDATE tournaments SET season_year=2026 WHERE id=?').run(second);
  db.prepare("UPDATE player_profiles SET college='医学院' WHERE id=?").run(profile);
  const filterProfile=(await request('/profiles',{name:'Filter Woman',gender:'女',college:'文学院'})).id;
  const filters=await request('/profiles/filters');
  assert.ok(filters.colleges.includes('医学院'));
  assert.ok(filters.years.includes(2026));
  assert.ok(!filters.tournaments.some(t=>t.id===first));
  assert.equal((await request('/profiles?gender='+encodeURIComponent('男')+'&college='+encodeURIComponent('医学院')+'&year=2026&event_tournament='+second+'&history=yes')).total,1);
  assert.equal((await request('/profiles?year=2025&event_tournament='+second)).total,0);
  assert.equal((await request('/profiles?event_tournament='+first)).total,0);
  assert.equal((await request('/profiles?history=no&gender='+encodeURIComponent('女'))).rows[0].id,filterProfile);
  assert.equal((await request('/profiles?history=no&year=2026')).total,0);
  assert.equal((await request('/profiles?gender='+encodeURIComponent('女')+'&q=Filter&status=inactive')).total,0);
  const empty=(await request('/profiles',{name:'Empty',gender:'男'})).id;
  await request('/profiles/'+empty,{previous:1},200,'DELETE');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players WHERE tournament_id=?').get(second).n,1);
  console.log('Tournament deletion cleanup, orphan counts, profile deletion, permissions, history protection and restart passed');
}
test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
