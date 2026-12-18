const key=userId=>`whu.workspace.tournament.${userId}`;
export function readWorkspaceTournament(userId) {
  if(!userId)return null;
  try {return localStorage.getItem(key(userId));} catch {return null;}
}
export function rememberWorkspaceTournament(userId,tournamentId,tournaments) {
  if(!userId || !tournaments?.some(t=>String(t.id)===String(tournamentId)))return;
  try {localStorage.setItem(key(userId),String(tournamentId));} catch {}
}
export function preferredWorkspaceTournament(tournaments,savedId) {
  return tournaments?.find(t=>String(t.id)===savedId)
    || tournaments?.find(t=>t.status==='ongoing')
    || tournaments?.find(t=>t.status==='upcoming') || tournaments?.[0];
}
