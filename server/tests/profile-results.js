const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {setTimeout:pause}=require('node:timers/promises');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'whu-profile-results-'));
process.env.TENNIS_DATABASE_PATH=path.join(temp,'results.db');
const db=require('../db');
const results=require('../utils/profileResults');
const {roundLabel}=results;
const scoring=JSON.stringify({format:'sets',bestOfSets:1,gamesPerSet:6});
async function test() {
  while(!db.ready)await pause(10);
  const tournament=db.prepare('INSERT INTO tournaments(name) VALUES(?)').run('Archive outcomes').lastInsertRowid;
  function event(name) {return db.prepare("INSERT INTO tournament_events(tournament_id,name,event_type) VALUES(?,?,'mens_singles')").run(tournament,name).lastInsertRowid;}
  function stage(eventId,type,order=1) {
    return db.prepare('INSERT INTO stages(tournament_id,event_id,name,type,order_index,draw_version) VALUES(?,?,?,?,?,1)')
      .run(tournament,eventId,type,type,order).lastInsertRowid;
  }
  const players=Array.from({length:8},(_,i)=>{
    const id=db.prepare('INSERT INTO players(tournament_id,name) VALUES(?,?)').run(tournament,'Person '+i).lastInsertRowid;
    return db.prepare('SELECT * FROM players WHERE id=?').get(id);
  });
  function entries(eventId) {return players.map(player=>{
    const id=db.prepare("INSERT INTO entries(event_id,entry_type,display_name) VALUES(?,'individual',?)").run(eventId,player.name).lastInsertRowid;
    db.prepare('INSERT INTO entry_members(entry_id,player_id) VALUES(?,?)').run(id,player.id);
    return id;
  });}
  function match(stageId,round,a,b,winner,confirmed=1,group=null) {
    return db.prepare(`INSERT INTO matches(stage_id,round,player1_entry_id,player2_entry_id,winner_entry_id,
      status,score_detail,advance_confirmed,scoring_config_snapshot,group_id)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(stageId,String(round),a,b,winner,winner?'finished':'scheduled',
      winner?JSON.stringify({sets:[winner===a?[6,0]:[0,6]]}):null,confirmed,scoring,group).lastInsertRowid;
  }
  const mainEvent=event('Main'),knockout=stage(mainEvent,'knockout'),ids=entries(mainEvent);
  match(knockout,1,ids[0],ids[1],ids[0]);
  match(knockout,1,ids[2],ids[3],ids[2]);
  match(knockout,1,ids[4],ids[5],ids[4]);
  match(knockout,1,ids[6],ids[7],ids[6]);
  match(knockout,2,ids[0],ids[2],ids[0]);
  match(knockout,2,ids[4],ids[6],ids[4]);
  const final=match(knockout,3,ids[0],ids[4],ids[0],0);
  const bronze=match(knockout,'third_place',ids[2],ids[6],null,0);
  const outcome=player=>results(player,[]).find(row=>row.event_id===mainEvent);
  assert.equal(outcome(players[0]).label,'赛果待确认');
  assert.equal(outcome(players[2]).label,'进行中 · 季军赛');
  assert.equal(outcome(players[1]).label,'止步八强');
  db.prepare('UPDATE matches SET advance_confirmed=1 WHERE id=?').run(final);
  assert.equal(outcome(players[0]).label,'冠军');
  assert.equal(outcome(players[4]).label,'亚军');
  db.prepare("UPDATE matches SET winner_entry_id=?,status='finished',advance_confirmed=1 WHERE id=?").run(ids[2],bronze);
  assert.equal(outcome(players[2]).label,'季军');
  assert.equal(outcome(players[6]).label,'第四名');
  const records=[{stage_id:knockout,round:'1'},{stage_id:knockout,round:'2'},{stage_id:knockout,round:'3'}];
  results(players[0],records);
  assert.deepEqual(records.map(record=>record.round_name),['1/4 淘汰赛','半决赛','决赛']);
  db.prepare('DELETE FROM matches WHERE id=?').run(bronze);
  assert.equal(outcome(players[2]).label,'止步四强');
  db.prepare("UPDATE tournament_events SET results_locked=1 WHERE id=?").run(mainEvent);
  assert.equal(outcome(players[0]).confirmed,true);

  const groupEvent=event('Group exit'),groupStage=stage(groupEvent,'group'),groupEntries=entries(groupEvent);
  const group=db.prepare('INSERT INTO groups(stage_id,name) VALUES(?,?)').run(groupStage,'A组').lastInsertRowid;
  match(groupStage,1,groupEntries[0],groupEntries[1],groupEntries[0],0,group);
  match(groupStage,1,groupEntries[0],groupEntries[2],groupEntries[0],0,group);
  match(groupStage,1,groupEntries[1],groupEntries[2],groupEntries[1],0,group);
  const groupOutcome=player=>results(player,[]).find(row=>row.event_id===groupEvent);
  assert.equal(groupOutcome(players[2]).label,'小组第 3 名 · 待确认出线');
  const downstream=stage(groupEvent,'knockout',2);
  db.prepare('UPDATE stages SET qualified_from=? WHERE id=?').run(groupStage,downstream);
  match(downstream,1,groupEntries[0],groupEntries[1],null,0);
  assert.equal(groupOutcome(players[2]).label,'止步小组赛第 3 名');
  assert.equal(groupOutcome(players[2]).final,true);
  const largeRounds=Array.from({length:5},(_,i)=>({round:String(i+1)}));
  assert.equal(roundLabel({round:'1'},largeRounds),'1/16 淘汰赛');
  const roundRobinEvent=event('Final round robin'),roundRobinStage=stage(roundRobinEvent,'group'),rrEntries=entries(roundRobinEvent);
  const rrGroup=db.prepare('INSERT INTO groups(stage_id,name) VALUES(?,?)').run(roundRobinStage,'Final Group').lastInsertRowid;
  match(roundRobinStage,1,rrEntries[0],rrEntries[1],rrEntries[0],0,rrGroup);
  db.prepare("UPDATE tournament_events SET status='finished' WHERE id=?").run(roundRobinEvent);
  assert.equal(results(players[0],[]).find(row=>row.event_id===roundRobinEvent).label,'冠军');
  assert.equal(results(players[1],[]).find(row=>row.event_id===roundRobinEvent).label,'亚军');
  const legacyEvent=event('Legacy knockout'),legacyStage=stage(legacyEvent,'knockout');
  db.prepare('UPDATE stages SET draw_version=0 WHERE id=?').run(legacyStage);
  const legacy=db.prepare("INSERT INTO matches(stage_id,round,player1_id,player2_id,winner_id,status,score_detail) VALUES(?,'1',?,?,?,'finished',?)");
  legacy.run(legacyStage,players[0].id,players[1].id,players[0].id,JSON.stringify({sets:[[6,0]]}));
  assert.equal(results(players[0],[]).find(row=>row.event_id===legacyEvent).label,'冠军');
  assert.equal(results(players[1],[]).find(row=>row.event_id===legacyEvent).label,'亚军');
  console.log('Round names, pending confirmation, all medal positions, semifinal/quarterfinal exits, group exit and locked results passed');
}
test().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
