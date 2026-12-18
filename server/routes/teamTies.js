const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');

const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  next();
};

function refreshTie(tieId) {
  const tie = db.prepare('SELECT * FROM team_ties WHERE id = ?').get(tieId);
  if (!tie) return;
  const rows = db.prepare(`SELECT ttm.*, m.status AS match_status, m.winner_id, m.player1_id, m.player2_id
    FROM team_tie_matches ttm LEFT JOIN matches m ON m.id = ttm.match_id
    WHERE ttm.team_tie_id = ? ORDER BY ttm.order_index`).all(tieId);
  let team1Wins = 0, team2Wins = 0;
  rows.forEach(row => {
    if (row.match_status !== 'finished' || !row.winner_id) return;
    if (row.winner_id === row.player1_id) team1Wins++;
    else if (row.winner_id === row.player2_id) team2Wins++;
  });
  const clinched = team1Wins >= 2 || team2Wins >= 2;
  const completed = rows.length === 3 && rows.every(r => r.status === 'not_required' || r.match_status === 'finished');
  const status = completed ? 'completed' : (clinched ? 'clinched' : (rows.some(r => r.match_status === 'in_progress' || r.match_status === 'finished') ? 'in_progress' : 'scheduled'));
  const winner = team1Wins >= 2 ? tie.team1_id : (team2Wins >= 2 ? tie.team2_id : null);
  db.prepare(`UPDATE team_ties SET team1_wins=?,team2_wins=?,winner_team_id=?,status=?,
    completed_at=CASE WHEN ?='completed' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id=?`)
    .run(team1Wins, team2Wins, winner, status, status, tieId);
}

router.get('/by-stage/:stageId', (req, res) => {
  const ties = db.prepare(`SELECT tt.*, t1.name AS team1_name, t2.name AS team2_name
    FROM team_ties tt JOIN teams t1 ON t1.id=tt.team1_id JOIN teams t2 ON t2.id=tt.team2_id
    WHERE tt.stage_id=? ORDER BY tt.id`).all(req.params.stageId);
  ties.forEach(tie => tie.matches = db.prepare(`SELECT ttm.*, m.status AS match_status, m.score_detail, m.winner_id
    FROM team_tie_matches ttm LEFT JOIN matches m ON m.id=ttm.match_id
    WHERE ttm.team_tie_id=? ORDER BY ttm.order_index`).all(tie.id));
  res.json(ties);
});

router.post('/', auth, adminOnly, (req, res) => {
  const { stage_id, team1_id, team2_id, play_all_matches } = req.body;
  if(stage_id && db.prepare('SELECT draw_version FROM stages WHERE id=?').get(stage_id)?.draw_version)
    return res.status(409).json({error:'请在该阶段签表中安排院系队对阵'});
  if (!stage_id || !team1_id || !team2_id || Number(team1_id) === Number(team2_id)) return res.status(400).json({ error: '团体对抗双方参数不正确' });
  const stage = db.prepare('SELECT event_id FROM stages WHERE id=?').get(stage_id);
  const sides = db.prepare("SELECT id FROM teams WHERE event_id=? AND id IN (?,?)").all(stage?.event_id ?? null,team1_id,team2_id);
  if (sides.length!==2) return res.status(400).json({error:'双方队伍必须属于当前团体项目'});
  const tie = db.prepare('INSERT INTO team_ties (stage_id,team1_id,team2_id,play_all_matches) VALUES (?,?,?,?)')
    .run(stage_id, team1_id, team2_id, play_all_matches ? 1 : 0);
  const types = ['mens_singles','womens_singles','mixed_doubles'];
  types.forEach((type, index) => db.prepare('INSERT INTO team_tie_matches (team_tie_id,order_index,match_type) VALUES (?,?,?)')
    .run(tie.lastInsertRowid, index + 1, type));
  res.json({ id: tie.lastInsertRowid });
});

// 每场由管理员指定双方上场人员；同一队员可重复参加不同单项。
router.put('/:id/matches/:tieMatchId/lineup', auth, adminOnly, (req, res) => {
  const item = db.prepare(`SELECT ttm.*, tt.team1_id, tt.team2_id, tt.stage_id
    FROM team_tie_matches ttm JOIN team_ties tt ON tt.id=ttm.team_tie_id
    WHERE ttm.id=? AND tt.id=?`).get(req.params.tieMatchId, req.params.id);
  if (!item) return res.status(404).json({ error: '团体子比赛不存在' });
  const body = req.body;
  const ids = [body.team1_player1_id, body.team2_player1_id];
  if (item.match_type === 'mixed_doubles') ids.push(body.team1_player2_id, body.team2_player2_id);
  if (ids.some(id => !id)) return res.status(400).json({ error: '请完整选择双方上场选手' });
  const team1Players = db.prepare("SELECT player_id FROM team_members WHERE team_id=? AND status='active'").all(item.team1_id).map(x => x.player_id);
  const team2Players = db.prepare("SELECT player_id FROM team_members WHERE team_id=? AND status='active'").all(item.team2_id).map(x => x.player_id);
  if (!team1Players.includes(Number(body.team1_player1_id)) || !team2Players.includes(Number(body.team2_player1_id))) return res.status(400).json({ error: '上场选手必须属于对应院系队伍' });
  const genderOf = id => {
    const value = String(db.prepare('SELECT gender FROM players WHERE id=?').get(id)?.gender || '').toLowerCase();
    if (['男','male','m'].includes(value)) return 'male';
    if (['女','female','f'].includes(value)) return 'female';
    return 'unknown';
  };
  if (item.match_type === 'mens_singles' &&
      (genderOf(body.team1_player1_id) !== 'male' || genderOf(body.team2_player1_id) !== 'male')) {
    return res.status(400).json({ error: '男子单打必须选择男选手' });
  }
  if (item.match_type === 'womens_singles' &&
      (genderOf(body.team1_player1_id) !== 'female' || genderOf(body.team2_player1_id) !== 'female')) {
    return res.status(400).json({ error: '女子单打必须选择女选手' });
  }
  if (item.match_type === 'mixed_doubles') {
    if (!team1Players.includes(Number(body.team1_player2_id)) || !team2Players.includes(Number(body.team2_player2_id))) return res.status(400).json({ error: '混双成员必须属于对应院系队伍' });
    const p = [body.team1_player1_id, body.team1_player2_id, body.team2_player1_id, body.team2_player2_id].map(genderOf);
    if (p.some(g => g === 'unknown') || p[0] === p[1] || p[2] === p[3]) return res.status(400).json({ error: '混合双打每队必须由一名男选手和一名女选手组成' });
  }
  let matchId = item.match_id;
  if (!matchId) {
    const info = db.prepare(`INSERT INTO matches (stage_id,round,position,player1_id,player2_id,status,match_type)
      VALUES (?,?,?,?,?,'scheduled',?)`).run(item.stage_id, 'team_tie', item.order_index,
      body.team1_player1_id, body.team2_player1_id, item.match_type);
    matchId = info.lastInsertRowid;
  } else {
    db.prepare('UPDATE matches SET player1_id=?,player2_id=?,status=?,score_detail=NULL,winner_id=NULL WHERE id=?')
      .run(body.team1_player1_id, body.team2_player1_id, 'scheduled', matchId);
  }
  db.prepare(`UPDATE team_tie_matches SET match_id=?,team1_player1_id=?,team1_player2_id=?,
    team2_player1_id=?,team2_player2_id=?,status='scheduled' WHERE id=?`)
    .run(matchId, body.team1_player1_id, body.team1_player2_id || null,
      body.team2_player1_id, body.team2_player2_id || null, item.id);
  refreshTie(item.team_tie_id);
  res.json({ success: true, match_id: matchId });
});

router.put('/:id/play-all', auth, adminOnly, (req, res) => {
  db.prepare('UPDATE team_ties SET play_all_matches=? WHERE id=?')
    .run(req.body.play_all_matches ? 1 : 0, req.params.id);
  res.json({ success: true });
});

router.put('/:id/complete', auth, adminOnly, (req, res) => {
  const tie = db.prepare('SELECT * FROM team_ties WHERE id=?').get(req.params.id);
  if (!tie) return res.status(404).json({ error: '团体对抗不存在' });
  const rows = db.prepare('SELECT * FROM team_tie_matches WHERE team_tie_id=? ORDER BY order_index').all(tie.id);
  if (!tie.play_all_matches && (tie.team1_wins >= 2 || tie.team2_wins >= 2)) {
    rows.filter(r => !r.match_id).forEach(r => db.prepare("UPDATE team_tie_matches SET status='not_required' WHERE id=?").run(r.id));
    rows.filter(r => r.match_id && !db.prepare("SELECT status FROM matches WHERE id=?").get(r.match_id)?.status?.includes('finished'))
      .forEach(r => db.prepare("UPDATE team_tie_matches SET status='not_required' WHERE id=?").run(r.id));
  }
  refreshTie(tie.id);
  res.json({ success: true });
});

module.exports = { router, refreshTie };
