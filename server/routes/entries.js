const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');
const multer = require('multer');
const xlsx = require('xlsx');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: 2 * 1024 * 1024},
  fileFilter: (req,file,cb) => /\.xlsx$/i.test(file.originalname) ? cb(null,true) : cb(new Error('请上传当前项目的 .xlsx 模板。'))
});

const adminOnly = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: '仅管理员' });
  next();
};

const clean = value => value === undefined || value === null ? '' : String(value).trim();

function normalizeIds(ids, type) {
  const expected = type === 'pair' ? 2 : 1;
  const values = Array.isArray(ids) ? ids.map(Number) : [];
  if (values.length !== expected || values.some(id => !Number.isInteger(id) || id <= 0) ||
      new Set(values).size !== expected) {
    throw new Error(type === 'pair' ? '双打组合必须选择两名不同选手' : '单打报名必须选择一名选手');
  }
  return values;
}

function normalizeGender(gender) {
  const value = clean(gender).toLowerCase();
  if (['男', 'male', 'm'].includes(value)) return '男';
  if (['女', 'female', 'f'].includes(value)) return '女';
  return value || null;
}

function validateEventGender(event, player) {
  const gender = clean(player.gender).toLowerCase();
  if (event.event_type === 'mens_singles' && !['男', 'male', 'm'].includes(gender)) {
    throw new Error(`${player.name} 不是男子单打可报名的性别`);
  }
  if (event.event_type === 'womens_singles' && !['女', 'female', 'f'].includes(gender)) {
    throw new Error(`${player.name} 不是女子单打可报名的性别`);
  }
}

function isRegisteredInEvent(eventId, playerId, excludeEntryId = null) {
  const query = excludeEntryId
    ? `SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id = e.id
       WHERE e.event_id = ? AND COALESCE(e.status, 'active') <> 'withdrawn' AND em.player_id = ? AND e.id <> ? LIMIT 1`
    : `SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id = e.id
       WHERE e.event_id = ? AND COALESCE(e.status, 'active') <> 'withdrawn' AND em.player_id = ? LIMIT 1`;
  const row = excludeEntryId
    ? db.prepare(query).get(eventId, playerId, excludeEntryId)
    : db.prepare(query).get(eventId, playerId);
  return !!row;
}

function createEntry(eventId, entry, event) {
  const type = entry.entry_type || 'individual';
  if (event.event_type === 'team') throw new Error('团体项目请按院系队报名');
  if (!['individual', 'pair'].includes(type)) throw new Error('不支持的报名类型');
  if (event.event_type === 'open_doubles' && type !== 'pair') throw new Error('双打项目必须以固定组合报名');
  if (event.event_type !== 'open_doubles' && type === 'pair') throw new Error('只有双打项目可以登记组合');

  const ids = normalizeIds(entry.player_ids, type);
  const players = ids.map(id => db.prepare(
    'SELECT * FROM players WHERE id = ? AND tournament_id = ?'
  ).get(id, event.tournament_id));
  if (players.some(p => !p || p.registration_status==='withdrawn')) throw new Error('选手不属于本届赛事');
  players.forEach(player => validateEventGender(event, player));

  const duplicatePlayers = players.filter(p => isRegisteredInEvent(eventId, p.id));
  if (duplicatePlayers.length) {
    return { skipped: true, reason: `${duplicatePlayers.map(p => p.name).join('、')} 已在本项目报名` };
  }

  const displayName = clean(entry.display_name) || players.map(p => p.name).join(' / ');
  const result = db.prepare(`
    INSERT INTO entries (event_id, entry_type, display_name, seed, status)
    VALUES (?, ?, ?, ?, 'active')
  `).run(eventId, type, displayName, entry.seed ? Number(entry.seed) : null);

  ids.forEach((id, index) => {
    db.prepare('INSERT INTO entry_members (entry_id, player_id, position) VALUES (?, ?, ?)')
      .run(result.lastInsertRowid, id, index + 1);
  });
  return { skipped: false, id: result.lastInsertRowid };
}

const requiredProfile = ['姓名','学号','性别','学院'];
const profileColumns = [...requiredProfile,'电话'];
const pairedColumns = [1,2].flatMap(i=>profileColumns.map(label=>`队员${i}${label}`));

function rosterColumns(type) {
  if (type==='open_doubles') return ['组合名称',...pairedColumns,'种子'];
  if (type==='team') return ['队伍名称',...profileColumns];
  return [...profileColumns,'种子'];
}

function project(id) {
  return db.prepare(`SELECT e.*,t.name AS tournament_name FROM tournament_events e
    JOIN tournaments t ON t.id=e.tournament_id WHERE e.id=?`).get(id);
}

function template(event) {
  const workbook = xlsx.utils.book_new();
  const columns = rosterColumns(event.event_type);
  const sheet = xlsx.utils.aoa_to_sheet([columns]);
  sheet['!cols'] = columns.map(name=>({wch:name.includes('学号') ? 22 : 16}));
  for (let row=1; row<=500; row++) columns.forEach((name,col)=>{
    if (/学号|电话/.test(name)) sheet[xlsx.utils.encode_cell({r:row,c:col})]={t:'s',v:'',z:'@'};
  });
  sheet['!ref']=xlsx.utils.encode_range({r:0,c:0},{r:500,c:columns.length-1});
  xlsx.utils.book_append_sheet(workbook,sheet,'报名名单');
  xlsx.utils.book_append_sheet(workbook,xlsx.utils.aoa_to_sheet([
    ['赛事',event.tournament_name],['项目',event.name],['赛事编号',event.tournament_id],['项目编号',event.id],['项目类型',event.event_type],
    ['录入单位',event.event_type==='open_doubles'?'每行一个固定双打组合':event.event_type==='team'?'每行一名队员，同一学院使用同一个队名':'每行一人'],
    ['必填','所有选手的姓名、学号、性别、学院'],['选填','电话、组合或队伍名称、种子（视项目而定）'],
    ['填写','性别填男或女。学号、电话保留文本格式。请勿修改表头或本页项目标识。'],
    ['提交','回到下载此文件的项目，先预检，核对新增和重复记录后再确认导入。']
  ]),'填写说明');
  return xlsx.write(workbook,{type:'buffer',bookType:'xlsx'});
}

function readRoster(buffer,event) {
  const workbook=xlsx.read(buffer,{type:'buffer'});
  const info=workbook.Sheets['填写说明'];
  const sheet=workbook.Sheets['报名名单'];
  if (!info || !sheet) throw new Error('请使用当前项目下载的 Excel 模板，将数据复制到“报名名单”。');
  const meta=new Map(xlsx.utils.sheet_to_json(info,{header:1}));
  if (Number(meta.get('赛事编号'))!==event.tournament_id || Number(meta.get('项目编号'))!==event.id ||
      meta.get('项目类型')!==event.event_type) throw new Error('模板属于其他赛事或项目，请返回当前项目重新下载。');

  const columns=rosterColumns(event.event_type);
  const range=xlsx.utils.decode_range(sheet['!ref'] || 'A1');
  if (range.e.r>5000 || range.e.c>=columns.length) throw new Error('模板列数有误，或名单超过 5000 行。');
  const rows=xlsx.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false,blankrows:true});
  if (columns.some((name,index)=>clean(rows[0]?.[index])!==name)) throw new Error('表头与此项目模板不符，请保留全部表头及顺序。');

  const issues=[], items=[], seen=new Map();
  rows.slice(1).forEach((values,index)=>{
    if (!values.some(value=>clean(value))) return;
    const line=index+2;
    const row=Object.fromEntries(columns.map((name,col)=>[name,clean(values[col])]));
    function person(prefix='') {
      const [name,studentId,gender,college,phone]=profileColumns.map(field=>row[prefix+field]);
      if (!name || !studentId || !gender || !college) throw new Error(`${prefix}姓名、学号、性别、学院均为必填。`);
      if (!/^\d{1,24}$/.test(studentId)) throw new Error(`${prefix}学号需为 1–24 位数字，请检查是否被 Excel 转为科学计数。`);
      if (!['男','女'].includes(gender)) throw new Error(`${prefix}性别请填“男”或“女”。`);
      validateEventGender(event,{name,gender});
      return {name,studentId,gender,college,phone};
    }
    try {
      const people=event.event_type==='open_doubles'?[person('队员1'),person('队员2')]:[person()];
      const ids=people.map(p=>p.studentId);
      if (new Set(ids).size!==ids.length) throw new Error('双打两名队员必须不同。');
      if (ids.some(id=>seen.has(id))) throw new Error(`同一学号已出现在第 ${seen.get(ids.find(id=>seen.has(id)))} 行。`);
      const seed=row.种子;
      if (seed && (!/^\d+$/.test(seed) || !Number.isSafeInteger(Number(seed)) || Number(seed)<1)) throw new Error('种子须为正整数。');
      ids.forEach(id=>seen.set(id,line));
      items.push({line,people,seed,name:row.组合名称,teamName:row.队伍名称});
    } catch(error) { issues.push(`第 ${line} 行 · ${error.message}`); }
  });
  if (!items.length && !issues.length) issues.push('报名名单为空。');
  return {items,issues};
}

function rosterPlayer(event,p) {
  const matches=db.prepare('SELECT * FROM players WHERE tournament_id=? AND TRIM(student_id)=?')
    .all(event.tournament_id,p.studentId);
  if (matches.length>1) throw new Error('本届报名资料有重复学号，请先整理档案。');
  const current=matches[0];
  if (current) {
    if (current.registration_status==='withdrawn') throw new Error('该选手已退出本届赛事，请先在本届报名中恢复');
    if (clean(current.name)!==p.name || (current.gender && normalizeGender(current.gender)!==p.gender) ||
        (current.college && clean(current.college)!==p.college)) {
      throw new Error(`${p.name} 的姓名、性别或学院与本届报名资料不一致，请先核对档案。`);
    }
    return current.id;
  }
  return db.prepare('INSERT INTO players(tournament_id,name,gender,student_id,college,phone) VALUES(?,?,?,?,?,?)')
    .run(event.tournament_id,p.name,p.gender,p.studentId,p.college,p.phone||null).lastInsertRowid;
}

function applyRow(event,item) {
  const ids=item.people.map(p=>rosterPlayer(event,p));
  if (event.event_type==='team') {
    const p=item.people[0];
    const teams=db.prepare("SELECT * FROM teams WHERE event_id=? AND college=? AND status='active'").all(event.id,p.college);
    if (teams.length>1 || (teams.length && item.teamName && teams[0].name!==item.teamName)) throw new Error('该学院队名不一致，请核对。');
    const current=db.prepare(`SELECT tm.team_id FROM team_members tm JOIN teams t ON t.id=tm.team_id
      WHERE t.event_id=? AND tm.player_id=? AND tm.status='active'`).get(event.id,ids[0]);
    if (current) {
      if (current.team_id!==teams[0]?.id) throw new Error('选手已在当前项目的其他队伍中。');
      return false;
    }
    const teamId=teams[0]?.id || db.prepare('INSERT INTO teams(tournament_id,event_id,college,name) VALUES(?,?,?,?)')
      .run(event.tournament_id,event.id,p.college,item.teamName||`${p.college}代表队`).lastInsertRowid;
    db.prepare(`INSERT INTO team_members(team_id,player_id,status) VALUES(?,?,'active')
      ON CONFLICT(team_id,player_id) DO UPDATE SET status='active'`).run(teamId,ids[0]);
    return true;
  }
  const existing=ids.map(id=>db.prepare(`SELECT e.id,e.status FROM entries e JOIN entry_members em ON e.id=em.entry_id
    WHERE e.event_id=? AND em.player_id=? ORDER BY e.status='active' DESC,e.id DESC LIMIT 1`).get(event.id,id));
  if (existing.some(Boolean)) {
    if (existing.every(e=>e?.status==='active' && e.id===existing[0]?.id)) return false;
    throw new Error('已有其他组合或已撤销的报名，请在报名名单内编辑或恢复。');
  }
  return !createEntry(event.id,{entry_type:ids.length===2?'pair':'individual',player_ids:ids,
    display_name:ids.length===2?item.name:null,seed:item.seed},event).skipped;
}

router.get('/template/:id', auth, adminOnly, (req,res) => {
  const event=project(req.params.id);
  if (!event) return res.sendStatus(404);
  res.attachment(`WHU-${event.tournament_id}-项目${event.id}-报名模板.xlsx`).send(template(event));
});

router.post('/import', auth, adminOnly, (req,res,next)=>upload.single('file')(req,res,error=>{
  require('../middleware/requestContext').run({userId:req.user.id},()=>error ? next(error) : next());
}), (req,res) => {
  try {
    const event=project(req.body.event_id);
    if (!event) return res.status(404).json({error:'赛事项目不存在。'});
    if (!req.file) return res.status(400).json({error:'请选择当前项目的 .xlsx 模板。'});
    const {items,issues}=readRoster(req.file.buffer,event);
    if (issues.length) return res.status(400).json({error:'请修正名单后重新预检。',issues});
    const preview=req.body.mode!=='commit';
    const summary={createdCount:0,skippedCount:0,skippedNames:[]};
    const rollback=new Error('preview');
    try {
      db.transaction(()=>{
        for (const item of items) {
          try {
            if (applyRow(event,item)) summary.createdCount++;
            else {
              summary.skippedCount++;
              summary.skippedNames.push(`第 ${item.line} 行 ${item.people.map(p=>p.name).join(' / ')}`);
            }
          } catch (error) { throw new Error(`第 ${item.line} 行 · ${error.message}`); }
        }
        if (preview) throw rollback;
      })();
    } catch (error) { if (error!==rollback) throw error; }
    res.json({...summary,preview,message:`${preview?'预检通过，预计':'导入完成，'}新增 ${summary.createdCount}，跳过已登记 ${summary.skippedCount}`});
  } catch (error) {
    res.status(400).json({error:error.message});
  }
});

router.get('/by-event/:eventId', auth, adminOnly, (req, res) => {
  const entries = db.prepare(`
    SELECT * FROM entries WHERE event_id = ?
    ORDER BY CASE WHEN status = 'withdrawn' THEN 1 ELSE 0 END,
             seed IS NULL, seed, id
  `).all(req.params.eventId);
  entries.forEach(entry => {
    entry.members = db.prepare(`
      SELECT p.id, p.name, p.gender, p.college, p.student_id, p.phone, p.seed, em.position
      FROM entry_members em JOIN players p ON p.id = em.player_id
      WHERE em.entry_id = ? ORDER BY em.position
    `).all(entry.id);
  });
  res.json(entries);
});

router.post('/', auth, adminOnly, (req, res) => {
  try {
    const event = db.prepare('SELECT * FROM tournament_events WHERE id = ?').get(req.body.event_id);
    if (!event) return res.status(404).json({ error: '赛事项目不存在' });
    let result;
    db.transaction(() => { result = createEntry(Number(event.id), req.body, event); })();
    if (result.skipped) return res.status(409).json({ error: result.reason });
    res.status(201).json({ id: result.id, success: true });
  } catch (error) {
    res.status(400).json({ error: error.message || '报名失败；未写入不完整记录' });
  }
});

router.post('/bulk', auth, adminOnly, (req, res) => {
  try {
    const event = db.prepare('SELECT * FROM tournament_events WHERE id = ?').get(req.body.event_id);
    if (!event) return res.status(404).json({ error: '赛事项目不存在' });
    if (event.event_type === 'open_doubles' || event.event_type === 'team') {
      return res.status(400).json({ error: '双打和团体赛请使用对应 Excel 导入' });
    }
    const items = Array.isArray(req.body.entries) ? req.body.entries :
      (Array.isArray(req.body.player_ids) ? req.body.player_ids.map(id => ({ player_ids: [id], entry_type: 'individual' })) : []);
    if (!items.length) return res.status(400).json({ error: '请至少选择一名选手' });

    let createdCount = 0, skippedCount = 0;
    const skippedNames = [];
    db.transaction(() => {
      items.forEach(item => {
        const result = createEntry(Number(event.id), item, event);
        if (result.skipped) {
          skippedCount++;
          skippedNames.push(result.reason);
        } else createdCount++;
      });
    })();
    res.status(201).json({ success: true, createdCount, skippedCount, skippedNames });
  } catch (error) {
    res.status(400).json({ error: error.message || '批量报名失败；本批次没有写入' });
  }
});

function withdrawEntry(req, res) {
  try {
    const entry = db.prepare('SELECT * FROM entries WHERE id = ?').get(req.params.id);
    if (!entry) return res.status(404).json({ error: '报名记录不存在' });
    if (entry.status === 'withdrawn') return res.json({ success: true, status: 'withdrawn' });

    const referencedMatch = db.prepare(`
      SELECT id FROM matches
      WHERE player1_entry_id = ? OR player2_entry_id = ? OR winner_entry_id = ?
      LIMIT 1
    `).get(entry.id, entry.id, entry.id);
    const advancement = db.prepare('SELECT id FROM advancement_logs WHERE entry_id = ? LIMIT 1').get(entry.id);
    if (referencedMatch || advancement) {
      return res.status(409).json({ error: '该报名单位已进入签表或晋级记录。请先在阶段编排器中解除签位，再撤销报名。' });
    }
    db.prepare("UPDATE entries SET status = 'withdrawn' WHERE id = ?").run(entry.id);
    return res.json({ success: true, status: 'withdrawn' });
  } catch (error) {
    return res.status(500).json({ error: error.message || '撤销报名失败' });
  }
}

router.delete('/:id', auth, adminOnly, withdrawEntry);
router.post('/:id/withdraw', auth, adminOnly, withdrawEntry);

router.post('/:id/restore', auth, adminOnly, (req, res) => {
  try {
    const entry = db.prepare('SELECT * FROM entries WHERE id = ?').get(req.params.id);
    if (!entry) return res.status(404).json({ error: '报名记录不存在' });
    const members = db.prepare('SELECT player_id FROM entry_members WHERE entry_id = ?').all(entry.id);
    if (members.some(member=>db.prepare('SELECT registration_status FROM players WHERE id=?').get(member.player_id)?.registration_status==='withdrawn'))
      return res.status(409).json({error:'请先恢复选手的本届赛事报名，再恢复项目报名'});
    const conflict = members.find(m => isRegisteredInEvent(entry.event_id, m.player_id, entry.id));
    if (conflict) return res.status(409).json({ error: '该选手已经在本项目的其他有效报名中，不能恢复这条记录' });
    db.prepare("UPDATE entries SET status = 'active' WHERE id = ?").run(entry.id);
    res.json({ success: true, status: 'active' });
  } catch (error) {
    res.status(400).json({ error: error.message || '恢复报名失败' });
  }
});

router.put('/:id', auth, adminOnly, (req, res) => {
  try {
    const entry = db.prepare(`
      SELECT e.*, te.tournament_id, te.event_type
      FROM entries e JOIN tournament_events te ON te.id = e.event_id
      WHERE e.id = ?
    `).get(req.params.id);
    if (!entry) return res.status(404).json({ error: '报名记录不存在' });
    if (entry.status === 'withdrawn') return res.status(400).json({ error: '已撤销的报名不能编辑，请先恢复报名' });
    const event = db.prepare('SELECT * FROM tournament_events WHERE id = ?').get(entry.event_id);
    const ids = normalizeIds(req.body.player_ids, entry.entry_type);
    const oldMembers = db.prepare('SELECT * FROM entry_members WHERE entry_id=? ORDER BY position').all(entry.id);
    const replacing = ids.some((id,index)=>id!==oldMembers[index]?.player_id);
    if (replacing && db.prepare('SELECT id FROM matches WHERE player1_entry_id=? OR player2_entry_id=? LIMIT 1').get(entry.id,entry.id))
      return res.status(409).json({error:'报名单位已进入签表，不能更换队员'});
    const players = ids.map(id => db.prepare('SELECT * FROM players WHERE id = ? AND tournament_id = ?').get(id, event.tournament_id));
    if (players.some(p => !p || p.registration_status==='withdrawn')) return res.status(400).json({ error: '选手不属于本届赛事' });
    const duplicate = players.find(player => isRegisteredInEvent(entry.event_id, player.id, entry.id));
    if (duplicate) return res.status(409).json({ error: `${duplicate.name} 已在本项目的其他报名中` });

    db.transaction(() => {
      for (const player of players) {
        const profile = req.body.profiles?.find(p=>Number(p.id)===player.id);
        if (profile) {
          const name=clean(profile.name), gender=normalizeGender(profile.gender);
          const studentId=clean(profile.student_id), college=clean(profile.college), phone=clean(profile.phone);
          if (!name || !college || !['男','女'].includes(gender) || !/^\d{1,24}$/.test(studentId))
            throw new Error('请填写姓名、学院、性别及 1–24 位数字学号');
          if (db.prepare('SELECT id FROM players WHERE tournament_id=? AND TRIM(student_id)=? AND id<>?').get(event.tournament_id,studentId,player.id))
            throw new Error('该学号已用于本赛事的其他选手');
          const projects=db.prepare(`SELECT DISTINCT te.event_type FROM tournament_events te JOIN entries e ON e.event_id=te.id
            JOIN entry_members em ON em.entry_id=e.id WHERE em.player_id=? AND e.status='active' AND e.id<>?`).all(player.id,entry.id);
          for (const project of projects) validateEventGender(project,{name,gender});
          db.prepare('UPDATE players SET name=?,gender=?,student_id=?,college=?,phone=? WHERE id=?')
            .run(name,gender,studentId,college,phone||null,player.id);
          db.prepare("UPDATE entries SET display_name=? WHERE entry_type='individual' AND id IN (SELECT entry_id FROM entry_members WHERE player_id=?)")
            .run(name,player.id);
          Object.assign(player,{name,gender});
        }
        validateEventGender(event,player);
      }
      ids.forEach((id, index) => {
        const old = oldMembers[index];
        if (!old || Number(old.player_id) !== Number(id)) {
          db.prepare(`
            INSERT INTO entry_change_logs (entry_id, old_player_id, new_player_id, changed_by, reason)
            VALUES (?, ?, ?, ?, ?)
          `).run(entry.id, old ? old.player_id : null, id, req.user.id, req.body.reason || '管理员修改报名信息');
        }
      });
      db.prepare('DELETE FROM entry_members WHERE entry_id = ?').run(entry.id);
      ids.forEach((id, index) => db.prepare('INSERT INTO entry_members (entry_id, player_id, position) VALUES (?, ?, ?)')
        .run(entry.id, id, index + 1));
      db.prepare('UPDATE entries SET display_name = ?, seed = ? WHERE id = ?')
        .run(entry.entry_type==='individual' || replacing ? players.map(p=>p.name).join(' / ') : entry.display_name, req.body.seed || null, entry.id);
    })();
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message || '修改报名失败；原记录未改变' });
  }
});

router.get('/:id/history', auth, adminOnly, (req, res) => {
  const logs = db.prepare(`
    SELECT l.*, oldp.name AS old_player_name, newp.name AS new_player_name, u.name AS operator_name
    FROM entry_change_logs l
    LEFT JOIN players oldp ON oldp.id = l.old_player_id
    LEFT JOIN players newp ON newp.id = l.new_player_id
    LEFT JOIN users u ON u.id = l.changed_by
    WHERE l.entry_id = ? ORDER BY l.changed_at DESC
  `).all(req.params.id);
  res.json(logs);
});

router.use((error,req,res,next)=>{
  if (req.path !== '/import') return next(error);
  res.status(400).json({error:error.code==='LIMIT_FILE_SIZE'?'模板文件不能超过 2 MB。':error.message});
});

module.exports = router;
