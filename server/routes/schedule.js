const router = require('express').Router();
const db = require('../db');
const auth = require('../middleware/auth');
const resolveScoring = require('../utils/resolveScoring');

const admin = (req, res, next) => req.user.role === 'admin' ? next() : res.sendStatus(403);
const read = (sql, ...params) => db.prepare(sql).all(...params);
const find = (sql, ...params) => db.prepare(sql).get(...params);

function matches(tournamentId, includeResults = false) {
  return read(`
    SELECT ${includeResults ? `m.score_detail,m.notes,m.scoring_config_snapshot,m.match_type,
           m.winner_id,m.winner_entry_id,m.advance_confirmed,m.referee_name,s.draw_version,s.type AS stage_type,
           m.group_id,COALESCE(g.sort_order,g.id) AS group_order,s.order_index AS stage_order,
           EXISTS (SELECT 1 FROM stages target WHERE target.qualified_from=s.id) AS qualification_locked,` : ''}
           m.id, m.match_number, m.stage_id, m.position, m.round, m.status, s.name AS stage, s.event_id,
           e.results_locked AS event_results_locked,e.name AS event, g.name AS group_name,
           COALESCE(a.display_name,p.name) AS side_a, COALESCE(b.display_name,q.name) AS side_b,
           COALESCE(a.seed,p.seed) AS seed_a,COALESCE(b.seed,q.seed) AS seed_b,s.knockout_seed_ids,
           m.player1_id,m.player2_id,a.id AS entry_a,b.id AS entry_b,a.team_id AS team_a,b.team_id AS team_b,
           m.court AS prior_court, m.referee_name AS prior_referee,
           sc.starts_at,sc.ends_at,sc.venue,sc.court,sc.referee,sc.published
    FROM matches m JOIN stages s ON s.id=m.stage_id
    LEFT JOIN tournament_events e ON e.id=s.event_id
    LEFT JOIN groups g ON g.id=m.group_id
    LEFT JOIN entries a ON a.id=m.player1_entry_id LEFT JOIN entries b ON b.id=m.player2_entry_id
    LEFT JOIN players p ON p.id=m.player1_id LEFT JOIN players q ON q.id=m.player2_id
    LEFT JOIN match_schedule sc ON sc.match_id=m.id
    WHERE s.tournament_id=? AND m.status<>'bye'
    ORDER BY sc.starts_at IS NULL,sc.starts_at,s.order_index,m.id
  `, tournamentId).map(({knockout_seed_ids,...match})=>{
    if (!knockout_seed_ids) return match;
    const seeds=JSON.parse(knockout_seed_ids);
    return {...match,original_seed_a:match.seed_a,original_seed_b:match.seed_b,
      seed_a:seeds.indexOf(match.entry_a)+1 || null,seed_b:seeds.indexOf(match.entry_b)+1 || null};
  });
}

function personnel(match) {
  const players = read(`SELECT player_id FROM entry_members WHERE entry_id IN (?,?)
    UNION SELECT player_id FROM team_members WHERE team_id IN (?,?) AND status='active'
    UNION SELECT team1_player2_id FROM team_tie_matches WHERE match_id=?
    UNION SELECT team2_player2_id FROM team_tie_matches WHERE match_id=?`,
    match.entry_a, match.entry_b, match.team_a, match.team_b, match.id, match.id);
  return new Set([match.player1_id,match.player2_id,...players.map(p=>p.player_id)].filter(Boolean));
}

const clean = value => String(value ?? '').trim().normalize('NFKC').replace(/\s+/g,' ');
const key = value => clean(value).toLowerCase();
function validTime(value) {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value+'Z')) && new Date(value+'Z').toISOString().slice(0,16)===value;
}

router.get('/:tournamentId', auth, admin, (req,res) => res.json(matches(req.params.tournamentId)));
router.get('/:tournamentId/results', auth, (req,res) => {
  if (!find('SELECT id FROM tournaments WHERE id=?',req.params.tournamentId)) return res.sendStatus(404);
  const isAdmin=req.user.role==='admin';
  res.json(matches(req.params.tournamentId,true).map(row=>{
    const canSeeSchedule=isAdmin || row.published;
    return {
      ...row,
      starts_at:canSeeSchedule ? row.starts_at : null,
      ends_at:canSeeSchedule ? row.ends_at : null,
      venue:canSeeSchedule ? row.venue : null,
      court:canSeeSchedule ? row.court : null,
      referee:canSeeSchedule ? row.referee : null,
      effective_scoring_config:row.scoring_config_snapshot ? undefined : resolveScoring(row)
    };
  }));
});

router.get('/:tournamentId/public', (req,res) => {
  const tournament = find('SELECT is_hidden FROM tournaments WHERE id=?',req.params.tournamentId);
  if (!tournament || tournament.is_hidden) return res.sendStatus(404);
  res.json(matches(req.params.tournamentId).filter(m=>m.published).map(m=>({
    id:m.id, match_number:m.match_number, starts_at:m.starts_at,ends_at:m.ends_at,venue:m.venue,court:m.court,
    event:m.event,event_id:m.event_id,stage:m.stage,side_a:m.side_a,side_b:m.side_b,seed_a:m.seed_a,seed_b:m.seed_b,original_seed_a:m.original_seed_a,original_seed_b:m.original_seed_b,status:m.status
  })));
});

router.put('/:tournamentId/:id', auth, admin, (req,res) => {
  const rows = matches(req.params.tournamentId);
  const match = rows.find(m=>m.id===Number(req.params.id));
  if (!match) return res.sendStatus(404);
  const {starts_at,ends_at} = req.body;
  const venue = clean(req.body.venue), court = clean(req.body.court), referee = clean(req.body.referee);
  if (!validTime(starts_at) || !validTime(ends_at) || starts_at>=ends_at ||
      starts_at.slice(0,10)!==ends_at.slice(0,10) || !venue || !court ||
      [venue,court,referee].some(v=>v.length>80)) {
    return res.status(400).json({error:'请填写场区、球场及同一天内有效的比赛起止时间。'});
  }
  if (!match.side_a || !match.side_b) return res.status(409).json({error:'双方签位确定后即可排赛。'});
  const people = personnel(match);
  for (const other of rows) {
    if (other.id===match.id || !other.starts_at || other.starts_at>=ends_at || other.ends_at<=starts_at) continue;
    const conflicts = [];
    if (key(other.venue)===key(venue) && key(other.court)===key(court)) conflicts.push('球场');
    if (referee && key(other.referee)===key(referee)) conflicts.push('裁判');
    if ([...personnel(other)].some(id=>people.has(id))) conflicts.push('参赛人员');
    if (conflicts.length) return res.status(409).json({
      error:`${conflicts.join('、')}与 #${other.match_number} ${other.side_a} / ${other.side_b}（${other.starts_at.slice(11)}–${other.ends_at.slice(11)}）冲突。`
    });
  }
  db.prepare(`INSERT INTO match_schedule VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(match_id) DO UPDATE SET starts_at=excluded.starts_at, ends_at=excluded.ends_at,
      venue=excluded.venue,court=excluded.court,referee=excluded.referee,published=excluded.published`)
    .run(match.id,starts_at,ends_at,venue,court,referee,req.body.published===true ? 1 : 0);
  res.json({success:true});
});
router.delete('/:tournamentId/:id', auth, admin, (req,res) => {
  if (!matches(req.params.tournamentId).some(m=>m.id===Number(req.params.id))) return res.sendStatus(404);
  db.prepare('DELETE FROM match_schedule WHERE match_id=?').run(req.params.id);
  res.json({success:true});
});

module.exports = router;
