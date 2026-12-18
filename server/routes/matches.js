const qualificationLabels = require('../utils/qualificationLabels');
const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');
const { refreshTie } = require('./teamTies');
const validateScoringConfig = require('../utils/validateScoringConfig');

const resolveScoringConfig = require('../utils/resolveScoring');
// Entry draws own their result, slot and advancement invariants.
router.use((req,res,next) => {
  if(req.method === 'GET') return next();
  const parts = req.path.split('/');
  const stageId = req.method === 'POST' ? req.body.stage_id :
    parts[1] === 'batch' ? parts[3] : db.prepare('SELECT stage_id FROM matches WHERE id=?').get(parts[1])?.stage_id;
  if (stageId && db.prepare('SELECT e.results_locked FROM stages s JOIN tournament_events e ON e.id=s.event_id WHERE s.id=?').get(stageId)?.results_locked)
    return res.status(409).json({error:'最终成绩已确认，请管理员先解锁该项目成绩'});
  if(stageId && db.prepare('SELECT draw_version FROM stages WHERE id=?').get(stageId)?.draw_version)
    return res.status(409).json({error:'请在报名单位签表中操作'});
  next();
});
router.get('/by-tournament/:id', (req, res) => {
  const matches = db.prepare(`
    SELECT m.*, COALESCE(e1.display_name,p1.name) as player1_name, p1.seed as player1_seed,
           COALESCE(e2.display_name,p2.name) as player2_name, p2.seed as player2_seed
    FROM matches m
    LEFT JOIN players p1 ON m.player1_id = p1.id
    LEFT JOIN players p2 ON m.player2_id = p2.id
    LEFT JOIN entries e1 ON m.player1_entry_id = e1.id
    LEFT JOIN entries e2 ON m.player2_entry_id = e2.id
    WHERE m.stage_id IN (SELECT id FROM stages WHERE tournament_id = ?)
    ORDER BY m.round, m.position
  `).all(req.params.id);
  const stageLabels=new Map();
  res.json(matches.map(match => {
    if (!stageLabels.has(match.stage_id)) stageLabels.set(match.stage_id,qualificationLabels(match.stage_id));
    const labels=stageLabels.get(match.stage_id);
    return { ...match, effective_scoring_config: resolveScoringConfig(match),
      qualification_pairing:String(match.round)==='1' && labels.size
        ? [labels.get(match.player1_entry_id) || '轮空',labels.get(match.player2_entry_id) || '轮空'].join('–') : null };
  }));
});

function matchDetail(id, internal) {
  const includeDraft=internal ? 1 : 0;
  const match = db.prepare(`
    SELECT m.id,m.match_number,m.stage_id,m.round,m.status,m.match_type,m.score_detail,m.advance_confirmed,
      m.scoring_config_snapshot,m.player1_entry_id,m.player2_entry_id,m.winner_entry_id,
      COALESCE(m.player1_entry_id,m.player1_id) AS player1_id,
      COALESCE(m.player2_entry_id,m.player2_id) AS player2_id,
      COALESCE(m.winner_entry_id,m.winner_id) AS winner_id,
      COALESCE(a.display_name,p.name) AS player1_name, COALESCE(b.display_name,q.name) AS player2_name,
      COALESCE(a.seed,p.seed) AS player1_seed, COALESCE(b.seed,q.seed) AS player2_seed,
      COALESCE((SELECT GROUP_CONCAT(DISTINCT ep.college) FROM entry_members em JOIN players ep ON ep.id=em.player_id WHERE em.entry_id=m.player1_entry_id),p.college) AS player1_college,
      COALESCE((SELECT GROUP_CONCAT(DISTINCT ep.college) FROM entry_members em JOIN players ep ON ep.id=em.player_id WHERE em.entry_id=m.player2_entry_id),q.college) AS player2_college,
      CASE WHEN sc.match_id IS NULL OR sc.published=1 OR ?=1 THEN COALESCE(sc.court,m.court) END AS court,
      CASE WHEN sc.match_id IS NULL OR sc.published=1 OR ?=1 THEN COALESCE(NULLIF(sc.referee,''),m.referee_name) END AS referee_name,
      CASE WHEN sc.published=1 OR ?=1 THEN sc.starts_at END AS starts_at,
      CASE WHEN sc.published=1 OR ?=1 THEN sc.venue END AS venue,g.name AS group_name,s.name AS stage,s.type AS stage_type,
      s.rounds_config,s.knockout_seed_ids,e.name AS event
    FROM matches m JOIN stages s ON s.id=m.stage_id
    LEFT JOIN tournament_events e ON e.id=s.event_id LEFT JOIN groups g ON g.id=m.group_id
    LEFT JOIN players p ON p.id=m.player1_id LEFT JOIN players q ON q.id=m.player2_id
    LEFT JOIN entries a ON a.id=m.player1_entry_id LEFT JOIN entries b ON b.id=m.player2_entry_id
    LEFT JOIN match_schedule sc ON sc.match_id=m.id
    WHERE m.id=?`).get(includeDraft,includeDraft,includeDraft,includeDraft,id);
  if (!match) return null;
  const {rounds_config, knockout_seed_ids, ...detail} = match;
  if (match.stage_type==='knockout') {
    const maxRound=db.prepare('SELECT MAX(CAST(round AS INTEGER)) AS n FROM matches WHERE stage_id=?').get(match.stage_id).n;
    const rounds=JSON.parse(rounds_config || '[]');
    detail.round_name=match.round==='third_place' ? '季军赛' :
      (Array.isArray(rounds) && rounds.find(round=>String(round.round)===String(match.round))?.label) ||
      ['决赛','半决赛','四分之一决赛','八分之一决赛'][maxRound-Number(match.round)] || `第 ${match.round} 轮`;
  }
  if (knockout_seed_ids) {
    const seeds=JSON.parse(knockout_seed_ids);
    for (const side of ['player1','player2']) {
      detail[side+'_original_seed']=detail[side+'_seed'];
      detail[side+'_seed']=seeds.indexOf(detail[side+'_entry_id'])+1 || null;
    }
  }
  detail.effective_scoring_config=resolveScoringConfig(match);
  return detail;
}

router.get('/:id/detail', (req,res) => {
  const access=db.prepare(`SELECT t.is_hidden FROM matches m JOIN stages s ON s.id=m.stage_id
    JOIN tournaments t ON t.id=s.tournament_id WHERE m.id=?`).get(req.params.id);
  if (!access) return res.sendStatus(404);
  const internal=req.query.internal==='1';
  const respond=()=>{
    const detail=matchDetail(req.params.id,internal);
    if (!detail) return res.sendStatus(404);
    if (detail.advance_confirmed && detail.winner_entry_id && detail.stage_type==='knockout') {
      const nextId=db.prepare(`SELECT id FROM matches WHERE stage_id=? AND round<>'third_place'
        AND ((player1_source_match_id=? AND player1_entry_id=?) OR (player2_source_match_id=? AND player2_entry_id=?))
        ORDER BY id LIMIT 1`).get(detail.stage_id,detail.id,detail.winner_entry_id,detail.id,detail.winner_entry_id)?.id;
      if (nextId) {
        const next=matchDetail(nextId,internal);
        detail.next_match={ id:next.id, round_name:next.round_name, starts_at:next.starts_at,
          player1_name:next.player1_name, player2_name:next.player2_name };
      }
    }
    res.json(detail);
  };
  if (internal || access.is_hidden) return auth(req,res,respond);
  respond();
});

router.get('/:id/scoring', (req, res) => {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: '比赛不存在' });
  res.json({ config: resolveScoringConfig(match), locked: !!match.score_detail });
});

router.put('/:id/scoring', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员可以修改单场赛制' });
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: '比赛不存在' });
  if (match.score_detail) return res.status(409).json({ error: '该场已有比分，请先清空比分再修改赛制' });
  const config = req.body.scoring_config;
  if (!config || !['sets', 'match_tiebreak'].includes(config.format || 'sets')) {
    return res.status(400).json({ error: '赛制配置格式不正确' });
  }
  const scoringError = validateScoringConfig(config);
  if (scoringError) return res.status(400).json({ error: scoringError });
  db.prepare('UPDATE matches SET scoring_config_snapshot = ? WHERE id = ?')
    .run(JSON.stringify(config), match.id);
  res.json({ success: true, config });
});

router.post('/', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const { stage_id, group_id, round, position } = req.body;
  let { player1_id, player2_id, player1_entry_id, player2_entry_id } = req.body;
  if (player1_entry_id) player1_id = db.prepare('SELECT player_id FROM entry_members WHERE entry_id=? ORDER BY position LIMIT 1').get(player1_entry_id)?.player_id;
  if (player2_entry_id) player2_id = db.prepare('SELECT player_id FROM entry_members WHERE entry_id=? ORDER BY position LIMIT 1').get(player2_entry_id)?.player_id;
  const info = db.prepare(`INSERT INTO matches
    (stage_id,group_id,round,position,player1_id,player2_id,player1_entry_id,player2_entry_id)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(stage_id, group_id || null, round, position, player1_id || null, player2_id || null,
      player1_entry_id || null, player2_entry_id || null);
  res.json({ id: info.lastInsertRowid });
});

router.put('/:id/players', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const { player1_id, player2_id } = req.body;
  db.prepare('UPDATE matches SET player1_id=?, player2_id=? WHERE id=?').run(player1_id || null, player2_id || null, req.params.id);
  res.json({ success: true });
});

router.put('/:id', auth, async (req, res) => {
  const { score_detail, court, referee_name, notes, status, walkover_type } = req.body;
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!match) return res.status(404).json({ error: '比赛不存在' });

  const stage=db.prepare('SELECT type FROM stages WHERE id=?').get(match.stage_id);
  if (stage?.type==='group' && (match.status==='finished' || match.score_detail) && req.user.role!=='admin') {
    return res.status(403).json({ error:'小组赛已完成，仅管理员可修改成绩' });
  }

  let winner_id = null;
  if (score_detail) {
    try {
      const detail = JSON.parse(score_detail);
      if (detail.walkover) {
        winner_id = detail.winnerWalkover === 1 ? match.player1_id : match.player2_id;
      } else if (detail.format === 'match_tiebreak' && Array.isArray(detail.score)) {
        const a = Number(detail.score[0]), b = Number(detail.score[1]);
        const target = Number(detail.target || 10), winBy = Number(detail.winBy || 2);
        if (!Number.isInteger(a) || !Number.isInteger(b) ||
            !((a >= target || b >= target) && Math.abs(a - b) >= winBy)) {
          return res.status(400).json({ error: `抢七必须达到 ${target} 分且至少净胜 ${winBy} 分` });
        }
        winner_id = a > b ? match.player1_id : match.player2_id;
      } else if (detail.sets) {
        // 空比分直接拒绝
        if (detail.sets.length === 0) {
          return res.status(400).json({ error: '请至少录入一盘比分' });
        }
        let p1Sets = 0, p2Sets = 0;
        detail.sets.forEach(set => {
          const g1 = parseInt(set[0]), g2 = parseInt(set[1]);
          if (isNaN(g1) || isNaN(g2)) return;
          if (g1 > g2) p1Sets++;
          else if (g2 > g1) p2Sets++;
        });
        winner_id = p1Sets > p2Sets ? match.player1_id : match.player2_id;
      }
    } catch(e) {}
  }

  // 首次录入比分时固定赛制快照；以后修改赛事默认赛制不影响这场比赛。
  let scoringSnapshot = match.scoring_config_snapshot;
  if (!scoringSnapshot) {
    scoringSnapshot = JSON.stringify(resolveScoringConfig(match));
  }
  let winnerEntryId = null;
  if (winner_id) {
    if (match.player1_entry_id && winner_id === match.player1_id) winnerEntryId = match.player1_entry_id;
    if (match.player2_entry_id && winner_id === match.player2_id) winnerEntryId = match.player2_entry_id;
  }

  db.prepare(`UPDATE matches SET score_detail=?, court=?, referee_name=?, notes=?, status=?, walkover_type=?,
    winner_id=?, winner_entry_id=?, scoring_config_snapshot=? WHERE id=?`)
    .run(score_detail || null, court || null, referee_name || null, notes || null, status || 'finished',
      walkover_type || null, winner_id, winnerEntryId, scoringSnapshot, req.params.id);

  // 团体赛汇总只在子比赛结果变化后刷新；不自动推进淘汰赛。
  const tieRows = db.prepare('SELECT team_tie_id FROM team_tie_matches WHERE match_id = ?').all(req.params.id);
  tieRows.forEach(row => refreshTie(row.team_tie_id));
  res.json({ success: true });
});

// 淘汰赛晋级只允许管理员显式确认；比分提交不会自动更新下一轮。
router.put('/:id/advance', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员可以确认晋级' });
  const source = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  const { target_match_id, target_side } = req.body;
  if (!source || !source.winner_id) return res.status(400).json({ error: '来源比赛尚未产生胜者' });
  if (!target_match_id || ![1, 2].includes(Number(target_side))) return res.status(400).json({ error: '目标比赛或位置不正确' });
  const target = db.prepare('SELECT * FROM matches WHERE id = ?').get(target_match_id);
  if (!target || target.stage_id !== source.stage_id) return res.status(400).json({ error: '目标比赛必须属于同一阶段' });
  const playerField = Number(target_side) === 1 ? 'player1_id' : 'player2_id';
  const entryField = Number(target_side) === 1 ? 'player1_entry_id' : 'player2_entry_id';
  const currentPlayer = target[playerField];
  if (currentPlayer && currentPlayer !== source.winner_id && !req.body.replace) {
    return res.status(409).json({ error: '目标位置已有选手，请明确确认替换' });
  }
  db.prepare(`UPDATE matches SET ${playerField}=?, ${entryField}=? WHERE id=?`)
    .run(source.winner_id, source.winner_entry_id || null, target_match_id);
  db.prepare(`INSERT INTO advancement_logs (source_match_id,target_match_id,target_side,entry_id,player_id,changed_by)
    VALUES (?,?,?,?,?,?)`).run(source.id, target.id, Number(target_side), source.winner_entry_id || null, source.winner_id, req.user.id);
  res.json({ success: true, player_id: source.winner_id, entry_id: source.winner_entry_id || null });
});

router.delete('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  db.prepare('DELETE FROM matches WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

router.delete('/batch/group-matches/:stageId', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const stageId = parseInt(req.params.stageId);
  const result = db.prepare('DELETE FROM matches WHERE stage_id = ? AND group_id IS NOT NULL').run(stageId);
  res.json({ success: true, deleted: result.changes || 0 });
});

module.exports = router;
