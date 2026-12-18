const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');
const validateScoringConfig = require('../utils/validateScoringConfig');
const jwt = require('jsonwebtoken');
const SECRET = require('../utils/sessionSecret');

// 可选认证：有有效 token 就解析，没有也放行
function optionalAuth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    try {
      req.user = jwt.verify(token, SECRET);
    } catch (e) {}
  }
  next();
}

// 比赛列表：访客只看到未隐藏的；登录用户看到全部
router.get('/', optionalAuth, (req, res) => {
  let tournaments;
  if (req.user) {
    tournaments = db.prepare('SELECT * FROM tournaments ORDER BY created_at DESC').all();
  } else {
    tournaments = db.prepare('SELECT * FROM tournaments WHERE is_hidden = 0 ORDER BY created_at DESC').all();
  }
  res.json(tournaments);
});

// 比赛详情：隐藏的比赛仅登录用户可见
router.get('/:id', optionalAuth, (req, res) => {
  const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!tournament) return res.status(404).json({ error: '比赛不存在' });
  if (tournament.is_hidden && !req.user) {
    return res.status(404).json({ error: '比赛不存在或未公开' });
  }
  tournament.scoring_config = JSON.parse(tournament.scoring_config);
  res.json(tournament);
});

const backupTables = {
  player_profiles: 'id IN (SELECT profile_id FROM players WHERE tournament_id=?)',
  player_profile_logs: 'tournament_id=?',
  event_result_logs: 'event_id IN (SELECT id FROM tournament_events WHERE tournament_id = ?)',
  players: 'tournament_id = ?',
  tournament_events: 'tournament_id = ?',
  stages: 'tournament_id = ?',
  groups: 'stage_id IN (SELECT id FROM stages WHERE tournament_id = ?)',
  group_players: 'group_id IN (SELECT g.id FROM groups g JOIN stages s ON s.id=g.stage_id WHERE s.tournament_id = ?)',
  matches: 'stage_id IN (SELECT id FROM stages WHERE tournament_id = ?)',
  entries: 'event_id IN (SELECT id FROM tournament_events WHERE tournament_id = ?)',
  entry_members: 'entry_id IN (SELECT e.id FROM entries e JOIN tournament_events te ON te.id=e.event_id WHERE te.tournament_id = ?)',
  entry_change_logs: 'entry_id IN (SELECT e.id FROM entries e JOIN tournament_events te ON te.id=e.event_id WHERE te.tournament_id = ?)',
  teams: 'tournament_id = ?',
  team_members: 'team_id IN (SELECT id FROM teams WHERE tournament_id = ?)',
  team_ties: 'stage_id IN (SELECT id FROM stages WHERE tournament_id = ?)',
  team_tie_matches: 'team_tie_id IN (SELECT t.id FROM team_ties t JOIN stages s ON s.id=t.stage_id WHERE s.tournament_id = ?)',
  advancement_logs: 'source_match_id IN (SELECT m.id FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id = ?)',
  match_schedule: 'match_id IN (SELECT m.id FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.tournament_id = ?)'
};

router.get('/:id/backup', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员可下载赛事备份' });
  const tournament = db.prepare('SELECT * FROM tournaments WHERE id=?').get(req.params.id);
  if (!tournament) return res.status(404).json({ error: '赛事不存在' });

  const exportedAt = new Date().toISOString();
  const tables = Object.fromEntries(Object.entries(backupTables).map(([table, filter]) => [
    table, db.prepare(`SELECT * FROM ${table} WHERE ${filter} ORDER BY rowid`).all(tournament.id)
  ]));
  const filename = `tournament-${tournament.id}-${exportedAt.slice(0,19).replace(/:/g,'-')}.json`;
  res.set('Cache-Control','no-store');
  res.attachment(filename).json({ format:'whu-tennis-tournament', version:1, exportedAt, tournament, tables });
});

router.post('/', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const { name, scoring_config, season_year, tournament_type } = req.body;
  const scoringError = validateScoringConfig(scoring_config);
  if (scoringError) return res.status(400).json({ error: scoringError });
  const config = scoring_config || { bestOfSets: 3 };
  const info = db.prepare(`INSERT INTO tournaments (name,scoring_config,season_year,tournament_type)
    VALUES (?,?,?,?)`).run(name, JSON.stringify(config), season_year || new Date().getFullYear(), tournament_type || 'custom');
  res.json({ id: info.lastInsertRowid });
});

router.put('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const { name, scoring_config, status, is_hidden, season_year, tournament_type } = req.body;
  const scoringError = validateScoringConfig(scoring_config);
  if (scoringError) return res.status(400).json({ error: scoringError });
  if (scoring_config) db.prepare('UPDATE tournaments SET scoring_config = ? WHERE id = ?').run(JSON.stringify(scoring_config), req.params.id);
  if (name) db.prepare('UPDATE tournaments SET name = ? WHERE id = ?').run(name, req.params.id);
  if (status) db.prepare('UPDATE tournaments SET status = ? WHERE id = ?').run(status, req.params.id);
  if (is_hidden !== undefined) db.prepare('UPDATE tournaments SET is_hidden = ? WHERE id = ?').run(is_hidden ? 1 : 0, req.params.id);
  if (season_year !== undefined) db.prepare('UPDATE tournaments SET season_year = ? WHERE id = ?').run(season_year, req.params.id);
  if (tournament_type !== undefined) db.prepare('UPDATE tournaments SET tournament_type = ? WHERE id = ?').run(tournament_type, req.params.id);
  res.json({ success: true });
});

router.delete('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  try {
    db.transaction(()=>{
      const id=Number(req.params.id);
      if (!db.prepare('SELECT id FROM tournaments WHERE id=?').get(id)) {
        const error=new Error('赛事不存在');error.status=404;throw error;
      }
      if (db.prepare('SELECT id FROM tournament_events WHERE tournament_id=? AND results_locked=1').get(id))
        throw new Error('请先解锁该赛事的最终成绩');
      // Remove children first; all filters still have their parent rows available.
      const order=['match_schedule','advancement_logs','team_tie_matches','team_ties',
        'group_players','matches','groups','stages','entry_change_logs','entry_members',
        'entries','team_members','teams','event_result_logs','tournament_events','players'];
      for (const table of order) db.prepare(`DELETE FROM ${table} WHERE ${backupTables[table]}`).run(id);
      db.prepare('DELETE FROM tournaments WHERE id=?').run(id);
    })();
    res.json({success:true});
  } catch(error) {res.status(error.status || 400).json({error:error.message});}
});

module.exports = router;