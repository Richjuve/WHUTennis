const db = require('../db');
const {standings} = require('./drawRules');

module.exports = function qualificationLabels(stageId) {
  const source=db.prepare('SELECT qualified_from FROM stages WHERE id=?').get(stageId)?.qualified_from;
  if (!source) return new Map();
  const labels=new Map();
  const groups=db.prepare('SELECT id,name,tie_order,historical_rank_order FROM groups WHERE stage_id=? ORDER BY COALESCE(sort_order,id),id').all(source);
  const matches=db.prepare('SELECT * FROM matches WHERE stage_id=?').all(source);
  for (const group of groups) {
    const name=String(group.name).trim().replace(/\s*组$/,'');
    const rows=standings(matches.filter(match=>match.group_id===group.id),JSON.parse(group.tie_order || '[]'),JSON.parse(group.historical_rank_order || '[]'));
    rows.forEach((row,index)=>labels.set(row.id,name+(index+1)));
  }
  return labels;
};
