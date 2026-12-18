const assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tennis-statistics-'));process.env.TENNIS_DATABASE_PATH=path.join(temp,'stats.db');
const db=require('../db'),stats=require('../utils/statistics');
async function test(){
  while(!db.ready)await new Promise(r=>setTimeout(r,10));
  const run=(s,...p)=>db.prepare(s).run(...p).lastInsertRowid;
  const tournament=(name,hidden=0)=>run('INSERT INTO tournaments(name,season_year,is_hidden) VALUES(?,2026,?)',name,hidden);
  const event=(tid,type='mens_singles')=>run('INSERT INTO tournament_events(tournament_id,name,event_type) VALUES(?,?,?)',tid,type,type);
  const stage=(tid,eid)=>run("INSERT INTO stages(tournament_id,event_id,name,type,draw_version) VALUES(?,?,'决赛','knockout',1)",tid,eid);
  const player=(tid,n)=>run("INSERT INTO players(tournament_id,name,student_id,gender,college) VALUES(?,?,?,'男','医学院')",tid,'Player '+n,'SID'+n);
  const entry=(eid,ids)=>{const id=run("INSERT INTO entries(event_id,entry_type,display_name) VALUES(?,?,?)",eid,ids.length===2?'pair':'individual',ids.join('/'));for(const p of ids)run('INSERT INTO entry_members(entry_id,player_id) VALUES(?,?)',id,p);return id;};
  const score={sets:[[6,3]]};
  const config=JSON.stringify({bestOfSets:1,gamesPerSet:6});
  const match=(sid,a,b,winner,detail=score,type='singles',status='finished')=>run(`INSERT INTO matches(stage_id,round,position,player1_entry_id,player2_entry_id,winner_entry_id,score_detail,scoring_config_snapshot,status,match_type,advance_confirmed)
    VALUES(?,'1',1,?,?,?,?,?,?,?,1)`,sid,a,b,winner,detail?JSON.stringify(detail):null,config,status,type);
  const first=tournament('First'),e1=event(first),s1=stage(first,e1),p1=player(first,1),p2=player(first,2),a1=entry(e1,[p1]),b1=entry(e1,[p2]);
  const profile=db.prepare('SELECT profile_id FROM players WHERE id=?').get(p1).profile_id;
  const m1=match(s1,a1,b1,a1);
  match(s1,a1,b1,a1,{walkover:true,walkoverType:'wo',winnerWalkover:1});
  match(s1,a1,b1,null,null,'singles','bye');
  const second=tournament('Second'),e2=event(second),s2=stage(second,e2),q1=player(second,1),q2=player(second,2),a2=entry(e2,[q1]),b2=entry(e2,[q2]);
  const m2=match(s2,b2,a2,b2,{walkover:true,walkoverType:'ret',winnerWalkover:1,sets:[[2,1]]});
  let h=stats.h2h(m2);assert.deepEqual(h.wins,[0,1]);assert.equal(h.total,1);
  let c=stats.career(profile);assert.equal(c.length,2);assert.equal(c.filter(m=>m.won).length,1);
  const hidden=tournament('Hidden',1),eh=event(hidden),sh=stage(hidden,eh),ha=entry(eh,[player(hidden,1)]),hb=entry(eh,[player(hidden,2)]);
  match(sh,ha,hb,ha);
  assert.equal(stats.h2h(m2).total,1);assert.equal(stats.h2h(m2,true).total,2);assert.equal(stats.tournamentStats(hidden,null),null);
  // Corrections are reflected immediately; no stale cached totals.
  db.prepare('UPDATE matches SET winner_entry_id=? WHERE id=?').run(b1,m1);assert.deepEqual(stats.h2h(m2).wins,[1,0]);
  const double=event(second,'open_doubles'),sd=stage(second,double),q3=player(second,3),q4=player(second,4);
  const pairA=entry(double,[q1,q3]),pairB=entry(double,[q2,q4]);
  const dm1=match(sd,pairA,pairB,pairA,score,'doubles'),dm2=match(sd,pairB,pairA,pairB,score,'doubles');
  assert.equal(stats.h2h(dm2).total,1);assert.equal(stats.h2h(dm2).matches[0].id,dm1);
  const changed=entry(double,[q1,q4]);const dm3=match(sd,changed,pairB,changed,score,'doubles');assert.equal(stats.h2h(dm3).total,0);
  assert.equal(stats.career(profile).filter(m=>m.discipline==='doubles').length,3);
  const team=event(second,'team'),st=stage(second,team);match(st,a2,b2,a2,score,'singles');
  assert.equal(stats.career(profile).filter(m=>m.discipline==='singles').length,3);
  const recap=stats.tournamentStats(first);assert.equal(recap.summary.players,2);assert.equal(recap.summary.walkovers,1);assert.equal(recap.summary.total,2);assert.equal(recap.summary.completed,2);assert.equal(recap.colleges[0].count,2);
  db.prepare('DELETE FROM tournaments WHERE id=?').run(first);assert.equal(stats.h2h(m2).total,0);assert.ok(!stats.career(profile).some(m=>m.id===m1));
  // Historical player-id matches and new entry matches resolve to the same profile.
  const legacy=run("INSERT INTO stages(tournament_id,event_id,name,type) VALUES(?,?,'Legacy','group')",second,e2);
  run("INSERT INTO matches(stage_id,player1_id,player2_id,winner_id,status,score_detail) VALUES(?,?,?,?,'finished',?)",legacy,q1,q2,q1,JSON.stringify(score));
  assert.equal(stats.h2h(m2).total,1);
  const tb=match(s2,a2,b2,a2,{format:'match_tiebreak',score:[7,5]});
  db.prepare('UPDATE matches SET scoring_config_snapshot=? WHERE id=?').run(JSON.stringify({format:'match_tiebreak',target:7}),tb);
  const four=match(s2,a2,b2,a2,{sets:[[4,3]]});
  db.prepare('UPDATE matches SET scoring_config_snapshot=? WHERE id=?').run(JSON.stringify({format:'sets',gamesPerSet:4,bestOfSets:1}),four);
  const deciding=match(s2,a2,b2,a2,{sets:[[6,4],[4,6],[10,8]]});
  db.prepare('UPDATE matches SET scoring_config_snapshot=? WHERE id=?').run(JSON.stringify({gamesPerSet:6,bestOfSets:3,decidingSet:{mode:'super_tiebreak'}}),deciding);
  const counts=stats.tournamentStats(second).summary;assert.equal(counts.tiebreak7,1);assert.equal(counts.setTiebreaks,1);assert.equal(counts.decidingSets,1);
  const app=require('express')();app.use('/statistics',require('../routes/statistics'));
  async function get(url,token){
    const {IncomingMessage,ServerResponse}=require('http');const req=new IncomingMessage(new (require('net').Socket)());req.method='GET';req.url=url;req.headers=token?{authorization:'Bearer '+token}:{};
    const res=new ServerResponse(req);let bytes;await new Promise((resolve,reject)=>{res.end=data=>{bytes=data;resolve();};app.handle(req,res,reject);});return {status:res.statusCode,body:bytes};
  }
  assert.equal((await get('/statistics/tournaments/'+hidden)).status,404);
  assert.equal((await get('/statistics/tournaments/'+hidden,'bad-token')).status,404);
  const token=require('jsonwebtoken').sign({id:1,role:'admin'},require('../utils/sessionSecret'));
  assert.equal((await get('/statistics/tournaments/'+hidden,token)).status,200);
  const publicStats=await get('/statistics/tournaments/'+second);assert.equal(publicStats.status,200);assert.ok(!publicStats.body.includes('SID'));
  console.log('Statistics passed: legacy/v1 identity, career wins, W/O/RET/bye, doubles partners, team isolation, hidden events, corrections and deleted tournaments');
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
