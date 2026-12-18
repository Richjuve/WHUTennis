const db=require('../db');
const parse=value=>{try{return JSON.parse(value || '{}');}catch{return {};}};
function dataset(includeHidden=false) {
  const members=new Map();
  for(const row of db.prepare(`SELECT em.entry_id,p.id,p.profile_id FROM entry_members em JOIN players p ON p.id=em.player_id`).all()) {
    if(!members.has(row.entry_id))members.set(row.entry_id,[]);
    members.get(row.entry_id).push(row.profile_id ? `P${row.profile_id}`:`R${row.id}`);
  }
  const players=new Map(db.prepare('SELECT id,profile_id FROM players').all().map(p=>[p.id,p.profile_id?`P${p.profile_id}`:`R${p.id}`]));
  return db.prepare(`SELECT m.*,s.tournament_id,s.event_id,s.name AS stage,s.type AS stage_type,s.draw_version,
    t.name AS tournament,t.season_year,t.status AS tournament_status,s.scoring_config AS stage_config,t.scoring_config AS tournament_config,e.scoring_config AS event_config,e.name AS event,e.event_type,e.results_locked,
    COALESCE(a.display_name,p.name) AS a,COALESCE(b.display_name,q.name) AS b
    FROM matches m JOIN stages s ON s.id=m.stage_id JOIN tournaments t ON t.id=s.tournament_id
    LEFT JOIN tournament_events e ON e.id=s.event_id LEFT JOIN entries a ON a.id=m.player1_entry_id
    LEFT JOIN entries b ON b.id=m.player2_entry_id LEFT JOIN players p ON p.id=m.player1_id LEFT JOIN players q ON q.id=m.player2_id
    WHERE (?=1 OR t.is_hidden=0) ORDER BY COALESCE(t.season_year,0) DESC,t.id DESC,m.id DESC`).all(includeHidden?1:0).map(m=>{
      const sides=[1,2].map(i=>m[`player${i}_entry_id`] ? members.get(m[`player${i}_entry_id`]) || [] : [players.get(m[`player${i}_id`])].filter(Boolean));
      const winnerIndex=m.winner_entry_id ? [m.player1_entry_id,m.player2_entry_id].indexOf(m.winner_entry_id) : m.winner_id ? [m.player1_id,m.player2_id].indexOf(m.winner_id) : -1;
      const winner=winnerIndex<0?null:winnerIndex;
      const detail=parse(m.score_detail);
      return {...m,scoring_config_snapshot:JSON.stringify({...parse(m.tournament_config),...parse(m.event_config),...parse(m.stage_config),...parse(m.scoring_config_snapshot)}),sides,winner,detail,discipline:m.event_type==='team'||m.match_type==='team'?'team':m.match_type==='doubles'||m.event_type==='open_doubles'?'doubles':'singles',
        played:m.status==='finished' && winner!==null && !!m.score_detail && !(detail.walkover && detail.walkoverType==='wo')};
    });
}
const record=m=>({id:m.id,number:m.match_number,tournament_id:m.tournament_id,tournament:m.tournament,year:m.season_year,event:m.event,stage:m.stage,a:m.a,b:m.b,
  discipline:m.discipline,score_detail:m.score_detail,winner:m.winner===0?m.a:m.b,retired:m.detail.walkover&&m.detail.walkoverType==='ret',loser:m.winner===0?m.b:m.a,confirmed:!!m.results_locked});
function career(profileId) {
  return dataset(true).filter(m=>m.discipline!=='team' && m.sides.some(side=>side.includes(`P${profileId}`)) && m.played)
    .map(m=>({...record(m),won:m.sides[m.winner].includes(`P${profileId}`)}));
}
function h2h(matchId,includeHidden=false) {
  const data=dataset(includeHidden),current=data.find(m=>m.id===Number(matchId));
  if(!current)return null;
  if(current.discipline==='team'||current.sides.some(s=>!s.length))return {available:false};
  const sig=side=>side.slice().sort().join('|'),a=sig(current.sides[0]),b=sig(current.sides[1]);
  if(a===b)return {available:false};
  const matches=data.filter(m=>m.id!==current.id && m.discipline===current.discipline && m.played &&
    [sig(m.sides[0]),sig(m.sides[1])].includes(a) && [sig(m.sides[0]),sig(m.sides[1])].includes(b));
  return {available:true,a:current.a,b:current.b,total:matches.length,wins:matches.reduce((v,m)=>{v[sig(m.sides[m.winner])===a?0:1]++;return v;},[0,0]),
    matches:matches.map(m=>({...record(m),winner:m.winner===0?m.a:m.b}))};
}
function tournamentStats(id,eventId,includeHidden=false) {
  const tournament=db.prepare('SELECT id,name,status FROM tournaments WHERE id=? AND (?=1 OR is_hidden=0)').get(id,includeHidden?1:0);
  if(!tournament)return null;
  const events=db.prepare('SELECT id,name,results_locked FROM tournament_events WHERE tournament_id=? ORDER BY order_index,id').all(id);
  const games=dataset(includeHidden).filter(m=>m.tournament_id===Number(id) && (!eventId || m.event_id===Number(eventId)));
  const roster=db.prepare(`SELECT DISTINCT p.id,p.college FROM players p WHERE p.tournament_id=? AND
    (?=0 OR EXISTS(SELECT em.entry_id FROM entry_members em JOIN entries e ON e.id=em.entry_id WHERE em.player_id=p.id AND e.event_id=?)
      OR EXISTS(SELECT tm.team_id FROM team_members tm JOIN teams t ON t.id=tm.team_id WHERE tm.player_id=p.id AND t.event_id=?)
      OR EXISTS(SELECT m.id FROM matches m JOIN stages s ON s.id=m.stage_id WHERE s.event_id=? AND (m.player1_id=p.id OR m.player2_id=p.id)))`).all(id,Number(eventId)||0,Number(eventId)||0,Number(eventId)||0,Number(eventId)||0);
  const colleges=new Map();for(const p of roster){const name=p.college?.trim()||'未填写学院';colleges.set(name,(colleges.get(name)||0)+1);}
  const completed=games.filter(m=>m.status==='finished' && m.winner!==null),real=completed.filter(m=>m.played);
  const placings=events.filter(e=>!eventId||e.id===Number(eventId)).flatMap(e=>require('./finalResults')(e.id).placings.map(p=>({...p,event:e.name,confirmed:!!e.results_locked})));
  return {tournament,events,summary:{players:roster.length,colleges:[...colleges.keys()].filter(n=>n!=='未填写学院').length,
    total:games.filter(m=>m.status!=='bye').length,completed:completed.length,
    walkovers:completed.filter(m=>m.detail.walkover&&m.detail.walkoverType==='wo').length,
    retirements:completed.filter(m=>m.detail.walkover&&m.detail.walkoverType==='ret').length,
    tieBreaks:real.filter(m=>!m.detail.walkover && m.detail.format==='match_tiebreak').length,
    tiebreak7:real.filter(m=>!m.detail.walkover && m.detail.format==='match_tiebreak' && Number(parse(m.scoring_config_snapshot).target)===7).length,
    tiebreak10:real.filter(m=>!m.detail.walkover && m.detail.format==='match_tiebreak' && Number(parse(m.scoring_config_snapshot).target||10)===10).length,
    setTiebreaks:real.filter(m=>{
      const config=parse(m.scoring_config_snapshot),trigger=Number(config.gamesPerSet)===4?3:6;
      return m.discipline!=='team' && m.detail.format!=='match_tiebreak' && config.setTiebreak?.enabled!==false &&
        m.detail.sets?.some((pair,i)=>{
          if(i===Number(config.bestOfSets)-1 && config.decidingSet?.mode==='super_tiebreak')return false;
          const a=parseInt(pair[0]),b=parseInt(pair[1]);return Math.max(a,b)===trigger+1&&Math.min(a,b)===trigger;
        });
    }).length,
    decidingSets:real.filter(m=>m.discipline!=='team' && !m.detail.walkover && (m.detail.sets?.length||0)>1 && m.detail.sets.length===Number(parse(m.scoring_config_snapshot).bestOfSets)).length},
    colleges:[...colleges].map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)),placings,
    provisional:events.filter(e=>!eventId||e.id===Number(eventId)).some(e=>!e.results_locked)};
}
module.exports={career,h2h,tournamentStats};
