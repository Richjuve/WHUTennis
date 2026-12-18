// Run against a stopped server, or an isolated TENNIS_DATABASE_PATH copy.
const fs=require('fs');
const path=require('path');
const db=require('../db');
const resolve=require('../utils/resolveScoring');
const {result}=require('../utils/drawRules');
async function main(){
  while(!db.ready) await new Promise(r=>setTimeout(r,20));
  const tournament=db.prepare('SELECT * FROM tournaments WHERE id=12').get();
  if(tournament?.name!=='2026 武汉大学网球迎新赛') throw Error('赛事身份不匹配，停止修复');
  const matches=db.prepare('SELECT m.* FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id=12 ORDER BY m.id').all();
  const stages=db.prepare('SELECT * FROM stages WHERE tournament_id=12').all();
  if(matches.length!==100 || matches.some(m=>m.status!=='finished'||!m.winner_id)) throw Error('历史赛果状态已改变，需重新审核');
  if(db.prepare('SELECT id FROM tournament_events WHERE tournament_id=12 AND results_locked=1').all().length) throw Error('项目已锁定，需先审核解锁');
  const before=matches.map(m=>({id:m.id,score_detail:m.score_detail,winner_id:m.winner_id,player1_id:m.player1_id,player2_id:m.player2_id}));
  const report={tournament:tournament.name,createdEntries:0,normalizedScores:0,snapshots:0};
  db.transaction(()=>{
    db.exec('CREATE TABLE IF NOT EXISTS historical_repairs (key TEXT PRIMARY KEY, original_json TEXT NOT NULL, report_json TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)');
    if(db.prepare('SELECT key FROM historical_repairs WHERE key=?').get('freshman-2026-v1')){report.alreadyRepaired=true;return;}
    for(const stage of stages){
      const ids=new Set(matches.filter(m=>m.stage_id===stage.id).flatMap(m=>[m.player1_id,m.player2_id]));
      for(const id of ids){
        if(db.prepare("SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id=e.id WHERE e.event_id=? AND em.player_id=? AND e.status='active'").get(stage.event_id,id)) continue;
        const p=db.prepare('SELECT * FROM players WHERE id=? AND tournament_id=12').get(id);
        if(!p) throw Error('选手归属不匹配');
        const entry=db.prepare("INSERT INTO entries(event_id,entry_type,display_name,status,seed) VALUES(?,'individual',?,'active',?)").run(stage.event_id,p.name,p.seed);
        db.prepare('INSERT INTO entry_members(entry_id,player_id,position) VALUES(?,?,1)').run(entry.lastInsertRowid,id);
        report.createdEntries++;
      }
    }
    for(const m of matches){
      const config=resolve(m),detail=JSON.parse(m.score_detail);
      if(config.format==='match_tiebreak' && !detail.walkover && !detail.format){
        if(detail.sets?.length!==1) throw Error(`比赛${m.id}的旧比分无法确定`);
        detail.format='match_tiebreak';detail.score=detail.sets[0].map(Number);
        // Keep the original sets for legacy scoreboard rendering and statistics.
        db.prepare('UPDATE matches SET score_detail=? WHERE id=?').run(JSON.stringify(detail),m.id);
        report.normalizedScores++;
      }
      const checked=result(detail,config,false);
      if(m['player'+checked.side+'_id']!==m.winner_id) throw Error(`比赛${m.id}胜者与比分不符`);
      if(!m.scoring_config_snapshot){db.prepare('UPDATE matches SET scoring_config_snapshot=? WHERE id=?').run(JSON.stringify(config),m.id);report.snapshots++;}
    }
    const results=require('../utils/finalResults');
    report.events=[3,4].map(id=>results(id));
    if(report.events.some(e=>e.blockers.length)) throw Error(JSON.stringify(report.events.map(e=>e.blockers)));
    report.events=report.events.map(e=>({event:e.event.name,groups:e.rankings.length,placings:e.placings}));
    db.prepare('INSERT INTO historical_repairs(key,original_json,report_json) VALUES(?,?,?)').run('freshman-2026-v1',JSON.stringify(before),JSON.stringify(report));
  })();
  if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw Error('数据库完整性校验失败');
  console.log(JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
