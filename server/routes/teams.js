const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');

const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  next();
};

router.get('/by-event/:eventId', auth, adminOnly, (req, res) => {
  const teams = db.prepare('SELECT * FROM teams WHERE event_id = ? AND status = ? ORDER BY college, name').all(req.params.eventId,'active');
  teams.forEach(team => {
    team.members = db.prepare(`SELECT p.id,p.name,p.gender,p.college,p.student_id FROM team_members tm
      JOIN players p ON p.id = tm.player_id WHERE tm.team_id = ? AND tm.status = 'active' ORDER BY p.name`).all(team.id);
  });
  res.json(teams);
});

router.post('/', auth, adminOnly, (req, res) => {
  const { event_id, college, name } = req.body;
  const project = db.prepare("SELECT tournament_id FROM tournament_events WHERE id=? AND event_type='team'").get(event_id || null);
  if (!project || !college?.trim()) return res.status(400).json({ error: '请填写所属院系' });
  const school = college.trim();
  if (db.prepare("SELECT id FROM teams WHERE event_id=? AND college=? AND status='active'").get(event_id,school))
    return res.status(409).json({error:'当前项目已有该院系的队伍'});
  const info = db.prepare('INSERT INTO teams (tournament_id,event_id,college,name) VALUES (?,?,?,?)')
    .run(project.tournament_id, event_id, school, name?.trim() || `${school}代表队`);
  res.json({ id: info.lastInsertRowid });
});

router.post('/:id/members', auth, adminOnly, (req, res) => {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id);
  const player = db.prepare('SELECT * FROM players WHERE id = ? AND tournament_id = ?').get(req.body.player_id, team?.tournament_id ?? null);
  if (!team || !player || player.registration_status==='withdrawn') return res.status(400).json({ error: '队伍或选手不存在，或选手不属于该赛事' });
  const existingActive = db.prepare(`
    SELECT tm.id, tm.team_id, t.name AS team_name
    FROM team_members tm
    JOIN teams t ON t.id = tm.team_id
    WHERE t.event_id = ? AND tm.player_id = ? AND tm.status = 'active'
    LIMIT 1
  `).get(team.event_id, player.id);

  if (existingActive && Number(existingActive.team_id) !== Number(team.id)) {
    return res.status(409).json({ error: `该选手已经加入「${existingActive.team_name}」，同一团体项目只能加入一支队伍` });
  }
  if (existingActive && Number(existingActive.team_id) === Number(team.id)) {
    return res.status(409).json({ error: '该选手已经在这支队伍中' });
  }

  const existingAny = db.prepare('SELECT id, status FROM team_members WHERE team_id = ? AND player_id = ?')
    .get(team.id, player.id);
  if (existingAny) {
    db.prepare("UPDATE team_members SET status = 'active' WHERE id = ?").run(existingAny.id);
  } else {
    db.prepare('INSERT INTO team_members (team_id,player_id,status) VALUES (?,?,?)')
      .run(team.id, player.id, 'active');
  }
  res.json({ success: true });
});

router.delete('/:id/members/:playerId', auth, adminOnly, (req, res) => {
  db.prepare('UPDATE team_members SET status = ? WHERE team_id = ? AND player_id = ?')
    .run('inactive', req.params.id, req.params.playerId);
  res.json({ success: true });
});

module.exports = router;
