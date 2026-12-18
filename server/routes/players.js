const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');

// 配置文件上传
const upload = multer({ 
  dest: path.join(__dirname, '../uploads/'),
  fileFilter: (req, file, cb) => {
    if (file.originalname.endsWith('.xlsx') || file.originalname.endsWith('.xls') || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('只支持 .xlsx、.xls 或 .csv 格式的文件'));
    }
  }
});

// 获取某比赛的所有选手
router.get('/by-tournament/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.sendStatus(403);
  const players = db.prepare(`SELECT p.*,pr.status AS profile_status FROM players p LEFT JOIN player_profiles pr ON pr.id=p.profile_id
    WHERE p.tournament_id=? ORDER BY p.name,p.id`).all(req.params.id);
  res.json(players.map(({profile_status,...snapshot})=>({
    ...snapshot,profile_status,snapshot_revision:JSON.stringify(snapshot)
  })));
});

// 手动添加选手
router.post('/', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  try {
    const { tournament_id, name, gender, student_id, college, phone, seed }=req.body;
    if (!String(name || '').trim()) throw new Error('请填写姓名');
    const info=db.prepare('INSERT INTO players(tournament_id,name,gender,student_id,college,phone,seed) VALUES(?,?,?,?,?,?,?)')
      .run(Number(tournament_id),name.trim(),gender || null,student_id ? String(student_id).trim() : null,
        college || null,phone || null,seed || null);
    res.json({id:info.lastInsertRowid});
  } catch(error) {res.status(400).json({error:error.message});}
});

// Excel 批量导入选手
router.post('/import', auth, (req,res,next)=>upload.single('file')(req,res,error=>{
  require('../middleware/requestContext').run({userId:req.user.id},()=>error ? next(error) : next());
}), (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  
  const { tournament_id } = req.body;
  if (!tournament_id) {
    return res.status(400).json({ error: '请指定比赛ID' });
  }

  if (!req.file) {
    return res.status(400).json({ error: '请上传文件' });
  }

  try {
    // 读取 Excel 文件
    const workbook = xlsx.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const data = xlsx.utils.sheet_to_json(worksheet, { header: 1 });

    if (data.length < 2) {
      try { fs.unlinkSync(req.file.path); } catch(e) {}
      return res.status(400).json({ error: 'Excel文件为空或只有表头' });
    }

    // 解析表头，自动匹配列
    const header = data[0].map(h => String(h).trim());
    const nameIndex = header.findIndex(h => h.includes('姓名') || h === 'name');
    const genderIndex = header.findIndex(h => h.includes('性别') || h === 'gender');
    const studentIdIndex = header.findIndex(h => h.includes('学号') || h === 'student_id');
    const collegeIndex = header.findIndex(h => h.includes('学院') || h === 'college');
    const phoneIndex = header.findIndex(h => h.includes('电话') || h.includes('手机') || h === 'phone');
    const seedIndex = header.findIndex(h => h.includes('种子') || h === 'seed');

    if (nameIndex === -1) {
      try { fs.unlinkSync(req.file.path); } catch(e) {}
      return res.status(400).json({ error: 'Excel中未找到"姓名"列，请确保第一行是表头，包含"姓名"字段' });
    }

    // 直接逐条插入
    const insertStmt = db.prepare('INSERT INTO players (tournament_id, name, gender, student_id, college, phone, seed) VALUES (?,?,?,?,?,?,?)');
    let successCount = 0;
    let skipCount = 0;
    const tid = parseInt(tournament_id);

    db.transaction(()=>{
    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const name = row[nameIndex];
      if (!name || String(name).trim() === '') {
        skipCount++;
        continue;
      }

      const gender = genderIndex !== -1 ? String(row[genderIndex] || '').trim() : null;
      const studentId = studentIdIndex !== -1 ? String(row[studentIdIndex] || '').trim() : null;
      const college = collegeIndex !== -1 ? String(row[collegeIndex] || '').trim() : null;
      const phone = phoneIndex !== -1 ? String(row[phoneIndex] || '').trim() : null;
      const seed = seedIndex !== -1 && row[seedIndex] ? parseInt(row[seedIndex]) : null;

      insertStmt.run(tid, String(name).trim(), gender || null, studentId || null, college || null, phone || null, seed);
      successCount++;
    }

    })();

    // 删除临时文件
    try { fs.unlinkSync(req.file.path); } catch(e) {}

    res.json({
      success: true,
      message: `成功导入 ${successCount} 名选手`,
      successCount,
      skipCount,
      total: data.length - 1
    });

  } catch (err) {
    if (req.file) {
      try { fs.unlinkSync(req.file.path); } catch(e) {}
    }
    console.error('Excel导入失败:', err);
    res.status(500).json({ error: 'Excel文件解析失败，请检查文件格式是否正确: ' + err.message });
  }
});

// Edit this tournament's snapshot without overwriting the cross-tournament profile.
router.put('/:id',auth,(req,res)=>{
  if (req.user.role!=='admin') return res.sendStatus(403);
  try {
    db.transaction(()=>{
      const current=db.prepare('SELECT * FROM players WHERE id=?').get(req.params.id);
      if (!current) throw new Error('本届报名记录不存在');
      if (req.body.previous && req.body.previous!==JSON.stringify(current)) throw new Error('报名资料已更新，请重新打开');
      const values={...current,...Object.fromEntries(['name','gender','student_id','college','phone','seed'].filter(key=>req.body[key]!==undefined).map(key=>[key,req.body[key]]))};
      if (!String(values.name || '').trim()) throw new Error('请填写姓名');
      const sid=String(values.student_id || '').trim();
      if (sid && db.prepare('SELECT id FROM players WHERE tournament_id=? AND TRIM(student_id)=? AND id<>?').get(current.tournament_id,sid,current.id))
        throw new Error('该学号已在本届赛事登记');
      const projects=db.prepare(`SELECT DISTINCT ev.event_type FROM tournament_events ev JOIN entries e ON e.event_id=ev.id
        JOIN entry_members em ON em.entry_id=e.id WHERE em.player_id=? AND e.status='active'`).all(current.id);
      if (projects.some(event=>(event.event_type==='mens_singles' && !['男','male','m'].includes(String(values.gender).toLowerCase())) ||
        (event.event_type==='womens_singles' && !['女','female','f'].includes(String(values.gender).toLowerCase()))))
        throw new Error('性别与已报名项目不符');
      db.prepare('UPDATE players SET name=?,gender=?,student_id=?,college=?,phone=?,seed=? WHERE id=?')
        .run(values.name.trim(),values.gender || null,sid || null,values.college || null,values.phone || null,values.seed || null,current.id);
      db.prepare("UPDATE entries SET display_name=? WHERE entry_type='individual' AND id IN(SELECT entry_id FROM entry_members WHERE player_id=?)")
        .run(values.name.trim(),current.id);
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

router.post('/:id/status',auth,(req,res)=>{
  if (req.user.role!=='admin') return res.sendStatus(403);
  try {
    db.transaction(()=>{
      const current=db.prepare('SELECT * FROM players WHERE id=?').get(req.params.id);
      if (!current) throw new Error('本届报名不存在');
      if (!['active','withdrawn'].includes(req.body.status)) throw new Error('报名状态无效');
      if (req.body.status==='withdrawn' && (
        db.prepare("SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id=e.id WHERE em.player_id=? AND e.status='active' LIMIT 1").get(current.id) ||
        db.prepare("SELECT id FROM team_members WHERE player_id=? AND status='active' LIMIT 1").get(current.id)))
        throw new Error('请先撤销该选手的有效项目报名或移出团体队伍，再退出本届赛事');
      db.prepare('UPDATE players SET registration_status=? WHERE id=?').run(req.body.status,current.id);
    })();
    res.json({success:true});
  } catch(error) {res.status(400).json({error:error.message});}
});

// 判断选手档案是否仍被赛事数据引用，避免删除后破坏报名、分组、比分或历史记录。
function playerDeletionBlockReason(playerId) {
  const checks = [
    {
      sql: `SELECT e.display_name AS label FROM entry_members em
            JOIN entries e ON e.id = em.entry_id
            WHERE em.player_id = ? LIMIT 1`,
      reason: '已有项目报名记录'
    },
    {
      sql: `SELECT t.name AS label FROM team_members tm
            JOIN teams t ON t.id = tm.team_id
            WHERE tm.player_id = ? LIMIT 1`,
      reason: '已加入团体队伍'
    },
    {
      sql: `SELECT s.name AS label FROM group_players gp
            JOIN groups g ON g.id = gp.group_id
            JOIN stages s ON s.id = g.stage_id
            WHERE gp.player_id = ? LIMIT 1`,
      reason: '已进入比赛分组'
    },
    {
      sql: `SELECT id FROM matches
            WHERE player1_id = ? OR player2_id = ? OR winner_id = ? LIMIT 1`,
      reason: '已有比赛或比分记录'
    },
    {
      sql: `SELECT id FROM team_tie_matches
            WHERE team1_player1_id = ? OR team1_player2_id = ?
               OR team2_player1_id = ? OR team2_player2_id = ? LIMIT 1`,
      reason: '已有团体对抗阵容记录'
    },
    {
      sql: `SELECT id FROM entry_change_logs
            WHERE old_player_id = ? OR new_player_id = ? LIMIT 1`,
      reason: '被报名变更历史引用'
    },
    {
      sql: `SELECT id FROM advancement_logs WHERE player_id = ? LIMIT 1`,
      reason: '被晋级历史引用'
    }
  ];

  for (const check of checks) {
    const params = (check.sql.match(/\?/g) || []).map(() => playerId);
    const row = db.prepare(check.sql).get(...params);
    if (row) return check.reason;
  }
  return '';
}

router.post('/bulk-delete', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });

  const tournamentId = Number(req.body.tournament_id);
  const ids = Array.isArray(req.body.player_ids) ? req.body.player_ids.map(Number) : [];
  if (!Number.isInteger(tournamentId) || tournamentId <= 0 || !ids.length ||
      ids.some(id => !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: '请提供有效的赛事和选手 ID' });
  }

  const uniqueIds = [...new Set(ids)];
  const placeholders = uniqueIds.map(() => '?').join(',');
  const players = db.prepare(`
    SELECT id, name FROM players
    WHERE tournament_id = ? AND id IN (${placeholders})
  `).all(tournamentId, ...uniqueIds);

  const foundIds = new Set(players.map(player => Number(player.id)));
  const skipped = uniqueIds
    .filter(id => !foundIds.has(id))
    .map(id => ({ id, name: `ID ${id}`, reason: '选手不属于当前总赛事或档案不存在' }));

  let deletedIds = [];
  try {
    db.transaction(() => {
      players.forEach(player => {
        const reason = playerDeletionBlockReason(Number(player.id));
        if (reason) {
          skipped.push({ id: Number(player.id), name: player.name, reason });
          return;
        }
        db.prepare('DELETE FROM players WHERE id = ?').run(player.id);
        deletedIds.push(Number(player.id));
      });
    })();

    res.json({
      success: true,
      deletedCount: deletedIds.length,
      skippedCount: skipped.length,
      deletedIds,
      skipped
    });
  } catch (error) {
    res.status(500).json({ error: error.message || '批量删除失败，未完成的数据清理已回滚' });
  }
});

// 删除单个选手：与批量删除采用相同的引用检查。
router.delete('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  const player = db.prepare('SELECT id FROM players WHERE id = ?').get(req.params.id);
  if (!player) return res.status(404).json({ error: '选手档案不存在' });
  const reason = playerDeletionBlockReason(Number(player.id));
  if (reason) return res.status(409).json({ error: `该选手${reason}，为保护历史数据暂不能删除。` });
  db.prepare('DELETE FROM players WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;