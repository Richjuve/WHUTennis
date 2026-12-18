// WHU Tennis scoring rule: tiebreak target is limited to 7 or 10 points.
module.exports = function validateScoringConfig(config) {
  if (!config || typeof config !== 'object') return null;

  const targets = [];

  if (config.format === 'match_tiebreak' && config.target !== undefined && config.target !== null) {
    targets.push(Number(config.target));
  }

  if (config.setTiebreak && config.setTiebreak.enabled !== false &&
      config.setTiebreak.target !== undefined && config.setTiebreak.target !== null) {
    targets.push(Number(config.setTiebreak.target));
  }

  if (config.decidingSet?.mode === 'super_tiebreak' &&
      config.decidingSet.target !== undefined && config.decidingSet.target !== null) {
    targets.push(Number(config.decidingSet.target));
  }

  return targets.some(target => ![7, 10].includes(target))
    ? '抢七 / 抢十目标分仅支持 7 分或 10 分'
    : null;
};
