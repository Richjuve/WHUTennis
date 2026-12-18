const qualificationLabels = require('../utils/qualificationLabels');
const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const resolveScoring = require('../utils/resolveScoring');
const { requireRule: check, result, standings, qualifyingOrder } = require('../utils/drawRules');
const {supportsFixedCross,fixedCrossOrder,seededCrossDraw}=require('../../client/src/components/crossHalfDraw.mjs');

const all = (sql,...args) => db.prepare(sql).all(...args);
const one = (sql,...args) => db.prepare(sql).get(...args);
const run = (sql,...args) => db.prepare(sql).run(...args);
const stageById = id => one('SELECT s.*,e.event_type,e.results_locked,t.is_hidden FROM stages s JOIN tournament_events e ON e.id=s.event_id JOIN tournaments t ON t.id=s.tournament_id WHERE s.id=? AND s.draw_version=1',id);
const empty = id => !one('SELECT id FROM matches WHERE stage_id=? LIMIT 1',id);
const locked = id => !!one('SELECT id FROM stages WHERE qualified_from=?',id);
function fixtures(id) {
  const seeds=one('SELECT knockout_seed_ids FROM stages WHERE id=?',id)?.knockout_seed_ids;
  const seedIds=seeds ? JSON.parse(seeds) : null;
  const rows=all(`SELECT m.*,a.display_name AS a,b.display_name AS b,a.seed AS player1_seed,b.seed AS player2_seed FROM matches m
    LEFT JOIN entries a ON a.id=m.player1_entry_id LEFT JOIN entries b ON b.id=m.player2_entry_id
    WHERE m.stage_id=? ORDER BY CAST(m.round AS INTEGER),m.position`,id);
  return seedIds ? rows.map(m=>({...m,
    player1_original_seed:m.player1_seed, player2_original_seed:m.player2_seed,
    player1_seed:seedIds.indexOf(m.player1_entry_id)+1 || null,
    player2_seed:seedIds.indexOf(m.player2_entry_id)+1 || null
  })) : rows;
}
function groups(stage,matches) {
  return all('SELECT * FROM groups WHERE stage_id=? ORDER BY COALESCE(sort_order,id),id',stage.id).map(g => {
    const games = matches.filter(m => m.group_id === g.id);
    const order = JSON.parse(g.tie_order || '[]');
    const seeds=new Map(games.flatMap(m=>[[m.player1_entry_id,m.player1_seed],[m.player2_entry_id,m.player2_seed]]));
    const rows=standings(games,order,JSON.parse(g.historical_rank_order || '[]')).map(row=>({...row,seed:seeds.get(row.id)}));
    return {id:g.id,name:g.name,editable:games.every(m=>m.status==='scheduled' && !m.score_detail && !m.winner_entry_id),revision:JSON.stringify([g.id,g.sort_order,g.tie_order,games.map(m=>[m.id,m.score_detail]),rows.map(r=>r.seed)]),rows, decided:!!g.tie_order,
      complete:games.length>0 && games.every(m => m.winner_entry_id)};
  });
}
function syncTeams(stage) {
  if(stage.event_type !== 'team') return;
  run(`INSERT OR IGNORE INTO entries(event_id,team_id,entry_type,display_name)
       SELECT ?,id,'team',name FROM teams WHERE event_id=? AND status='active'`,stage.event_id,stage.event_id);
}
function entrants(stage) {
  const rows = all(`SELECT e.id,e.display_name AS name,e.seed,e.team_id,t.college,
    (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id=t.id AND tm.status='active') AS member_count
    FROM entries e LEFT JOIN teams t ON t.id=e.team_id
    WHERE e.event_id=? AND e.status='active' ORDER BY e.seed IS NULL,e.seed,e.id`,stage.event_id);
  return rows.map(entry => ({
    ...entry,
    members: entry.team_id ? [] : all(`SELECT p.name,p.college,p.gender,SUBSTR(p.student_id,-4) AS student_suffix
      FROM entry_members em JOIN players p ON p.id=em.player_id WHERE em.entry_id=? ORDER BY em.position`,entry.id)
  }));
}
function addMatch(stage,group,round,pos,a,b,srcA=null,srcB=null) {
  const type = {team:'team',open_doubles:'doubles'}[stage.event_type] || 'singles';
  const config = resolveScoring({stage_id:stage.id});
  if(type === 'team') Object.assign(config,{format:'sets',bestOfSets:1});
  return run(`INSERT INTO matches(stage_id,group_id,round,position,player1_entry_id,player2_entry_id,
    player1_source_match_id,player2_source_match_id,match_type,scoring_config_snapshot)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,stage.id,group,String(round),pos,a,b,srcA,srcB,type,JSON.stringify(config)).lastInsertRowid;
}
function propagate(m,operator=null) {
  const children = all('SELECT * FROM matches WHERE stage_id=? AND (player1_source_match_id=? OR player2_source_match_id=?)',m.stage_id,m.id,m.id);
  for (const child of children) {
    const side = child.player1_source_match_id === m.id ? 1 : 2;
    const loser = m.winner_entry_id === m.player1_entry_id ? m.player2_entry_id : m.player1_entry_id;
    const id = child.round === 'third_place' ? loser : m.winner_entry_id;
    run(`UPDATE matches SET player${side}_entry_id=? WHERE id=?`,id,child.id);
    if(id) run(`INSERT INTO advancement_logs(source_match_id,target_match_id,target_side,entry_id,changed_by)
      VALUES(?,?,?,?,?)`,m.id,child.id,side,id,operator);
  }
  run('UPDATE matches SET advance_confirmed=1 WHERE id=?',m.id);
}
function redrawBlock(id) {
  if (one("SELECT id FROM matches WHERE stage_id=? AND (score_detail IS NOT NULL OR status NOT IN ('scheduled','bye')) LIMIT 1",id))
    return '已有比赛开始或录入比分，无法重新生成签表';
  if (one('SELECT sc.match_id FROM match_schedule sc JOIN matches m ON m.id=sc.match_id WHERE m.stage_id=? LIMIT 1',id))
    return '已有场地排赛，请先撤下赛程再重新生成';
  return null;
}
function clearBracket(stageId) {
  const blocked=redrawBlock(stageId);
  check(!blocked,blocked);
  run(`DELETE FROM advancement_logs WHERE source_match_id IN (SELECT id FROM matches WHERE stage_id=?)
    OR target_match_id IN (SELECT id FROM matches WHERE stage_id=?)`,stageId,stageId);
  run('DELETE FROM matches WHERE stage_id=?',stageId);
  run('UPDATE stages SET knockout_seed_ids=NULL WHERE id=?',stageId);
}
function drawRevision(id) {
  return JSON.stringify(all('SELECT id FROM matches WHERE stage_id=? ORDER BY id',id).map(row=>row.id));
}

function bracket(stage,ids,third) {
  check(stage.type==='knockout' && empty(stage.id),'请选择空白淘汰赛阶段');
  check(ids.length>=2 && ids.length<=128 && new Set(ids).size===ids.length,'签表需要 2 至 128 个不同报名单位');
  const size = 2**Math.ceil(Math.log2(ids.length));
  const slots = [];
  // Distribute byes within each half, preserving the published group separation.
  const split = Math.ceil(ids.length/2);
  for(const half of [ids.slice(0,split),ids.slice(split)]) {
    const missing = size/2-half.length;
    half.forEach((id,i) => {slots.push(id); if(i<missing) slots.push(null);});
  }
  let previous = [];
  const byes = [];
  for(let i=0;i<size;i+=2) {
    const id=addMatch(stage,null,1,i/2+1,slots[i],slots[i+1]);
    if(!slots[i+1]) byes.push(id);
    previous.push(id);
  }
  for(let round=2;previous.length>1;round++) {
    if(third && previous.length===2 && ids.length>=4) addMatch(stage,null,'third_place',1,null,null,...previous);
    const next=[];
    for(let i=0;i<previous.length;i+=2) next.push(addMatch(stage,null,round,i/2+1,null,null,previous[i],previous[i+1]));
    previous=next;
  }
  for(const id of byes) {
    run("UPDATE matches SET winner_entry_id=player1_entry_id,status='bye' WHERE id=?",id);
    propagate(one('SELECT * FROM matches WHERE id=?',id));
  }

}
function uniqueSelection(stage,ids) {
  check(Array.isArray(ids) && ids.length>=2,'至少选择两个报名单位');
  const allowed=new Set(entrants(stage).map(e=>e.id));
  check(ids.every(id=>allowed.has(id)) && new Set(ids).size===ids.length,'名单已变化或包含重复单位，请刷新');
}
router.get('/:id',(req,res) => {
  const stage=stageById(req.params.id);
  if(!stage) return res.sendStatus(404);
  const respond=()=> {
    const labels=qualificationLabels(stage.id);
    const matches=fixtures(stage.id).map(match=>({...match,
      qualification_pairing:match.round==='1' && labels.size
        ? [labels.get(match.player1_entry_id) || '轮空',labels.get(match.player2_entry_id) || '轮空'].join('–') : null
    }));
    const adminDetails = {};
    if (stage.type==='group') {
      const next=one('SELECT id, name, knockout_seed_ids FROM stages WHERE qualified_from=?',stage.id);
      if (next) {
        const nextMatches=fixtures(next.id);
        const entrants=nextMatches.filter(m=>m.round==='1').flatMap(m=>[m.player1_entry_id,m.player2_entry_id]).filter(Boolean);
        const sourceGroups=groups(stage,matches);
        adminDetails.qualification={
          id:next.id, name:next.name, revision:drawRevision(next.id), blocked:redrawBlock(next.id),
          count:entrants.length/sourceGroups.length, third:nextMatches.some(m=>m.round==='third_place'),
          fixedCross:supportsFixedCross(sourceGroups.length) && sourceGroups.every(group=>group.rows.length>=2) && entrants.length===sourceGroups.length*2 &&
            JSON.stringify(entrants)===JSON.stringify(fixedCrossOrder(sourceGroups)),
          seededCross:!!next.knockout_seed_ids
        };
      }
    } else {
      adminDetails.qualifiedFrom=stage.qualified_from;
      adminDetails.redraw={revision:drawRevision(stage.id),blocked:redrawBlock(stage.id)};
    }
    res.json({matches,resultsLocked:!!stage.results_locked,groups:groups(stage,matches),locked:locked(stage.id),...adminDetails});
  };
  if(stage.is_hidden) return auth(req,res,respond);
  respond();
});
router.get('/:id/entries',auth,(req,res) => {
  if(req.user.role!=='admin') return res.sendStatus(403);
  const stage=stageById(req.params.id);
  if(!stage) return res.sendStatus(404);
  db.transaction(()=>syncTeams(stage))();
  res.json(entrants(stage));
});
router.post('/:id/:action',auth,(req,res) => {
  const stage=stageById(req.params.id);
  if(!stage) return res.sendStatus(404);
  if (one('SELECT results_locked FROM tournament_events WHERE id=?',stage.event_id)?.results_locked)
    return res.status(409).json({error:'最终成绩已确认，请管理员先解锁该项目成绩'});
  const action=req.params.action, body=req.body;
  let qualificationReset=false;
  if(action!=='score' && req.user.role!=='admin') return res.sendStatus(403);
  try {
    db.transaction(()=>{
      if(action==='group') {
        const ids=body.ids;
        check(stage.type==='group' && !locked(stage.id),'小组阶段已锁定或类型错误');
        uniqueSelection(stage,ids);
        const used=new Set(fixtures(stage.id).flatMap(m=>[m.player1_entry_id,m.player2_entry_id]));
        check(!ids.some(id=>used.has(id)),'有报名单位已分组');
        const name=String(body.name||'').trim();
        check(name && !one('SELECT id FROM groups WHERE stage_id=? AND name=?',stage.id,name),'请填写唯一的小组名称');
        const gid=run(`INSERT INTO groups(stage_id,name,sort_order) VALUES(?,?,
          (SELECT COALESCE(MAX(COALESCE(sort_order,id)),0)+1 FROM groups WHERE stage_id=?))`,stage.id,name,stage.id).lastInsertRowid;
        let pos=0;
        ids.forEach((a,i)=>ids.slice(i+1).forEach(b=>addMatch(stage,gid,'group',++pos,a,b)));
      } else if(action==='edit-group' || action==='reorder-groups') {
        check(stage.type==='group' && !locked(stage.id),'小组阶段已锁定');
        const matches=fixtures(stage.id);
        const current=groups(stage,matches);
        if(action==='reorder-groups') {
          const ids=body.ids;
          check(JSON.stringify(body.previous)===JSON.stringify(current.map(g=>g.id)),'组序已变化，请刷新');
          check(Array.isArray(ids) && ids.length===current.length && new Set(ids).size===ids.length &&
            current.every(g=>ids.includes(g.id)),'组序必须包含本阶段所有小组');
          ids.forEach((id,index)=>run('UPDATE groups SET sort_order=? WHERE id=?',index+1,id));
        } else {
          const g=current.find(group=>group.id===body.group);
          check(g?.editable,'小组已开赛或不存在，无法修改成员');
          check(body.previous===g.revision,'小组已变化，请刷新');
          const ids=body.ids;
          uniqueSelection(stage,ids);
          const otherIds=new Set(matches.filter(m=>m.group_id!==g.id).flatMap(m=>[m.player1_entry_id,m.player2_entry_id]));
          check(!ids.some(id=>otherIds.has(id)),'有报名单位已在其他小组');
          const wanted=new Set(ids);
          const existing=matches.filter(m=>m.group_id===g.id);
          const removed=existing.filter(m=>!wanted.has(m.player1_entry_id) || !wanted.has(m.player2_entry_id));
          check(!removed.some(m=>one('SELECT match_id FROM match_schedule WHERE match_id=?',m.id)),
            '拟移除成员已有排赛，请先撤下相关赛程');
          removed.forEach(m=>run('DELETE FROM matches WHERE id=?',m.id));
          const pairKey=(a,b)=>[Math.min(a,b),Math.max(a,b)].join(':');
          const pairs=new Set(existing.map(m=>pairKey(m.player1_entry_id,m.player2_entry_id)));
          let pos=Math.max(0,...existing.map(m=>m.position));
          ids.forEach((a,i)=>ids.slice(i+1).forEach(b=>{
            if(!pairs.has(pairKey(a,b))) addMatch(stage,g.id,'group',++pos,a,b);
          }));
        }
      } else if(action==='remove-group') {
        check(!locked(stage.id) && !one('SELECT id FROM matches WHERE group_id=? AND winner_entry_id IS NOT NULL',body.group),'已有成绩或已出线，无法移除');
        check(one('SELECT id FROM groups WHERE id=? AND stage_id=?',body.group,stage.id),'小组不存在');
        run('DELETE FROM match_schedule WHERE match_id IN (SELECT id FROM matches WHERE group_id=?)',body.group);
        run('DELETE FROM matches WHERE group_id=?',body.group);
        run('DELETE FROM groups WHERE id=?',body.group);
      } else if(action==='reset') {
        check(stage.type==='knockout','只能撤销淘汰签表');
        clearBracket(stage.id);
        run('UPDATE stages SET qualified_from=NULL WHERE id=?',stage.id);
      } else if(action==='draw') {
        uniqueSelection(stage,body.ids);
        if(body.redraw) {
          check(stage.type==='knockout' && !stage.qualified_from,'请返回来源小组重新生成签表');
          check(body.redraw===drawRevision(stage.id),'签表已变化，请刷新后重试');
          clearBracket(stage.id);
        }
        bracket(stage,body.ids,body.third);
      } else if(action==='tie') {
        const g=groups(stage,fixtures(stage.id)).find(g=>g.id===body.group);
        check(!locked(stage.id) && g?.complete && g.rows.some(r=>r.tied),'当前不能裁定同分');
        check(body.previous===g.revision,'成绩或次序已变化，请刷新');
        const ids=body.ids;
        check(Array.isArray(ids) && ids.length===g.rows.length && new Set(ids).size===ids.length && g.rows.every(r=>ids.includes(r.id)),'排名名单已变化');
        run('UPDATE groups SET tie_order=?,historical_rank_order=NULL WHERE id=?',JSON.stringify(ids),g.id);
      } else if(action==='qualify') {
        const target=stageById(body.target);
        check(stage.type==='group' && target?.type==='knockout' && target.event_id===stage.event_id &&
          target.order_index>stage.order_index,'请选择本项目后续淘汰赛');
        if (body.redraw) {
          check(target.qualified_from===stage.id && body.redraw===drawRevision(target.id),'签表已变化，请刷新后重试');
        } else {
          check(!locked(stage.id) && empty(target.id),'请选择尚未生成签表的淘汰赛');
        }
        const gs=groups(stage,fixtures(stage.id)), n=body.count;
        check(Number.isInteger(n) && n>=1 && gs.length && gs.every(g=>g.rows.length>=n),'每组出线人数须在 1 和最小组人数之间');
        check(gs.every(g=>g.complete && (!g.rows.some(r=>r.tied)||g.decided)),'请完成全部小组比赛并裁定同分');
        check(JSON.stringify(body.previous)===JSON.stringify(gs.map(g=>g.revision)),'小组成绩已变化，请刷新');
        const qualified=qualifyingOrder(gs,n);
        if(body.fixedCross) check(n===2 && supportsFixedCross(gs.length),'固定跨半区模板要求 2、4、8、16、32 或 64 组，每组前两名出线');
        if(body.seededCross) check(n===2 && gs.length===16 && !body.fixedCross,'种子分档交叉要求 16 组，每组前两名出线');
        const seeded=body.seededCross ? seededCrossDraw(gs) : null;
        const slots=body.slots ?? (seeded ? seeded.slots : body.fixedCross ? fixedCrossOrder(gs) : qualified);
        check(Array.isArray(slots) && slots.length===qualified.length && qualified.every(id=>slots.includes(id)),'签位必须包含全部出线单位且不能重复');
        if(n>=2) {
          const top=new Set(slots.slice(0,Math.ceil(slots.length/2)));
          check(gs.every(g=>top.has(g.rows[0].id)!==top.has(g.rows[1].id)),'同组第一、第二名必须分处上下半区');
        }
        if(body.redraw) clearBracket(target.id);
        bracket(target,slots,body.third);
        run('UPDATE stages SET qualified_from=?, knockout_seed_ids=? WHERE id=?',stage.id,
          seeded ? JSON.stringify([...seeded.seedByEntry.keys()]) : null,target.id);
      } else {
        const m=one('SELECT * FROM matches WHERE id=? AND stage_id=?',body.match,stage.id);
        check(m && m.player1_entry_id && m.player2_entry_id,'双方尚未确定');
        if(action==='confirm') {
          check(stage.type==='knockout' && m.winner_entry_id,'请先录入比分');
          check(body.previous===m.score_detail,'比分已变化，请刷新后确认');
          if(!m.advance_confirmed) propagate(m,req.user.id);
        } else {
          check(action==='score','操作无效');
          const completedGroup=stage.type==='group' && (m.status==='finished' || !!m.score_detail);
          const qualified=locked(stage.id);
          check((!completedGroup && !qualified) || req.user.role==='admin','小组赛成绩已确认，仅管理员可修改');
          const rankingRevision=()=>JSON.stringify(groups(stage,fixtures(stage.id)).map(group=>({
            id:group.id,decided:group.decided,rows:group.rows.map(row=>[row.id,row.tied])
          })));
          const priorRanking=qualified ? rankingRevision() : null;
          check(!m.advance_confirmed || req.user.role==='admin','晋级已确认，仅管理员可修改比分');
          check((body.previous ?? null)===m.score_detail,'成绩已被更新，请刷新后重试');
          if (body.score_detail===null) {
            check(!m.advance_confirmed && !qualified,'晋级或出线已确认，不能清空比分');
            run("UPDATE matches SET score_detail=NULL,winner_entry_id=NULL,status='scheduled',walkover_type=NULL,court=NULL,referee_name=NULL,notes=NULL WHERE id=?",m.id);
            if(m.group_id) run('UPDATE groups SET tie_order=NULL,historical_rank_order=NULL WHERE id=?',m.group_id);
            return;
          }
          const d=JSON.parse(body.score_detail);
          const {side}=result(d,JSON.parse(m.scoring_config_snapshot),m.match_type==='team');
          const winner=side===1?m.player1_entry_id:m.player2_entry_id;
          const changesAdvancement=m.advance_confirmed && winner!==m.winner_entry_id;
          if(changesAdvancement) {
            const blocked=one(`SELECT m.id FROM matches m WHERE m.stage_id=?
              AND (m.player1_source_match_id=? OR m.player2_source_match_id=?)
              AND (m.status<>'scheduled' OR m.score_detail IS NOT NULL OR m.advance_confirmed=1
                OR EXISTS (SELECT 1 FROM match_schedule sc WHERE sc.match_id=m.id)) LIMIT 1`,stage.id,m.id,m.id);
            check(!blocked,'后续对阵已排赛、开打或录入成绩，无法更换晋级选手');
          }
          run(`UPDATE matches SET score_detail=?,winner_entry_id=?,status='finished',court=?,referee_name=?,notes=?,walkover_type=? WHERE id=?`,
            JSON.stringify(d),winner,body.court||null,body.referee_name||null,body.notes||null,d.walkoverType||null,m.id);
          if(changesAdvancement) propagate({...m,winner_entry_id:winner},req.user.id);
          if(m.group_id && body.score_detail!==m.score_detail) run('UPDATE groups SET tie_order=NULL,historical_rank_order=NULL WHERE id=?',m.group_id);
          if(qualified && priorRanking!==rankingRevision()) {
            const target=one('SELECT id FROM stages WHERE qualified_from=?',stage.id);
            const blocked=redrawBlock(target.id);
            check(!blocked,'更正将改变已确认的小组排名，但淘汰赛已排赛、开打或录入成绩。请先处理后续赛程和成绩，再更正本场比分');
            clearBracket(target.id);
            run('UPDATE stages SET qualified_from=NULL WHERE id=?',target.id);
            qualificationReset=true;
          }
        }
      }
    })();
    res.json({success:true,qualificationReset});
  } catch(e) {res.status(400).json({error:e.message});}
});
module.exports=router;
