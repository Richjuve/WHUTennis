const router=require('express').Router();
const db=require('../db');
const profileResults=require('../utils/profileResults');
const auth=require('../middleware/auth');

router.use(auth,(req,res,next)=>{
  if (req.user.role!=='admin') return res.status(403).json({error:'仅管理员可管理选手档案'});
  next();
});
const clean=value=>String(value ?? '').trim();
const fields=['name','gender','student_id','college','phone'];
function identity(body) {
  const value=Object.fromEntries(fields.map(field=>[field,clean(body[field])]));
  value.gender={male:'男',m:'男',female:'女',f:'女'}[value.gender.toLowerCase()] || value.gender;
  if (!value.name || !['男','女',''].includes(value.gender)) throw new Error('请填写姓名，并选择有效的性别');
  return value;
}
function profile(id) { return db.prepare('SELECT * FROM player_profiles WHERE id=? AND merged_into IS NULL').get(id); }
function checkRevision(current,previous) {
  if (!current) throw new Error('档案不存在或已合并');
  if (current.revision!==previous) throw new Error('档案已更新，请重新打开后再保存');
}

router.get('/',(req,res)=>{
  const query=clean(req.query.q).slice(0,100);
  const page=Math.max(1,parseInt(req.query.page,10)||1);
  const state=['active','inactive'].includes(req.query.status) ? req.query.status : '';
  const where=`p.merged_into IS NULL AND (?='' OR p.status=?) AND (
    ?='' OR INSTR(LOWER(p.name || ' ' || COALESCE(p.student_id,'') || ' ' || COALESCE(p.college,'') || ' P' || p.id),LOWER(?))>0)`;
  const conditions=[where];
  const params=[state,state,query,query];
  if (['男','女'].includes(req.query.gender)) {conditions.push('p.gender=?');params.push(req.query.gender);}
  if (clean(req.query.college)) {conditions.push('p.college=?');params.push(clean(req.query.college));}
  const history=`SELECT r.id FROM players r JOIN tournaments t ON t.id=r.tournament_id WHERE r.profile_id=p.id`;
  if (['yes','no'].includes(req.query.history)) conditions.push(`${req.query.history==='no'?'NOT ':''}EXISTS (${history})`);
  const participation=[],values=[];
  if (Number(req.query.year)) {participation.push('t.season_year=?');values.push(Number(req.query.year));}
  if (Number(req.query.event_tournament)) {participation.push('t.id=?');values.push(Number(req.query.event_tournament));}
  if (participation.length) {conditions.push(`EXISTS (${history} AND ${participation.join(' AND ')})`);params.push(...values);}
  const filter=conditions.join(' AND ');
  const total=db.prepare(`SELECT COUNT(*) AS n FROM player_profiles p WHERE ${filter}`).get(...params).n;
  const rows=db.prepare(`SELECT p.*,
    (SELECT COUNT(*) FROM players r JOIN tournaments t ON t.id=r.tournament_id WHERE r.profile_id=p.id) AS registration_count,
    EXISTS(SELECT id FROM player_profiles d WHERE d.student_id=p.student_id AND TRIM(COALESCE(p.student_id,''))<>''
      AND d.merged_into IS NULL AND d.id<>p.id) AS identity_conflict,
    (SELECT r.id FROM players r WHERE r.profile_id=p.id AND r.tournament_id=?) AS local_registration_id
    FROM player_profiles p WHERE ${filter} ORDER BY p.name,p.id LIMIT 30 OFFSET ?`)
    .all(Number(req.query.tournament_id)||0,...params,(page-1)*30);
  res.json({rows,total,page});
});

router.post('/',(req,res)=>{
  try {
    const value=identity(req.body);
    if (value.student_id && db.prepare('SELECT id FROM player_profiles WHERE student_id=? AND merged_into IS NULL').get(value.student_id))
      return res.status(409).json({error:'该学号已有档案，请搜索现有档案后登记'});
    const info=db.prepare('INSERT INTO player_profiles(name,gender,student_id,college,phone) VALUES(?,?,?,?,?)')
      .run(...fields.map(field=>value[field] || null));
    res.json({success:true,id:info.lastInsertRowid});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.get('/filters',(req,res)=>{
  res.json({
    colleges:db.prepare("SELECT DISTINCT college FROM player_profiles WHERE merged_into IS NULL AND TRIM(COALESCE(college,''))<>'' ORDER BY college").all().map(row=>row.college),
    tournaments:db.prepare('SELECT id,name,season_year FROM tournaments ORDER BY season_year DESC,id DESC').all(),
    years:db.prepare('SELECT DISTINCT season_year AS year FROM tournaments WHERE season_year IS NOT NULL ORDER BY season_year DESC').all().map(row=>row.year)
  });
});

router.get('/:id',(req,res)=>{
  const current=profile(req.params.id);
  if (!current) return res.status(404).json({error:'档案不存在或已合并'});
  const registrations=db.prepare(`SELECT p.*,t.name AS tournament,t.season_year FROM players p JOIN tournaments t ON t.id=p.tournament_id
    WHERE p.profile_id=? ORDER BY t.season_year DESC,t.id DESC`).all(current.id).map(registration=>{
    const entries=db.prepare(`SELECT e.id,e.display_name,e.seed,e.status,ev.id AS event_id,ev.name AS event,ev.event_type FROM entries e
      JOIN entry_members em ON em.entry_id=e.id JOIN tournament_events ev ON ev.id=e.event_id WHERE em.player_id=?`).all(registration.id);
    const teams=db.prepare(`SELECT t.name AS display_name,tm.status,e.id AS event_id,e.name AS event FROM team_members tm
      JOIN teams t ON t.id=tm.team_id JOIN tournament_events e ON e.id=t.event_id WHERE tm.player_id=?`).all(registration.id);
    const results=db.prepare(`SELECT DISTINCT m.id,m.stage_id,g.name AS group_name,m.match_number,m.round,m.score_detail,m.status,
      CASE WHEN m.winner_id=? OR m.winner_entry_id IN (SELECT entry_id FROM entry_members WHERE player_id=?)
        OR (tm.team1_player2_id=? AND m.winner_id=tm.team1_player1_id)
        OR (tm.team2_player2_id=? AND m.winner_id=tm.team2_player1_id)
        OR m.winner_entry_id IN (SELECT e.id FROM entries e JOIN team_members members ON members.team_id=e.team_id WHERE members.player_id=?)
        THEN 1 ELSE 0 END AS won,
      s.name AS stage,ev.name AS event,m.match_type
      FROM matches m JOIN stages s ON s.id=m.stage_id LEFT JOIN tournament_events ev ON ev.id=s.event_id
      LEFT JOIN groups g ON g.id=m.group_id
      LEFT JOIN team_tie_matches tm ON tm.match_id=m.id
      WHERE s.tournament_id=? AND (m.player1_id=? OR m.player2_id=? OR tm.team1_player2_id=? OR tm.team2_player2_id=? OR
        m.player1_entry_id IN (SELECT entry_id FROM entry_members WHERE player_id=?) OR
        m.player2_entry_id IN (SELECT entry_id FROM entry_members WHERE player_id=?) OR
        m.player1_entry_id IN (SELECT e.id FROM entries e JOIN team_members members ON members.team_id=e.team_id WHERE members.player_id=?) OR
        m.player2_entry_id IN (SELECT e.id FROM entries e JOIN team_members members ON members.team_id=e.team_id WHERE members.player_id=?))
      ORDER BY m.id`).all(
        registration.id,registration.id,registration.id,registration.id,registration.id,
        registration.tournament_id,registration.id,registration.id,registration.id,registration.id,
        registration.id,registration.id,registration.id,registration.id);
    const achievements=profileResults(registration,results);
    return {...registration,projects:[...entries,...teams],results,achievements};
  });
  const duplicates=current.student_id ? db.prepare('SELECT id,name,college FROM player_profiles WHERE student_id=? AND id<>? AND merged_into IS NULL')
    .all(current.student_id,current.id) : [];
  const logs=db.prepare(`SELECT l.*,u.name AS operator_name,t.name AS tournament FROM player_profile_logs l
    LEFT JOIN users u ON u.id=l.operator_id LEFT JOIN tournaments t ON t.id=l.tournament_id
    WHERE l.profile_id=? ORDER BY l.id DESC LIMIT 100`).all(current.id);
  res.json({...current,registrations,duplicates,logs,career:require('../utils/statistics').career(current.id)});
});

router.put('/:id',(req,res)=>{
  try {
    db.transaction(()=>{
      const current=profile(req.params.id);
      checkRevision(current,req.body.previous);
      const value=identity(req.body);
      if (value.student_id!==current.student_id && value.student_id &&
        db.prepare('SELECT id FROM player_profiles WHERE student_id=? AND merged_into IS NULL AND id<>?').get(value.student_id,current.id))
        throw new Error('该学号已有其他档案，请先核对身份');
      db.prepare(`UPDATE player_profiles SET name=?,gender=?,student_id=?,college=?,phone=?,revision=revision+1,
        updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(...fields.map(field=>value[field] || null),current.id);
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.delete('/:id',(req,res)=>{
  try {
    db.transaction(()=>{
      const current=profile(req.params.id);
      checkRevision(current,req.body?.previous);
      if (db.prepare(`SELECT p.id FROM players p JOIN tournaments t ON t.id=p.tournament_id
        WHERE p.profile_id=? LIMIT 1`).get(current.id))
        throw new Error('该档案仍有赛事报名或成绩，请停用档案以保留历史记录');
      // Deleted tournaments are excluded from history. Retain their old snapshots,
      // without a dangling link to the profile being removed.
      db.prepare('UPDATE players SET profile_id=NULL WHERE profile_id=?').run(current.id);
      db.prepare('DELETE FROM player_profile_logs WHERE profile_id=?').run(current.id);
      // Keep merged aliases hidden; their target is no longer an available profile.
      db.prepare('DELETE FROM player_profiles WHERE id=?').run(current.id);
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.post('/:id/status',(req,res)=>{
  try {
    db.transaction(()=>{
      const current=profile(req.params.id);
      checkRevision(current,req.body.previous);
      if (!['active','inactive'].includes(req.body.status)) throw new Error('档案状态无效');
      db.prepare('UPDATE player_profiles SET status=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .run(req.body.status,current.id);
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.post('/:id/register',(req,res)=>{
  try {
    let id;
    db.transaction(()=>{
      const current=profile(req.params.id);
      const tournament=db.prepare('SELECT id FROM tournaments WHERE id=?').get(Number(req.body.tournament_id));
      if (!current || current.status!=='active' || !tournament) throw new Error('请选择有效赛事和在用档案');
      const existing=db.prepare('SELECT id FROM players WHERE profile_id=? AND tournament_id=?').get(current.id,tournament.id);
      if (existing) {id=existing.id;return;}
      if (current.student_id && db.prepare('SELECT id FROM players WHERE tournament_id=? AND TRIM(student_id)=?').get(tournament.id,current.student_id))
        throw new Error('本届已有相同学号的报名，请先核对跨赛事档案的身份冲突');
      id=db.prepare('INSERT INTO players(tournament_id,profile_id,name,gender,student_id,college,phone) VALUES(?,?,?,?,?,?,?)')
        .run(tournament.id,current.id,...fields.map(field=>current[field])).lastInsertRowid;
    })();
    res.json({success:true,id});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.post('/:id/merge',(req,res)=>{
  try {
    db.transaction(()=>{
      const source=profile(req.params.id),target=profile(Number(req.body.target));
      checkRevision(source,req.body.previous);
      checkRevision(target,req.body.target_previous);
      if (source.id===target.id || !source.student_id || source.student_id!==target.student_id)
        throw new Error('只能合并学号一致的两个档案');
      if (target.status!=='active') throw new Error('请先恢复要保留的档案');
      if (db.prepare(`SELECT a.id FROM players a JOIN players b ON a.tournament_id=b.tournament_id
        WHERE a.profile_id=? AND b.profile_id=? LIMIT 1`).get(source.id,target.id))
        throw new Error('两个档案在同一届赛事均有报名，请先核对本届报名，暂不能合并');
      db.prepare('UPDATE players SET profile_id=? WHERE profile_id=?').run(target.id,source.id);
      db.prepare('UPDATE player_profile_logs SET profile_id=? WHERE profile_id=?').run(target.id,source.id);
      db.prepare("UPDATE player_profiles SET merged_into=?,status='inactive',revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .run(target.id,source.id);
      db.prepare('UPDATE player_profiles SET revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(target.id);
      db.prepare("INSERT INTO player_profile_logs(profile_id,action,operator_id,before_data,after_data) VALUES(?,'merge',?,?,?)")
        .run(target.id,req.user.id,JSON.stringify({source:source.id}),JSON.stringify({target:target.id}));
    })();
    res.json({success:true,id:req.body.target});
  } catch(error) {res.status(400).json({error:error.message});}
});

module.exports=router;
