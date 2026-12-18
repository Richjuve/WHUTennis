
const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middleware/auth');
const validateScoringConfig = require('../utils/validateScoringConfig');

router.use((req,res,next) => {
  if (req.method === 'GET' || req.path === '/' || req.path === '/reorder') return next();
  const [,first,second] = req.path.split('/');
  const id = first === 'groups' ? db.prepare('SELECT stage_id FROM groups WHERE id=?').get(second)?.stage_id : first;
  if (id && db.prepare('SELECT draw_version FROM stages WHERE id=?').get(id)?.draw_version) {
    if (req.method !== 'DELETE' || second || db.prepare('SELECT id FROM matches WHERE stage_id=? LIMIT 1').get(id))
      return res.status(409).json({error:'请在新版签表中操作，已有对阵的阶段不能直接删除'});
  }
  next();
});

// 获取赛事项目下的阶段
router.get('/by-event/:eventId', (req, res) => {
  const stages = db.prepare(`
    SELECT * FROM stages
    WHERE event_id = ?
    ORDER BY order_index ASC, id ASC
  `).all(req.params.eventId);

  res.json(stages);
});

// 获取整场赛事的阶段
router.get('/by-tournament/:id', (req, res) => {
  const stages = db.prepare(`
    SELECT * FROM stages
    WHERE tournament_id = ?
    ORDER BY order_index ASC, id ASC
  `).all(req.params.id);

  res.json(stages);
});

// 创建阶段
router.post('/', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const {
    tournament_id,
    event_id,
    name,
    type,
    stage_mode,
    games_per_set,
    scoring_config
  } = req.body;

  const scoringError = validateScoringConfig(scoring_config);
  if (scoringError) return res.status(400).json({ error: scoringError });

  const eventId = event_id ? Number(event_id) : null;

  const orderRow = eventId
    ? db.prepare(`
        SELECT MAX(order_index) as max
        FROM stages
        WHERE tournament_id = ? AND event_id = ?
      `).get(tournament_id, eventId)
    : db.prepare(`
        SELECT MAX(order_index) as max
        FROM stages
        WHERE tournament_id = ? AND event_id IS NULL
      `).get(tournament_id);

  const order = orderRow?.max || 0;

  const info = db.prepare(`
    INSERT INTO stages
    (
      tournament_id,
      event_id,
      name,
      type,
      stage_mode,
      order_index,
      games_per_set,
      draw_version,
      scoring_config
    )
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(
    tournament_id,
    eventId,
    name,
    type,
    stage_mode || (type === 'group' ? 'round_robin' : 'knockout'),
    order + 1,
    games_per_set || 6,
    eventId ? 1 : 0,
    scoring_config ? JSON.stringify(scoring_config) : null
  );

  res.json({ id: info.lastInsertRowid });
});

// 管理员调整同一赛事项目内的阶段顺序
router.put('/reorder', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({
      error: '仅管理员可调整阶段顺序'
    });
  }

  const {
    tournament_id,
    event_id,
    stage_ids
  } = req.body || {};

  const tournamentId = Number(tournament_id);

  const eventId =
    event_id === null ||
    event_id === undefined ||
    event_id === ''
      ? null
      : Number(event_id);

  if (
    !Number.isInteger(tournamentId) ||
    tournamentId <= 0 ||
    !Array.isArray(stage_ids)
  ) {
    return res.status(400).json({
      error: '排序参数错误'
    });
  }

  if (
    eventId !== null &&
    (!Number.isInteger(eventId) || eventId <= 0)
  ) {
    return res.status(400).json({
      error: '赛事项目 ID 不合法'
    });
  }

  const ids = stage_ids.map(Number);

  if (
    ids.some(id => !Number.isInteger(id) || id <= 0) ||
    new Set(ids).size !== ids.length
  ) {
    return res.status(400).json({
      error: '阶段 ID 不合法或存在重复'
    });
  }

  try {
    const existing = eventId !== null
      ? db.prepare(`
          SELECT id FROM stages
          WHERE tournament_id = ? AND event_id = ?
          ORDER BY order_index ASC, id ASC
        `).all(tournamentId, eventId)
      : db.prepare(`
          SELECT id FROM stages
          WHERE tournament_id = ? AND event_id IS NULL
          ORDER BY order_index ASC, id ASC
        `).all(tournamentId);

    const existingIds = existing.map(row => Number(row.id));

    if (
      ids.length !== existingIds.length ||
      existingIds.some(id => !ids.includes(id))
    ) {
      return res.status(400).json({
        error: '阶段列表已变化，请刷新页面后重新排序'
      });
    }

    if (ids.length > 0) {
      const cases = ids
        .map((id, index) => `WHEN ${id} THEN ${index + 1}`)
        .join(' ');

      const idList = ids.join(',');

      db.exec(`
        UPDATE stages
        SET order_index = CASE id
          ${cases}
          ELSE order_index
        END
        WHERE id IN (${idList})
          AND tournament_id = ${tournamentId}
          AND ${
            eventId === null
              ? 'event_id IS NULL'
              : `event_id = ${eventId}`
          }
      `);
    }

    res.json({
      success: true,
      stage_ids: ids
    });

  } catch (err) {
    console.error('调整阶段顺序失败:', err);

    res.status(500).json({
      error: '保存阶段顺序失败'
    });
  }
});

// 获取单个阶段详情
router.get('/:id', (req, res) => {
  try {
    const stage = db.prepare(
      'SELECT * FROM stages WHERE id = ?'
    ).get(req.params.id);

    if (!stage) {
      return res.status(404).json({
        error: '阶段不存在'
      });
    }

    // 解析 JSON 配置
    if (stage.rounds_config) {
      try {
        stage.rounds_config = JSON.parse(stage.rounds_config);
      } catch (e) {}
    }

    if (stage.scoring_config) {
      try {
        stage.scoring_config = JSON.parse(stage.scoring_config);
      } catch (e) {}
    }

    res.json(stage);

  } catch (err) {
    console.error('获取阶段详情失败:', err);

    res.status(500).json({
      error: '获取阶段详情失败'
    });
  }
});

// 修改阶段
router.put('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const {
    name,
    has_third_place,
    total_rounds,
    stage_mode,
    scoring_config,
    event_id
  } = req.body;

  const scoringError = validateScoringConfig(scoring_config);
  if (scoringError) return res.status(400).json({ error: scoringError });

  if (name !== undefined) {
    db.prepare('UPDATE stages SET name = ? WHERE id = ?')
      .run(name, req.params.id);
  }

  if (has_third_place !== undefined) {
    db.prepare('UPDATE stages SET has_third_place = ? WHERE id = ?')
      .run(has_third_place ? 1 : 0, req.params.id);
  }

  if (total_rounds !== undefined) {
    db.prepare('UPDATE stages SET total_rounds = ? WHERE id = ?')
      .run(total_rounds, req.params.id);
  }

  if (stage_mode !== undefined) {
    db.prepare('UPDATE stages SET stage_mode = ? WHERE id = ?')
      .run(stage_mode, req.params.id);
  }

  if (event_id !== undefined) {
    db.prepare('UPDATE stages SET event_id = ? WHERE id = ?')
      .run(event_id || null, req.params.id);
  }

  if (scoring_config !== undefined) {
    db.prepare('UPDATE stages SET scoring_config = ? WHERE id = ?')
      .run(
        scoring_config ? JSON.stringify(scoring_config) : null,
        req.params.id
      );
  }

  res.json({ success: true });
});

// 删除阶段
router.delete('/:id', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  db.prepare('DELETE FROM stages WHERE id = ?')
    .run(req.params.id);

  res.json({ success: true });
});

// 保存轮次配置
router.put('/:id/rounds', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const { rounds_config } = req.body;

  db.prepare('UPDATE stages SET rounds_config = ? WHERE id = ?')
    .run(
      JSON.stringify(rounds_config || []),
      req.params.id
    );

  res.json({ success: true });
});

// 小组相关
router.get('/:stageId/groups', (req, res) => {
  const groups = db.prepare(
    'SELECT * FROM groups WHERE stage_id = ? ORDER BY COALESCE(sort_order,id),id'
  ).all(req.params.stageId);

  res.json(groups);
});

router.put('/:stageId/group-order', auth, (req,res) => {
  if (req.user.role !== 'admin') return res.sendStatus(403);
  const {ids,previous}=req.body;
  const current=db.prepare('SELECT id FROM groups WHERE stage_id=? ORDER BY COALESCE(sort_order,id),id')
    .all(req.params.stageId).map(g=>g.id);
  if (!Array.isArray(ids) || ids.length!==current.length || new Set(ids).size!==ids.length ||
      !current.every(id=>ids.includes(id)) || JSON.stringify(current)!==JSON.stringify(previous))
    return res.status(409).json({error:'小组名单或排序已变化，请刷新后重试'});
  db.transaction(()=>ids.forEach((id,index)=>db.prepare('UPDATE groups SET sort_order=? WHERE id=?').run(index+1,id)))();
  res.json({success:true});
});

router.post('/:stageId/groups', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const { name } = req.body;

  const info = db.prepare(
    'INSERT INTO groups (stage_id,name,sort_order) VALUES (?,?,(SELECT COALESCE(MAX(COALESCE(sort_order,id)),0)+1 FROM groups WHERE stage_id=?))'
  ).run(req.params.stageId, name, req.params.stageId);

  res.json({ id: info.lastInsertRowid });
});

router.delete('/groups/:groupId', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  db.prepare('DELETE FROM groups WHERE id = ?')
    .run(req.params.groupId);

  res.json({ success: true });
});

router.get('/groups/:groupId/members', (req, res) => {
  const members = db.prepare(`
    SELECT
      gp.player_id,
      gp.final_rank,
      p.name as player_name,
      p.seed as player_seed
    FROM group_players gp
    JOIN players p ON gp.player_id = p.id
    WHERE gp.group_id = ?
    ORDER BY gp.final_rank ASC, gp.id ASC
  `).all(req.params.groupId);

  res.json(members);
});

router.put('/groups/:groupId/members', auth, (req,res) => {
  if (req.user.role !== 'admin') return res.sendStatus(403);
  const group=db.prepare('SELECT g.*,s.tournament_id,s.event_id FROM groups g JOIN stages s ON s.id=g.stage_id WHERE g.id=?').get(req.params.groupId);
  if (!group) return res.sendStatus(404);
  const {ids,previous}=req.body;
  try {
    db.transaction(()=>{
      const members=db.prepare('SELECT player_id FROM group_players WHERE group_id=? ORDER BY final_rank,id').all(group.id).map(m=>m.player_id);
      if (JSON.stringify(previous)!==JSON.stringify(members) || !Array.isArray(ids) || new Set(ids).size!==ids.length)
        throw new Error('成员名单已变化，请刷新');
      const games=db.prepare('SELECT * FROM matches WHERE group_id=?').all(group.id);
      if (games.some(m=>m.status!=='scheduled' || m.score_detail || m.winner_id))
        throw new Error('本组已开赛，无法修改成员');
      const added=ids.filter(id=>!members.includes(id));
      for (const id of added) {
        const player=db.prepare('SELECT id FROM players WHERE id=? AND tournament_id=?').get(id,group.tournament_id);
        const used=db.prepare('SELECT gp.id FROM group_players gp JOIN groups g ON g.id=gp.group_id WHERE g.stage_id=? AND gp.player_id=?').get(group.stage_id,id);
        const event=group.event_id && db.prepare('SELECT code FROM tournament_events WHERE id=?').get(group.event_id);
        const registered=group.event_id && db.prepare(`SELECT e.id FROM entries e JOIN entry_members em ON em.entry_id=e.id
          WHERE e.event_id=? AND e.status='active' AND em.player_id=?`).get(group.event_id,id);
        if (!player || used || (group.event_id && event?.code!=='legacy' && !registered))
          throw new Error('选手未报名本项目，或已在其他小组');
      }
      const removed=games.filter(m=>!ids.includes(m.player1_id) || !ids.includes(m.player2_id));
      if (removed.some(m=>db.prepare('SELECT match_id FROM match_schedule WHERE match_id=?').get(m.id)))
        throw new Error('拟移除成员已有排赛，请先撤下相关赛程');
      removed.forEach(m=>db.prepare('DELETE FROM matches WHERE id=?').run(m.id));
      db.prepare('DELETE FROM group_players WHERE group_id=?').run(group.id);
      ids.forEach((id,index)=>db.prepare('INSERT INTO group_players(group_id,player_id,final_rank) VALUES(?,?,?)').run(group.id,id,index+1));
      if (games.length) {
        let position=Math.max(0,...games.map(m=>m.position));
        ids.forEach((a,i)=>ids.slice(i+1).forEach(b=>{
          if (!games.some(m=>(m.player1_id===a && m.player2_id===b) || (m.player1_id===b && m.player2_id===a)))
            db.prepare("INSERT INTO matches(stage_id,group_id,round,position,player1_id,player2_id) VALUES(?,?,'group',?,?,?)")
              .run(group.stage_id,group.id,++position,a,b);
        }));
      }
    })();
    res.json({success:true});
  } catch(error) {res.status(409).json({error:error.message});}
});

router.post('/groups/:groupId/players', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const { player_id } = req.body;

  try {
    const maxRank = db.prepare(`
      SELECT MAX(final_rank) as max
      FROM group_players
      WHERE group_id = ?
    `).get(req.params.groupId);

    const nextRank =
      maxRank && maxRank.max
        ? maxRank.max + 1
        : 1;

    db.prepare(`
      INSERT INTO group_players
      (group_id, player_id, final_rank)
      VALUES (?,?,?)
    `).run(
      req.params.groupId,
      player_id,
      nextRank
    );

    res.json({
      success: true,
      rank: nextRank
    });

  } catch (e) {
    res.status(400).json({
      error: '添加失败，可能已存在'
    });
  }
});

router.delete(
  '/groups/:groupId/players/:playerId',
  auth,
  (req, res) => {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员' });
    }

    db.prepare(`
      DELETE FROM group_players
      WHERE group_id = ? AND player_id = ?
    `).run(
      req.params.groupId,
      req.params.playerId
    );

    const remaining = db.prepare(`
      SELECT id FROM group_players
      WHERE group_id = ?
      ORDER BY final_rank ASC, id ASC
    `).all(req.params.groupId);

    remaining.forEach((item, index) => {
      db.prepare(`
        UPDATE group_players
        SET final_rank = ?
        WHERE id = ?
      `).run(index + 1, item.id);
    });

    res.json({ success: true });
  }
);

router.put('/groups/:groupId/rank', auth, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '仅管理员' });
  }

  const { rankings } = req.body;

  if (!rankings || !Array.isArray(rankings)) {
    return res.status(400).json({
      error: '排名数据格式错误'
    });
  }

  try {
    for (const item of rankings) {
      db.prepare(`
        UPDATE group_players
        SET final_rank = ?
        WHERE group_id = ? AND player_id = ?
      `).run(
        item.rank,
        parseInt(req.params.groupId),
        item.player_id
      );
    }

    res.json({ success: true });

  } catch (e) {
    res.status(500).json({
      error: '保存排名失败: ' + e.message
    });
  }
});

module.exports = router;
