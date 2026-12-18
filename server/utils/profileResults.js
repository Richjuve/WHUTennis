const db=require('../db');
const resolveScoring=require('./resolveScoring');
const {standings}=require('./drawRules');

function roundLabel(match,stageMatches) {
  if (match.round==='third_place') return '季军赛';
  const last=Math.max(0,...stageMatches.map(row=>Number(row.round)||0));
  const distance=last-Number(match.round);
  if (!Number.isFinite(distance) || Number(match.round)<=0 || distance<0) return '淘汰赛';
  if (distance===0) return '决赛';
  if (distance===1) return '半决赛';
  return `1/${2**distance} 淘汰赛`;
}

function groupRanking(stage,group,matches) {
  const normalized=stage.draw_version ? matches : matches.map(match=>({
    ...match,player1_entry_id:match.player1_id,player2_entry_id:match.player2_id,
    winner_entry_id:match.winner_id,scoring_config_snapshot:JSON.stringify(resolveScoring(match))
  }));
  try {
    const rows=standings(normalized,JSON.parse(group.tie_order || '[]'),JSON.parse(group.historical_rank_order || '[]'));
    if (!stage.draw_version) {
      const legacy=db.prepare('SELECT player_id,final_rank FROM group_players WHERE group_id=?').all(group.id);
      if (legacy.length===rows.length && legacy.every(row=>row.final_rank>0) &&
        new Set(legacy.map(row=>row.final_rank)).size===rows.length) {
        rows.sort((a,b)=>legacy.find(row=>row.player_id===a.id).final_rank-legacy.find(row=>row.player_id===b.id).final_rank);
        return {rows,decided:true};
      }
    }
    return {rows,decided:!!group.tie_order || !rows.some(row=>row.tied)};
  } catch {return {rows:[],decided:false};}
}

// Result labels are derived from current confirmed scores, including reopened corrections.
module.exports=function profileResults(registration,history) {
  const stages=db.prepare('SELECT * FROM stages WHERE tournament_id=? ORDER BY order_index,id').all(registration.tournament_id);
  const matches=db.prepare('SELECT m.* FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id=?').all(registration.tournament_id);
  const entries=new Set(db.prepare('SELECT entry_id FROM entry_members WHERE player_id=?').all(registration.id).map(row=>row.entry_id));
  const teams=new Set(db.prepare('SELECT team_id FROM team_members WHERE player_id=?').all(registration.id).map(row=>row.team_id));
  for (const entry of db.prepare('SELECT id,team_id FROM entries WHERE team_id IS NOT NULL').all()) {
    if (teams.has(entry.team_id)) entries.add(entry.id);
  }
  const belongs=match=>entries.has(match.player1_entry_id) || entries.has(match.player2_entry_id) ||
    match.player1_id===registration.id || match.player2_id===registration.id;
  const won=match=>entries.has(match.winner_entry_id) || match.winner_id===registration.id;
  const settled=(match,stage)=>match.status==='bye' || (match.status==='finished' &&
    !!(match.winner_entry_id || match.winner_id) && (!stage.draw_version || !!match.advance_confirmed));
  for (const record of history) {
    const stage=stages.find(row=>row.id===record.stage_id);
    record.round_name=stage?.type==='knockout' ? roundLabel(record,matches.filter(row=>row.stage_id===stage.id)) : record.group_name || '小组赛';
  }
  const events=db.prepare('SELECT * FROM tournament_events WHERE tournament_id=? ORDER BY order_index,id').all(registration.tournament_id);
  return events.flatMap(event=>{
    const eventStages=stages.filter(stage=>stage.event_id===event.id);
    const own=eventStages.filter(stage=>matches.some(match=>match.stage_id===stage.id && belongs(match)));
    if (!own.length) return [];
    const stage=own[own.length-1];
    const games=matches.filter(match=>match.stage_id===stage.id);
    const personal=games.filter(belongs);
    const result={discipline:event.event_type==='open_doubles'?'doubles':event.event_type==='team'?'team':'singles',event_id:event.id,event:event.name,stage:stage.name,team:event.event_type==='team',confirmed:!!event.results_locked};
    if (stage.type==='knockout') {
      const bronze=personal.find(match=>match.round==='third_place');
      const main=personal.filter(match=>match.round!=='third_place').sort((a,b)=>Number(b.round)-Number(a.round));
      const last=bronze || main[0];
      if (!last) return [];
      if (!settled(last,stage)) return [{...result,label:last.winner_entry_id || last.winner_id ? '赛果待确认' : `进行中 · ${roundLabel(last,games)}`,final:false}];
      if (bronze) return [{...result,label:won(bronze)?'季军':'第四名',final:true}];
      const max=Math.max(...games.map(match=>Number(match.round)||0));
      if (!Number.isFinite(Number(last.round)) || Number(last.round)<=0 || max<=0)
        return [{...result,label:'淘汰赛名次待确认',final:false}];
      const remaining=2**(max-Number(last.round)+1);
      if (remaining===2) return [{...result,label:won(last)?'冠军':'亚军',final:true}];
      if (won(last)) return [{...result,label:'已晋级，等待下一轮',final:false}];
      if (remaining===4 && games.some(match=>match.round==='third_place'))
        return [{...result,label:'等待季军赛',final:false}];
      const name={4:'四',8:'八'}[remaining] || remaining;
      return [{...result,label:`止步${name}强`,final:true}];
    }
    const group=db.prepare('SELECT * FROM groups WHERE id=?').get(personal[0]?.group_id);
    if (!group) return [{...result,label:event.results_locked || event.status==='finished' ? '最终名次待确认' : '小组赛进行中',final:false}];
    const groupMatches=games.filter(match=>match.group_id===group.id);
    const complete=groupMatches.every(match=>match.status==='bye' ||
      (match.status==='finished' && !!(match.winner_entry_id || match.winner_id)));
    const ranking=groupRanking(stage,group,groupMatches);
    const place=ranking.rows.findIndex(row=>stage.draw_version ? entries.has(row.id) : row.id===registration.id)+1;
    if (!complete) return [{...result,label:'小组赛进行中',final:false}];
    if (!ranking.decided || !place) return [{...result,label:'小组排名待裁定',final:false}];
    const lastStage=eventStages[eventStages.length-1];
    const groupCount=db.prepare('SELECT COUNT(*) AS n FROM groups WHERE stage_id=?').get(stage.id).n;
    if (stage.id===lastStage.id && groupCount===1 && (event.results_locked || event.status==='finished')) {
      const name={1:'冠军',2:'亚军',3:'季军',4:'第四名'}[place] || `第 ${place} 名`;
      return [{...result,group:group.name,label:name,final:true}];
    }
    const downstream=eventStages.filter(next=>next.qualified_from===stage.id);
    const nextGames=matches.filter(match=>downstream.some(next=>next.id===match.stage_id));
    const qualified=nextGames.some(belongs);
    if (qualified) return [{...result,label:`小组第 ${place} 名 · 已出线`,final:false}];
    const eliminated=nextGames.length>0 || event.results_locked || event.status==='finished';
    return [{...result,group:group.name,label:eliminated ? `止步小组赛第 ${place} 名` : `小组第 ${place} 名 · 待确认出线`,final:!!eliminated}];
  });
};

module.exports.roundLabel=roundLabel;
