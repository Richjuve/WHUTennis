export function playerMeta(player) {
  return [player.gender || '性别未填', player.seed ? `种子 ${player.seed}` : '非种子', player.college || '学院未填'].join(' · ');
}

export function playerLabel(player) {
  return [player.name, playerMeta(player)].join(' · ');
}

export function seededName(name,seed,originalSeed) {
  return [name,seed ? `[${seed}]` : '',originalSeed && originalSeed!==seed ? `[原种子 ${originalSeed}]` : ''].filter(Boolean).join(' ');
}
