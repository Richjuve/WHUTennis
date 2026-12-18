// One-time conversion of the audited 2026 freshman archive. Runs during DB startup,
// before requests can write to the in-memory database.
module.exports=function migrateFreshmanDraw(db,databasePath){
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  if(!get("SELECT name FROM sqlite_master WHERE type='table' AND name='historical_repairs'"))return;
  if(!get("SELECT key FROM historical_repairs WHERE key='freshman-2026-v1'") ||
     get("SELECT key FROM historical_repairs WHERE key='freshman-2026-draw-v2'"))return;
  const tournament=get('SELECT * FROM tournaments WHERE id=12');
  if(tournament?.name!=='2026 武汉大学网球迎新赛')throw Error('历史签表迁移：赛事身份不匹配');
  const stages=all('SELECT * FROM stages WHERE tournament_id=12 ORDER BY id');
  const matches=all('SELECT m.* FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id=12 ORDER BY m.id');
  if(stages.length!==5 || matches.length!==100 || stages.some(s=>s.draw_version) ||
    matches.some(m=>m.status!=='finished'||!m.winner_id))throw Error('历史签表迁移：数据已改变，需要重新审核');
  const lockedEvents=all('SELECT id FROM tournament_events WHERE tournament_id=12 AND results_locked=1');
  const fs=require('fs'),path=require('path');
  const backup=databasePath+'.before-new-draw-'+Date.now()+'.bak';
  fs.copyFileSync(databasePath,backup);
  const original={stages,matches,groups:all('SELECT g.* FROM groups g JOIN stages s ON s.id=g.stage_id WHERE s.tournament_id=12')};
  db.transaction(()=>{
    for(const event of lockedEvents)run('UPDATE tournament_events SET results_locked=0 WHERE id=?',event.id);
    const entry=(stage,playerId)=>{
      const rows=all("SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id=e.id WHERE e.event_id=? AND em.player_id=? AND e.status='active'",stage.event_id,playerId);
      if(rows.length!==1)throw Error(`历史签表迁移：选手 ${playerId} 的项目报名不唯一`);
      return rows[0].id;
    };
    for(const stage of stages){
      const games=matches.filter(m=>m.stage_id===stage.id);
      for(const m of games){
        let sourceA=null,sourceB=null;
        if(stage.type==='knockout' && m.round!=='1'){
          const last=Math.max(...games.map(g=>Number(g.round)||0));
          const previous=String(m.round==='third_place'?last-1:Number(m.round)-1);
          const candidates=games.filter(g=>g.round===previous);
          const source=player=>{
            const found=candidates.filter(g=>m.round==='third_place'
              ? (g.player1_id===player||g.player2_id===player)&&g.winner_id!==player
              : g.winner_id===player);
            if(found.length!==1)throw Error(`历史签表迁移：比赛 ${m.id} 的晋级来源不明确`);
            return found[0].id;
          };
          sourceA=source(m.player1_id);sourceB=source(m.player2_id);
          if(sourceA===sourceB)throw Error('晋级来源重复');
        }
        run(`UPDATE matches SET player1_entry_id=?,player2_entry_id=?,winner_entry_id=?,
          player1_source_match_id=?,player2_source_match_id=?,advance_confirmed=1 WHERE id=?`,
          entry(stage,m.player1_id),entry(stage,m.player2_id),entry(stage,m.winner_id),sourceA,sourceB,m.id);
      }
      for(const group of original.groups.filter(g=>g.stage_id===stage.id)){
        const ranks=all('SELECT player_id,final_rank FROM group_players WHERE group_id=? ORDER BY final_rank',group.id);
        if(ranks.some((r,i)=>r.final_rank!==i+1))throw Error('历史小组名次不完整');
        run('UPDATE groups SET historical_rank_order=?,tie_order=? WHERE id=?',JSON.stringify(ranks.map(r=>entry(stage,r.player_id))),JSON.stringify(ranks.map(r=>entry(stage,r.player_id))),group.id);
      }
      run('UPDATE stages SET draw_version=1 WHERE id=?',stage.id);
    }
    for(const event of lockedEvents)run('UPDATE tournament_events SET results_locked=1 WHERE id=?',event.id);
    run('INSERT INTO historical_repairs(key,original_json,report_json) VALUES(?,?,?)','freshman-2026-draw-v2',JSON.stringify(original),JSON.stringify({stages:5,matches:100,backup:path.basename(backup)}));
  })();
  console.log('迎新赛已迁移为新版签表，100 场历史比赛及原小组名次已保留');
};
