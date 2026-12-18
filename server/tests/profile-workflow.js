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
  db.prepare('INSERT INTO users(name,username,password_hash,role) VALUES(?,?,?,?)')
    .run('Profile Admin','profile-admin',bcrypt.hashSync('fixture-password',4),'admin');
  token=(await request('/auth/login',{username:'profile-admin',password:'fixture-password'})).token;
  const admin=token;
  const tournament=async name=>(await request('/tournaments',{name})).id;
  const first=await tournament('Year One');
  const second=await tournament('Year Two');
  const makeEvent=async(tournament_id,event_type='mens_singles')=>(await request('/events',{tournament_id,name:event_type,event_type})).id;
  const a=await makeEvent(first),b=await makeEvent(second);
  const workbook=xlsx.read(await request('/entries/template/'+a),{type:'buffer'});
  const headers=xlsx.utils.sheet_to_json(workbook.Sheets['报名名单'],{header:1})[0];
  workbook.Sheets['报名名单']=xlsx.utils.aoa_to_sheet([headers,['Alex','2026001','男','Old College','12345',1]]);
  const roster=xlsx.write(workbook,{type:'buffer',bookType:'xlsx'});
  await request('/entries/import',{event_id:a,xlsx:roster});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM player_profiles').get().n,0);
  await request('/entries/import',{event_id:a,xlsx:roster,mode:'commit'});
  const old=db.prepare('SELECT * FROM players WHERE tournament_id=?').get(first);
  assert.ok(old.profile_id);
  const p=await request('/profiles/'+old.profile_id);
  assert.ok(p.logs.some(log=>log.action==='register' && log.operator_id));
  assert.equal(p.registrations[0].projects[0].seed,1);
  const same=(await request('/players',{tournament_id:second,name:'Alex',student_id:'2026001',gender:'男',college:'New College'})).id;
  assert.equal(db.prepare('SELECT profile_id FROM players WHERE id=?').get(same).profile_id,old.profile_id);
  await request('/entries',{event_id:b,entry_type:'individual',player_ids:[same],seed:7},201);
  const oldEntry=db.prepare('SELECT * FROM entries WHERE event_id=?').get(a);
  db.prepare("UPDATE tournament_events SET results_locked=1 WHERE id=?").run(a);
  await request('/profiles/'+p.id,{...p,name:'Alex Updated',college:'Current College',previous:p.revision},200,'PUT');
  assert.equal(db.prepare('SELECT name FROM players WHERE id=?').get(old.id).name,'Alex');
  assert.equal(db.prepare('SELECT display_name FROM entries WHERE id=?').get(oldEntry.id).display_name,'Alex');
  const third=await tournament('Year Three');
  await request('/profiles/'+p.id+'/register',{tournament_id:third});
  await request('/profiles/'+p.id+'/register',{tournament_id:third});
  const newest=db.prepare('SELECT * FROM players WHERE tournament_id=?').get(third);
  assert.equal(newest.name,'Alex Updated');
  assert.equal(newest.college,'Current College');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM players WHERE tournament_id=?').get(third).n,1);
  await request('/players/'+same,{name:'Alex Year Two',college:'Year Two Only'},200,'PUT');
  assert.equal(db.prepare('SELECT name FROM player_profiles WHERE id=?').get(p.id).name,'Alex Updated');
  assert.equal(db.prepare('SELECT display_name FROM entries WHERE event_id=?').get(b).display_name,'Alex Year Two');
  await request('/players/'+same+'/status',{status:'withdrawn'},400);
  await request('/players/'+newest.id+'/status',{status:'withdrawn'});
  const c=await makeEvent(third);
  await request('/entries',{event_id:c,entry_type:'individual',player_ids:[newest.id]},400);
  await request('/players/'+newest.id+'/status',{status:'active'});
  await request('/entries',{event_id:c,entry_type:'individual',player_ids:[newest.id]},201);
  const projectEntry=(await request('/entries/by-event/'+c))[0];
  await request('/entries/'+projectEntry.id+'/withdraw',{});
  await request('/players/'+newest.id+'/status',{status:'withdrawn'});
  await request('/entries/'+projectEntry.id+'/restore',{},409);
  await request('/players/'+newest.id+'/status',{status:'active'});
  await request('/entries/'+projectEntry.id+'/restore',{});
  const teamEvent=await makeEvent(third,'team');
  const otherMember=(await request('/players',{tournament_id:third,name:'Team Opponent',gender:'男',student_id:'2026999',college:'Other Team'})).id;
  const teamA=(await request('/teams',{event_id:teamEvent,college:'Current College'})).id;
  const teamB=(await request('/teams',{event_id:teamEvent,college:'Other Team'})).id;
  await request('/teams/'+teamA+'/members',{player_id:newest.id});
  await request('/teams/'+teamB+'/members',{player_id:otherMember});
  const teamStage=(await request('/stages',{tournament_id:third,event_id:teamEvent,name:'Team Group',type:'group'})).id;
  const teamEntries=await request('/draws/'+teamStage+'/entries');
  await request('/draws/'+teamStage+'/group',{ids:teamEntries.map(entry=>entry.id),name:'A'});
  const teamMatch=(await request('/draws/'+teamStage)).matches[0];
  await request('/draws/'+teamStage+'/score',{match:teamMatch.id,previous:null,score_detail:JSON.stringify({sets:[[2,0]]})});
  const teamHistory=(await request('/profiles/'+p.id)).registrations.find(r=>r.tournament_id===third);
  assert.ok(teamHistory.projects.some(project=>project.event==='team'));
  assert.ok(teamHistory.results.some(match=>match.id===teamMatch.id && match.match_type==='team' && match.won===1));
  const latest=await request('/profiles/'+p.id);
  assert.equal(latest.registrations.length,3);
  await request('/profiles/'+p.id,{...latest,previous:p.revision},400,'PUT');
  await request('/profiles/'+p.id+'/status',{status:'inactive',previous:latest.revision});
  const fourth=await tournament('Year Four');
  await request('/profiles/'+p.id+'/register',{tournament_id:fourth},400);
  const inactive=await request('/profiles/'+p.id);
  await request('/profiles/'+p.id+'/status',{status:'active',previous:inactive.revision});
  await request('/players',{tournament_id:fourth,name:'Different Person',student_id:'2026001',gender:'男'},400);
  const listed=await request('/profiles?q=2026001&tournament_id='+first);
  assert.equal(listed.rows.length,1);
  assert.equal(listed.rows[0].local_registration_id,old.id);
  // Simulate conflicting historic identities, then explicitly merge after review.
  const duplicate=db.prepare('INSERT INTO player_profiles(name,gender,student_id,college) VALUES(?,?,?,?)')
    .run('Historic Alex','男','2026001','Historic College').lastInsertRowid;
  await request('/profiles/'+duplicate+'/register',{tournament_id:first},400);
  await request('/profiles/'+duplicate+'/register',{tournament_id:fourth});
  const duplicateRegistration=db.prepare('SELECT * FROM players WHERE profile_id=?').get(duplicate);
  const duplicateStatus=await request('/profiles/'+duplicate);
  const targetStatus=await request('/profiles/'+p.id);
  await request('/profiles/'+duplicate+'/merge',{
    target:p.id,previous:duplicateStatus.revision,target_previous:targetStatus.revision
  });
  await request('/profiles/'+duplicate,null,404);
  assert.equal(db.prepare('SELECT profile_id FROM players WHERE id=?').get(duplicateRegistration.id).profile_id,p.id);
  assert.equal((await request('/profiles/'+p.id)).registrations.length,4);
  assert.equal(db.prepare('SELECT name FROM players WHERE id=?').get(old.id).name,'Alex');
  const backup=await request('/tournaments/'+first+'/backup');
  assert.equal(backup.tables.player_profiles.length,1);
  assert.ok(backup.tables.player_profile_logs.length>0);
  assert.ok(backup.tables.player_profile_logs.every(log=>log.tournament_id===first));
  token='';
  await request('/profiles',null,401);
  token=admin;
  await request('/auth/users',{name:'Staff',username:'profile-staff',role:'referee',password:'fixture-password'});
  token=(await request('/auth/login',{username:'profile-staff',password:'fixture-password'})).token;
  await request('/profiles',null,403);
  token=admin;
  console.log('Three-layer import, independent snapshots, project seeds, history, audit, status and permissions passed');

  const migrationPath=path.join(temp,'migration.db');
  const SQL=await require('sql.js')();
  const oldDb=new SQL.Database();
  oldDb.run(`CREATE TABLE tournaments(id INTEGER PRIMARY KEY,name TEXT NOT NULL,scoring_config TEXT NOT NULL DEFAULT '{}',status TEXT DEFAULT 'upcoming',is_hidden INTEGER DEFAULT 0,created_at TEXT);
    CREATE TABLE players(id INTEGER PRIMARY KEY,tournament_id INTEGER NOT NULL,name TEXT NOT NULL,gender TEXT,student_id TEXT,college TEXT,phone TEXT,seed INTEGER);
    INSERT INTO tournaments(id,name) VALUES(1,'Old A'),(2,'Old B'),(3,'Old C');
    INSERT INTO players(id,tournament_id,name,gender,student_id,college) VALUES
      (41,1,'Same Person','male','9001','Old'),(42,2,'Same Person','男','9001','New'),
      (43,3,'Conflicting Name','男','9001','Other'),(44,1,'No Identity','男',NULL,'Old'),(45,2,'No Identity','男',NULL,'New');`);
  fs.writeFileSync(migrationPath,oldDb.export());oldDb.close();
  const child=`const db=require('./server/db'); const pause=()=>new Promise(r=>setTimeout(r,10)); (async()=>{while(!db.ready)await pause(); console.log(JSON.stringify(db.prepare('SELECT id,profile_id,name,college FROM players ORDER BY id').all()));})()`;
  const migrate=()=>JSON.parse(execFileSync(process.execPath,['-e',child],{
    cwd:path.resolve(__dirname,'../..'),env:{...process.env,TENNIS_DATABASE_PATH:migrationPath},encoding:'utf8'
  }).trim().split('\n').at(-1));
  const migrated=migrate();
  assert.deepEqual(migrate(),migrated);
  assert.equal(migrated[0].id,41);
  assert.equal(migrated[0].profile_id,migrated[1].profile_id);
  assert.notEqual(migrated[0].profile_id,migrated[2].profile_id);
  assert.notEqual(migrated[3].profile_id,migrated[4].profile_id);
  assert.equal(migrated[0].college,'Old');
  assert.equal(migrated[1].college,'New');
  console.log('Legacy migration preserves ids and historical snapshots, keeps conflicts separate and is restart-safe');
}
test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
