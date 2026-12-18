const db = require('../db');
function resolveScoringConfig(match) {
  const stage = db.prepare('SELECT * FROM stages WHERE id = ?').get(match.stage_id);
  const tournament = stage ? db.prepare('SELECT * FROM tournaments WHERE id = ?').get(stage.tournament_id) : null;
  const event = stage?.event_id ? db.prepare('SELECT * FROM tournament_events WHERE id = ?').get(stage.event_id) : null;
  const parse = value => {
    if (!value) return {};
    try { return JSON.parse(value); } catch (e) { return {}; }
  };
  return {
    format: 'sets',
    bestOfSets: 3,
    gamesPerSet: 6,
    setTiebreak: { enabled: true, target: 7, winBy: 2 },
    decidingSet: { mode: 'regular' },
    ...parse(tournament?.scoring_config),
    ...parse(event?.scoring_config),
    ...parse(stage?.scoring_config),
    ...parse(match.scoring_config_snapshot)
  };
}

module.exports = resolveScoringConfig;
