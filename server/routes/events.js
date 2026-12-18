const express = require('express');
const router = express.Router();
const db = require('../db');
const finalResults = require('../utils/finalResults');
const auth = require('../middleware/auth');

const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  next();
};

const idsFor = rows => rows.map(row => Number(row.id)).filter(Number.isInteger);

function deleteByIds(table, column, ids) {
  if (!ids.length) return;
  const placeholders = ids.map(() => '?').join(',');
  db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${placeholders})`).run(...ids);
}

router.get('/by-tournament/:tournamentId', (req, res) => {
  const rows = db.prepare('SELECT * FROM tournament_events WHERE tournament_id = ? ORDER BY order_index, id').all(req.params.tournamentId);
  res.json(rows.map(row => ({ ...row, scoring_config: row.scoring_config ? JSON.parse(row.scoring_config) : null })));
});

router.post('/', auth, adminOnly, (req, res) => {
  const { tournament_id, name, code, event_type, gender_rule, scoring_config } = req.body;
  const allowed = ['mens_singles', 'womens_singles', 'open_doubles', 'team', 'custom'];
  if (!tournament_id || !name || !allowed.includes(event_type)) return res.status(400).json({ error: '赛事项目参数不完整' });
  const order = db.prepare('SELECT MAX(order_index) AS max FROM tournament_events WHERE tournament_id = ?').get(tournament_id);
  const info = db.prepare(`INSERT INTO tournament_events
    (tournament_id,name,code,event_type,gender_rule,order_index,scoring_config)
    VALUES (?,?,?,?,?,?,?)`).run(tournament_id, name, code || null, event_type, gender_rule || null,
      (order?.max || 0) + 1, scoring_config ? JSON.stringify(scoring_config) : null);
  res.json({ id: info.lastInsertRowid });
});

router.get('/:id/results-status',auth,adminOnly,(req,res)=>{
  try {
    const status=finalResults(req.params.id);
    if (!status) return res.status(404).json({error:'项目不存在'});
    res.json(status);
  } catch(error) {res.status(400).json({error:error.message});}
});

router.post('/:id/results/:action',auth,adminOnly,(req,res)=>{
  if (!['confirm','unlock'].includes(req.params.action)) return res.sendStatus(404);
  try {
    db.transaction(()=>{
      const status=finalResults(req.params.id);
      if (!status) throw new Error('项目不存在');
      if (req.body.previous!==status.revision) throw new Error('项目成绩已更新，请刷新预览后重试');
      const lock=req.params.action==='confirm';
      if (lock && status.blockers.length) throw new Error(status.blockers.join(' '));
      if (lock===status.event.results_locked) throw new Error('项目锁定状态已变化，请刷新');
      db.prepare(`UPDATE tournament_events SET results_locked=?,results_locked_at=CASE WHEN ?=1 THEN CURRENT_TIMESTAMP ELSE NULL END,
        results_revision=results_revision+1 WHERE id=?`).run(lock?1:0,lock?1:0,req.params.id);
      const operator=db.prepare('SELECT name FROM users WHERE id=?').get(req.user.id);
      db.prepare('INSERT INTO event_result_logs(event_id,action,operator_id,operator_name) VALUES(?,?,?,?)')
        .run(req.params.id,req.params.action,req.user.id,operator?.name || '管理员');
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.put('/:id', auth, adminOnly, (req, res) => {
  const fields = ['name', 'code', 'gender_rule', 'status', 'order_index'];
  fields.forEach(field => {
    if (req.body[field] !== undefined) db.prepare(`UPDATE tournament_events SET ${field} = ? WHERE id = ?`).run(req.body[field], req.params.id);
  });
  if (req.body.scoring_config !== undefined) {
    db.prepare('UPDATE tournament_events SET scoring_config = ? WHERE id = ?')
      .run(req.body.scoring_config ? JSON.stringify(req.body.scoring_config) : null, req.params.id);
  }
  res.json({ success: true });
});

// 删除项目时级联清理该项目自己的报名、阶段、小组、比赛和团体对抗。
// 本届报名和跨赛事选手档案保留，同一选手可能参加其他项目。
router.delete('/:id', auth, adminOnly, (req, res) => {
  const event = db.prepare('SELECT * FROM tournament_events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: '赛事项目不存在' });

  try {
    let removed = { entries: 0, stages: 0, groups: 0, matches: 0, teamTies: 0 };
    db.transaction(() => {
      const stageIds = idsFor(db.prepare('SELECT id FROM stages WHERE event_id = ?').all(event.id));
      const entryIds = idsFor(db.prepare('SELECT id FROM entries WHERE event_id = ?').all(event.id));
      const matchIds = stageIds.length
        ? idsFor(db.prepare(`SELECT id FROM matches WHERE stage_id IN (${stageIds.map(() => '?').join(',')})`).all(...stageIds))
        : [];
      const teamTieIds = stageIds.length
        ? idsFor(db.prepare(`SELECT id FROM team_ties WHERE stage_id IN (${stageIds.map(() => '?').join(',')})`).all(...stageIds))
        : [];

      const groupIds = stageIds.length
        ? idsFor(db.prepare(`SELECT id FROM groups WHERE stage_id IN (${stageIds.map(() => '?').join(',')})`).all(...stageIds))
        : [];

      // 先移除依赖报名和比赛的晋级日志。
      if (entryIds.length) {
        const placeholders = entryIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM advancement_logs WHERE entry_id IN (${placeholders})`).run(...entryIds);
      }
      if (matchIds.length) {
        const placeholders = matchIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM advancement_logs WHERE source_match_id IN (${placeholders}) OR target_match_id IN (${placeholders})`)
          .run(...matchIds, ...matchIds);
      }

      // 团体子比赛引用普通比赛，需先清理。
      if (teamTieIds.length || matchIds.length) {
        const clauses = [];
        const params = [];
        if (teamTieIds.length) {
          clauses.push(`team_tie_id IN (${teamTieIds.map(() => '?').join(',')})`);
          params.push(...teamTieIds);
        }
        if (matchIds.length) {
          clauses.push(`match_id IN (${matchIds.map(() => '?').join(',')})`);
          params.push(...matchIds);
        }
        db.prepare(`DELETE FROM team_tie_matches WHERE ${clauses.join(' OR ')}`).run(...params);
      }

      deleteByIds('team_ties', 'id', teamTieIds);
      deleteByIds('match_schedule', 'match_id', matchIds);
      deleteByIds('matches', 'id', matchIds);

      if (groupIds.length) {
        const placeholders = groupIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM group_players WHERE group_id IN (${placeholders})`).run(...groupIds);
      }
      deleteByIds('groups', 'id', groupIds);
      deleteByIds('stages', 'id', stageIds);

      if (entryIds.length) {
        const placeholders = entryIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM entry_change_logs WHERE entry_id IN (${placeholders})`).run(...entryIds);
        db.prepare(`DELETE FROM entry_members WHERE entry_id IN (${placeholders})`).run(...entryIds);
      }
      deleteByIds('entries', 'id', entryIds);

      if (event.event_type === 'team') {
        const teamIds = idsFor(db.prepare('SELECT id FROM teams WHERE event_id=?').all(event.id));
        deleteByIds('team_members', 'team_id', teamIds);
        deleteByIds('teams', 'id', teamIds);
      }

      db.prepare('DELETE FROM event_result_logs WHERE event_id=?').run(event.id);
      db.prepare('DELETE FROM tournament_events WHERE id = ?').run(event.id);
      removed = {
        entries: entryIds.length,
        stages: stageIds.length,
        groups: groupIds.length,
        matches: matchIds.length,
        teamTies: teamTieIds.length
      };
    })();

    res.json({ success: true, removed, playersPreserved: true });
  } catch (error) {
    console.error('删除赛事项目失败:', error);
    res.status(500).json({ error: error.message || '删除项目失败，未完成的数据清理已回滚' });
  }
});

module.exports = router;
