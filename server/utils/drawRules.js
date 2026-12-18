function requireRule(condition, message) {
  if (!condition) throw new Error(message);
}

function points(pair, annotations = false) {
  requireRule(Array.isArray(pair) && pair.length === 2, '请填写双方比分');
  return pair.map(value => {
    const pattern = annotations ? /^\d{1,3}(?:\(\d{1,3}\))?$/ : /^\d{1,3}$/;
    requireRule(pattern.test(String(value)), '双方比分必须为非负整数');
    return parseInt(value, 10);
  });
}

function tiebreak(a, b, target) {
  return Math.max(a,b) >= target && Math.max(a,b) === Math.max(target, Math.min(a,b) + 2);
}

function result(detail, config, team) {
  if (detail.walkover) {
    requireRule(['wo','ret'].includes(detail.walkoverType) && [1,2].includes(detail.winnerWalkover), '请指定弃权或退赛的胜方');
    return { side: detail.winnerWalkover, sets: [], games: [] };
  }
  if (config.format === 'match_tiebreak' && !team) {
    requireRule(detail.format === 'match_tiebreak', '本场采用独立抢七或抢十');
    const [a,b] = points(detail.score);
    requireRule(tiebreak(a,b,config.target || 10), '抢七或抢十分数未达到有效终局');
    return { side: a > b ? 1 : 2, sets: [], games: [] };
  }
  requireRule(Array.isArray(detail.sets), '请填写盘分');
  const wins = [0,0], games = [0,0];
  const needed = team ? 1 : Math.ceil((config.bestOfSets || 3) / 2);
  for (const pair of detail.sets) {
    requireRule(Math.max(...wins) < needed, '决出胜者后不能继续录盘');
    const [a,b] = points(pair, !team);
    const hi = Math.max(a,b), lo = Math.min(a,b);
    const deciding = !team && config.decidingSet?.mode === 'super_tiebreak' && needed > 1 && wins.every(n => n === needed-1);
    if (team) requireRule(hi === 2 && lo < 2, '团体总比分应为 2–0 或 2–1');
    else if (deciding) requireRule(tiebreak(a,b,config.decidingSet.target || 10), '决胜抢十分数无效');
    else {
      const n = config.gamesPerSet || 6;
      const enabled = config.setTiebreak?.enabled !== false;
      const trigger = n === 4 ? 3 : n;
      const regular = hi === Math.max(n,lo+2) && (!enabled || lo < trigger);
      requireRule(regular || (enabled && hi === trigger+1 && lo === trigger), '盘分与该阶段的局数或抢七规则不符');
    }
    wins[a>b ? 0 : 1]++;
    if (!deciding) { games[0]+=a; games[1]+=b; }
  }
  requireRule(Math.max(...wins) === needed, '尚未达到获胜所需盘数');
  return { side: wins[0]>wins[1] ? 1 : 2, sets: team ? [] : wins, games };
}

function standings(matches, order, historicalOrder = []) {
  const stats = new Map();
  for (const m of matches) {
    const ids = [m.player1_entry_id,m.player2_entry_id];
    ids.forEach((id,i) => {
      if (!stats.has(id)) stats.set(id,{id,name:i ? m.b : m.a,wins:0,played:0,sets:[0,0],games:[0,0]});
    });
    if (!m.winner_entry_id) continue;
    const score = result(JSON.parse(m.score_detail),JSON.parse(m.scoring_config_snapshot),m.match_type === 'team');
    ids.forEach((id,i) => {
      const row = stats.get(id);
      row.played++; row.wins += Number(id === m.winner_entry_id);
      for (const key of ['sets','games']) if (score[key].length) {
        row[key][0] += score[key][i]; row[key][1] += score[key][1-i];
      }
    });
  }
  const rows = [...stats.values()];
  const fraction = ([won,lost]) => won/(won+lost || 1);
  function compare(a,b) {
    if (a.id === b.id) return 0;
    if (a.wins !== b.wins) return b.wins-a.wins;
    if (rows.filter(r => r.wins === a.wins).length === 2) {
      const h = matches.find(m => [m.player1_entry_id,m.player2_entry_id].includes(a.id) && [m.player1_entry_id,m.player2_entry_id].includes(b.id));
      if (h?.winner_entry_id) return h.winner_entry_id === a.id ? -1 : 1;
    }
    return fraction(b.sets)-fraction(a.sets) || fraction(b.games)-fraction(a.games);
  }
  const sorted = rows.slice().sort((a,b) => compare(a,b) || order.indexOf(a.id)-order.indexOf(b.id) || a.id-b.id);
  sorted.forEach((r,i) => {const peers=sorted.filter(other => compare(r,other) === 0); r.tied=peers.length>1; r.tieGroup=r.tied?Math.min(...peers.map(p=>p.id)):null;});
  if (historicalOrder.length === sorted.length && new Set(historicalOrder).size === sorted.length &&
      sorted.every(row => historicalOrder.includes(row.id))) {
    sorted.sort((a,b)=>historicalOrder.indexOf(a.id)-historicalOrder.indexOf(b.id));
  }
  return sorted;
}

// Alternate group winners between halves; place every runner-up in the opposite half.
function qualifyingOrder(groups, count) {
  if (count === 1) return groups.map(g => g.rows[0].id);
  const halves = [[],[]];
  groups.forEach((g,i) => {
    g.rows.slice(0,count).forEach((row,rank)=>halves[(i+rank)%2].push(row.id));
  });
  return halves.flat();
}
module.exports = { requireRule, result, standings, qualifyingOrder };
