const db = require('../db');
const resolveScoring = require('./resolveScoring');
const {standings} = require('./drawRules');

module.exports = function finalResults(eventId) {
  const event=db.prepare('SELECT * FROM tournament_events WHERE id=?').get(eventId);
  if (!event) return null;
  const stages=db.prepare('SELECT * FROM stages WHERE event_id=? ORDER BY order_index,id').all(eventId);
  const matches=db.prepare('SELECT m.* FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.event_id=? ORDER BY m.id').all(eventId);
  const groups=db.prepare('SELECT g.* FROM groups g JOIN stages s ON s.id=g.stage_id WHERE s.event_id=? ORDER BY g.id').all(eventId);
  const ties=db.prepare('SELECT t.* FROM team_ties t JOIN stages s ON s.id=t.stage_id WHERE s.event_id=? ORDER BY t.id').all(eventId);
  const blockers=[];
  if (!stages.length || !matches.length) blockers.push('该项目尚无完整比赛阶段和对阵。');
  if (stages.some(stage=>!matches.some(match=>match.stage_id===stage.id))) blockers.push('仍有未编排对阵的阶段。');
  const skipped=new Set(db.prepare(`SELECT tm.match_id FROM team_tie_matches tm JOIN team_ties t ON t.id=tm.team_tie_id
    JOIN stages s ON s.id=t.stage_id WHERE s.event_id=? AND tm.status='not_required'`).all(eventId).map(row=>row.match_id));
  const unfinished=matches.filter(m=>m.status!=='bye' && !skipped.has(m.id) &&
    (m.status!=='finished' || !m.score_detail || !(m.winner_entry_id || m.winner_id)));
  if (unfinished.length) blockers.push(`还有 ${unfinished.length} 场比赛未完成。`);
  const pending=matches.filter(m=>stages.find(s=>s.id===m.stage_id)?.draw_version &&
    stages.find(s=>s.id===m.stage_id)?.type==='knockout' && (m.winner_entry_id || m.status==='bye') && !m.advance_confirmed);
  if (pending.length) blockers.push(`还有 ${pending.length} 场晋级或名次未确认。`);
  if (ties.some(t=>t.status!=='completed')) blockers.push('仍有团体对抗未完成。');
  const rankings=[];
  for (const group of groups) {
    const stage=stages.find(s=>s.id===group.stage_id);
    const games=matches.filter(m=>m.group_id===group.id);
    if (!games.length) {blockers.push(`${stage.name} · ${group.name} 尚无对阵。`);continue;}
    const normalized=stage.draw_version ? games : games.map(game=>({
      ...game,player1_entry_id:game.player1_id,player2_entry_id:game.player2_id,
      winner_entry_id:game.winner_id,scoring_config_snapshot:JSON.stringify(resolveScoring(game))
    }));
    let rows;
    try { rows=standings(normalized,JSON.parse(group.tie_order || '[]'),JSON.parse(group.historical_rank_order || '[]')); }
    catch(error) {blockers.push(`${stage.name} · ${group.name} 的比分需要核对：${error.message}`);continue;}
    const legacyRanks=stage.draw_version ? [] : db.prepare('SELECT player_id,final_rank FROM group_players WHERE group_id=?').all(group.id);
    const hasLegacyDecision=legacyRanks.length===rows.length && legacyRanks.every(row=>row.final_rank>0) &&
      new Set(legacyRanks.map(row=>row.final_rank)).size===rows.length;
    if (hasLegacyDecision) rows.sort((a,b)=>legacyRanks.find(row=>row.player_id===a.id).final_rank-legacyRanks.find(row=>row.player_id===b.id).final_rank);
    if (rows.some(row=>row.tied) && !group.tie_order && !hasLegacyDecision) blockers.push(`${stage.name} · ${group.name} 仍有排名待裁定。`);
    rankings.push({stage:stage.name,group:group.name,rows:rows.map((row,index)=>({
      rank:index+1,name:stage.draw_version ? db.prepare('SELECT display_name FROM entries WHERE id=?').get(row.id)?.display_name : db.prepare('SELECT name FROM players WHERE id=?').get(row.id)?.name
    }))});
  }
  const placings=[];
  const nameOf=(m,winner=true)=>{
    const id=m.winner_entry_id || m.winner_id;
    const first=(m.player1_entry_id || m.player1_id)===id;
    const side=(first===winner) ? 1 : 2;
    return m['player'+side+'_entry_id']
      ? db.prepare('SELECT display_name AS name FROM entries WHERE id=?').get(m['player'+side+'_entry_id'])?.name
      : db.prepare('SELECT name FROM players WHERE id=?').get(m['player'+side+'_id'])?.name;
  };
  for (const stage of stages.filter(s=>s.type==='knockout')) {
    const games=matches.filter(m=>m.stage_id===stage.id);
    const max=Math.max(0,...games.map(m=>Number(m.round)||0));
    const final=games.find(m=>Number(m.round)===max && max>0 && (m.winner_entry_id || m.winner_id));
    const bronze=games.find(m=>m.round==='third_place' && (m.winner_entry_id || m.winner_id));
    if (final) placings.push({stage:stage.name,champion:nameOf(final),runnerUp:nameOf(final,false),third:bronze ? nameOf(bronze) : null});
  }
  const logs=db.prepare('SELECT * FROM event_result_logs WHERE event_id=? ORDER BY id DESC LIMIT 10').all(eventId);
  return {
    event:{id:event.id,name:event.name,results_locked:!!event.results_locked,results_locked_at:event.results_locked_at},
    blockers:[...new Set(blockers)],rankings,placings,logs,
    revision:JSON.stringify([event.results_revision,stages,matches,groups,ties])
  };
};
