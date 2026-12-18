const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = process.env.TENNIS_DATABASE_PATH || path.join(__dirname, 'database.db');

// 事务中的写操作延迟落盘，确保只有 COMMIT 后才导出 database.db。
let transactionDepth = 0;
let transactionDirty = false;

// 导出对象，后续初始化完成后填充方法
const db = {
  ready: false,
  _sqlDb: null
};

function saveDB() {
  if (!db._sqlDb) return;
  if (transactionDepth > 0) {
    transactionDirty = true;
    return;
  }
  const data = db._sqlDb.export();
  db._sqlDb.create_function('profile_operator',()=>require('./middleware/requestContext').getStore()?.userId ?? null);
  fs.writeFileSync(DB_PATH, Buffer.from(data));
  transactionDirty = false;
}

async function init() {
  const SQL = await initSqlJs();
  
  let buffer;
  if (fs.existsSync(DB_PATH)) {
    buffer = fs.readFileSync(DB_PATH);
  }
  const sqlDb = new SQL.Database(buffer);

  // 先赋值，这样 saveDB 就能用了
  db._sqlDb = sqlDb;

  // 建表
  sqlDb.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','referee','venue_manager'))
    );

    CREATE TABLE IF NOT EXISTS tournaments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      scoring_config TEXT NOT NULL DEFAULT '{"bestOfSets":3,"gamesPerSet":6,"tiebreak":true}',
      status TEXT DEFAULT 'upcoming',
      is_hidden INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

        CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      gender TEXT,
      student_id TEXT,
      college TEXT,
      phone TEXT,
      seed INTEGER,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    );

    CREATE TABLE IF NOT EXISTS stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('group','knockout')),
      order_index INTEGER DEFAULT 0,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    );

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      FOREIGN KEY (stage_id) REFERENCES stages(id)
    );

    CREATE TABLE IF NOT EXISTS group_players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      final_rank INTEGER,
      FOREIGN KEY (group_id) REFERENCES groups(id),
      FOREIGN KEY (player_id) REFERENCES players(id)
    );

    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_id INTEGER NOT NULL,
      group_id INTEGER,
      round TEXT,
      position INTEGER,
      player1_id INTEGER,
      player2_id INTEGER,
      player1_source TEXT DEFAULT 'player',
      player2_source TEXT DEFAULT 'player',
      player1_source_match_id INTEGER,
      player2_source_match_id INTEGER,
      winner_id INTEGER,
      score_detail TEXT,
      court TEXT,
      referee_name TEXT,
      status TEXT DEFAULT 'scheduled',
      walkover_type TEXT,
      FOREIGN KEY (stage_id) REFERENCES stages(id),
      FOREIGN KEY (group_id) REFERENCES groups(id),
      FOREIGN KEY (player1_id) REFERENCES players(id),
      FOREIGN KEY (player2_id) REFERENCES players(id),
      FOREIGN KEY (winner_id) REFERENCES players(id),
      FOREIGN KEY (player1_source_match_id) REFERENCES matches(id),
      FOREIGN KEY (player2_source_match_id) REFERENCES matches(id)
    );
  `);


  if (sqlDb.exec('PRAGMA table_info(users)')[0].values.some(row => row[1] === 'student_id')) {
    sqlDb.run('ALTER TABLE users RENAME COLUMN student_id TO username');
  }

  // WHU Tennis 2.0：增量扩展赛事项目、参赛单位、院系队伍与团体对抗。
  // 保留旧 tournaments / players / stages / matches 字段，兼容历史赛事。
  function ensureColumn(table, column, definition) {
    const columns = sqlDb.exec(`PRAGMA table_info(${table})`);
    const exists = columns.length && columns[0].values.some(row => row[1] === column);
    if (!exists) sqlDb.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  ensureColumn('tournaments', 'season_year', 'INTEGER');
  ensureColumn('tournaments', 'tournament_type', "TEXT DEFAULT 'custom'");
  ensureColumn('stages', 'event_id', 'INTEGER');
  ensureColumn('stages', 'stage_mode', "TEXT DEFAULT 'custom'");
  ensureColumn('stages', 'scoring_config', 'TEXT');
  ensureColumn('matches', 'player1_entry_id', 'INTEGER');
  ensureColumn('matches', 'player2_entry_id', 'INTEGER');
  ensureColumn('matches', 'winner_entry_id', 'INTEGER');
  ensureColumn('matches', 'scoring_config_snapshot', 'TEXT');
  ensureColumn('groups', 'historical_rank_order', 'TEXT');
  ensureColumn('matches', 'match_type', "TEXT DEFAULT 'singles'");

  sqlDb.run(`
    CREATE TABLE IF NOT EXISTS tournament_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT,
      event_type TEXT NOT NULL CHECK(event_type IN ('mens_singles','womens_singles','open_doubles','team','custom')),
      gender_rule TEXT,
      status TEXT DEFAULT 'upcoming',
      order_index INTEGER DEFAULT 0,
      scoring_config TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    );

    CREATE TABLE IF NOT EXISTS entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('individual','pair','team')),
      display_name TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      seed INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (event_id) REFERENCES tournament_events(id)
    );

    CREATE TABLE IF NOT EXISTS entry_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      position INTEGER DEFAULT 1,
      joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (entry_id) REFERENCES entries(id),
      FOREIGN KEY (player_id) REFERENCES players(id),
      UNIQUE(entry_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS entry_change_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL,
      old_player_id INTEGER,
      new_player_id INTEGER,
      changed_by INTEGER,
      reason TEXT,
      changed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (entry_id) REFERENCES entries(id),
      FOREIGN KEY (old_player_id) REFERENCES players(id),
      FOREIGN KEY (new_player_id) REFERENCES players(id),
      FOREIGN KEY (changed_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tournament_id INTEGER NOT NULL,
      college TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (tournament_id) REFERENCES tournaments(id)
    );

    CREATE TABLE IF NOT EXISTS team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      status TEXT DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (team_id) REFERENCES teams(id),
      FOREIGN KEY (player_id) REFERENCES players(id),
      UNIQUE(team_id, player_id)
    );

    CREATE TABLE IF NOT EXISTS team_ties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stage_id INTEGER NOT NULL,
      team1_id INTEGER NOT NULL,
      team2_id INTEGER NOT NULL,
      play_all_matches INTEGER DEFAULT 0,
      status TEXT DEFAULT 'scheduled',
      winner_team_id INTEGER,
      team1_wins INTEGER DEFAULT 0,
      team2_wins INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      FOREIGN KEY (stage_id) REFERENCES stages(id),
      FOREIGN KEY (team1_id) REFERENCES teams(id),
      FOREIGN KEY (team2_id) REFERENCES teams(id),
      FOREIGN KEY (winner_team_id) REFERENCES teams(id)
    );

    CREATE TABLE IF NOT EXISTS team_tie_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_tie_id INTEGER NOT NULL,
      match_id INTEGER,
      order_index INTEGER NOT NULL,
      match_type TEXT NOT NULL CHECK(match_type IN ('mens_singles','womens_singles','mixed_doubles')),
      team1_player1_id INTEGER,
      team1_player2_id INTEGER,
      team2_player1_id INTEGER,
      team2_player2_id INTEGER,
      status TEXT DEFAULT 'scheduled',
      FOREIGN KEY (team_tie_id) REFERENCES team_ties(id),
      FOREIGN KEY (match_id) REFERENCES matches(id),
      FOREIGN KEY (team1_player1_id) REFERENCES players(id),
      FOREIGN KEY (team1_player2_id) REFERENCES players(id),
      FOREIGN KEY (team2_player1_id) REFERENCES players(id),
      FOREIGN KEY (team2_player2_id) REFERENCES players(id),
      UNIQUE(team_tie_id, order_index)
    );

    CREATE TABLE IF NOT EXISTS advancement_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_match_id INTEGER NOT NULL,
      target_match_id INTEGER NOT NULL,
      target_side INTEGER NOT NULL CHECK(target_side IN (1,2)),
      entry_id INTEGER,
      player_id INTEGER,
      changed_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (source_match_id) REFERENCES matches(id),
      FOREIGN KEY (target_match_id) REFERENCES matches(id),
      FOREIGN KEY (entry_id) REFERENCES entries(id),
      FOREIGN KEY (player_id) REFERENCES players(id),
      FOREIGN KEY (changed_by) REFERENCES users(id)
    );
  `);

  ensureColumn('teams', 'event_id', 'INTEGER');
  // Only assign legacy teams when the original project is unambiguous.
  sqlDb.run(`UPDATE teams SET event_id=(SELECT MIN(id) FROM tournament_events
    WHERE tournament_id=teams.tournament_id AND event_type='team')
    WHERE event_id IS NULL AND 1=(SELECT COUNT(*) FROM tournament_events
    WHERE tournament_id=teams.tournament_id AND event_type='team')`);
  sqlDb.run(`CREATE TABLE IF NOT EXISTS match_schedule (
    match_id INTEGER PRIMARY KEY,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    venue TEXT NOT NULL,
    court TEXT NOT NULL,
    referee TEXT NOT NULL DEFAULT '',
    published INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY(match_id) REFERENCES matches(id)
  )`);
  ensureColumn('stages', 'draw_version', 'INTEGER DEFAULT 0');
  ensureColumn('stages', 'qualified_from', 'INTEGER');
  ensureColumn('stages', 'knockout_seed_ids', 'TEXT');
  ensureColumn('stages', 'games_per_set', 'INTEGER DEFAULT 6');
  ensureColumn('stages', 'total_rounds', 'INTEGER');
  ensureColumn('stages', 'rounds_config', 'TEXT');
  ensureColumn('stages', 'has_third_place', 'INTEGER DEFAULT 0');
  ensureColumn('matches', 'notes', 'TEXT');
  ensureColumn('matches', 'advance_confirmed', 'INTEGER DEFAULT 0');
  ensureColumn('groups', 'tie_order', 'TEXT');
  ensureColumn('groups', 'sort_order', 'INTEGER');
  ensureColumn('entries', 'team_id', 'INTEGER');
  require('./utils/profileSchema')(sqlDb,()=>require('./middleware/requestContext').getStore()?.userId ?? null);
  ensureColumn('tournaments', 'match_number_counter', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('matches', 'match_number', 'INTEGER');
  // Backfill in creation order once; numbers remain stable when other matches are removed.
  sqlDb.run(`
    UPDATE matches SET match_number=(
      SELECT COUNT(*) FROM matches previous JOIN stages ps ON ps.id=previous.stage_id
      WHERE ps.tournament_id=(SELECT tournament_id FROM stages WHERE id=matches.stage_id)
        AND previous.id<=matches.id
    ) WHERE match_number IS NULL;
    UPDATE tournaments SET match_number_counter=MAX(match_number_counter,COALESCE((
      SELECT MAX(m.match_number) FROM matches m JOIN stages s ON s.id=m.stage_id
      WHERE s.tournament_id=tournaments.id
    ),0));
    CREATE TRIGGER IF NOT EXISTS assign_match_number AFTER INSERT ON matches
    WHEN NEW.match_number IS NULL
    BEGIN
      UPDATE tournaments SET match_number_counter=match_number_counter+1
        WHERE id=(SELECT tournament_id FROM stages WHERE id=NEW.stage_id);
      UPDATE matches SET match_number=(
        SELECT match_number_counter FROM tournaments
        WHERE id=(SELECT tournament_id FROM stages WHERE id=NEW.stage_id)
      ) WHERE id=NEW.id;
    END;
  `);
  sqlDb.run("CREATE UNIQUE INDEX IF NOT EXISTS entry_team ON entries(event_id,team_id) WHERE team_id IS NOT NULL");

  sqlDb.run(`UPDATE stages SET draw_version=1 WHERE draw_version=0
    AND event_id IN (SELECT id FROM tournament_events WHERE COALESCE(code,'') <> 'legacy')
    AND NOT EXISTS (SELECT 1 FROM groups WHERE stage_id=stages.id)
    AND NOT EXISTS (SELECT 1 FROM matches WHERE stage_id=stages.id)
    AND NOT EXISTS (SELECT 1 FROM team_ties WHERE stage_id=stages.id)`);
  // 将旧版未关联项目的阶段归入“历史赛事项目”，避免升级后旧比赛在详情页消失。
  const legacyTournaments = sqlDb.exec(`
    SELECT DISTINCT t.id, t.name
    FROM tournaments t JOIN stages s ON s.tournament_id = t.id
    WHERE s.event_id IS NULL
  `);
  if (legacyTournaments.length) {
    legacyTournaments[0].values.forEach(([tournamentId, tournamentName]) => {
      const existingLegacy = sqlDb.exec(`SELECT id FROM tournament_events WHERE tournament_id=${Number(tournamentId)} AND code='legacy' LIMIT 1`);
      let legacyId;
      if (existingLegacy.length && existingLegacy[0].values.length) {
        legacyId = existingLegacy[0].values[0][0];
      } else {
        sqlDb.run(`INSERT INTO tournament_events (tournament_id,name,code,event_type,status,order_index)
          VALUES (${Number(tournamentId)},'历史赛事项目','legacy','custom','finished',0)`);
        const idResult = sqlDb.exec('SELECT last_insert_rowid()');
        legacyId = idResult[0].values[0][0];
      }
      sqlDb.run(`UPDATE stages SET event_id=${Number(legacyId)} WHERE tournament_id=${Number(tournamentId)} AND event_id IS NULL`);
    });
  }

  // 创建默认管理员
  const result = sqlDb.exec("SELECT * FROM users WHERE role = 'admin' LIMIT 1");
  if (!result.length || !result[0].values.length) {
    const initialPassword = process.env.TENNIS_ADMIN_PASSWORD || require('crypto').randomBytes(18).toString('base64url');
    const hash = bcrypt.hashSync(initialPassword, 10);
    if (!process.env.TENNIS_ADMIN_PASSWORD && !process.env.TENNIS_DATABASE_PATH) {
      console.log('首次启动管理员密码（请妥善保存）：' + initialPassword);
    }
    sqlDb.run("INSERT INTO users (name, username, password_hash, role) VALUES (?,?,?,?)", ['钟一鸣', 'admin', hash, 'admin']);
  }

  saveDB();

  ensureColumn('tournament_events', 'results_locked', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tournament_events', 'results_locked_at', 'TEXT');
  ensureColumn('tournament_events', 'results_revision', 'INTEGER NOT NULL DEFAULT 0');
  sqlDb.run(`CREATE TABLE IF NOT EXISTS event_result_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL,
    action TEXT NOT NULL,operator_id INTEGER NOT NULL,operator_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  // Protect every existing write path, including legacy score and bracket routes.
  const lockedStage=ref=>`SELECT e.id FROM stages s JOIN tournament_events e ON e.id=s.event_id WHERE s.id=${ref} AND e.results_locked=1`;
  const guardedTables={
    matches:ref=>lockedStage(ref+'.stage_id'),
    stages:ref=>`SELECT id FROM tournament_events WHERE id=${ref}.event_id AND results_locked=1`,
    groups:ref=>lockedStage(ref+'.stage_id'),
    group_players:ref=>`SELECT e.id FROM groups g JOIN stages s ON s.id=g.stage_id JOIN tournament_events e ON e.id=s.event_id WHERE g.id=${ref}.group_id AND e.results_locked=1`,
    entries:ref=>`SELECT id FROM tournament_events WHERE id=${ref}.event_id AND results_locked=1`,
    entry_members:ref=>`SELECT ev.id FROM entries en JOIN tournament_events ev ON ev.id=en.event_id WHERE en.id=${ref}.entry_id AND ev.results_locked=1`,
    team_ties:ref=>lockedStage(ref+'.stage_id'),
    team_tie_matches:ref=>`SELECT e.id FROM team_ties t JOIN stages s ON s.id=t.stage_id JOIN tournament_events e ON e.id=s.event_id WHERE t.id=${ref}.team_tie_id AND e.results_locked=1`,
    team_members:ref=>`SELECT e.id FROM teams t JOIN tournament_events e ON e.id=t.event_id WHERE t.id=${ref}.team_id AND e.results_locked=1`,
    teams:ref=>`SELECT id FROM tournament_events WHERE id=${ref}.event_id AND results_locked=1`
  };
  for (const [table,query] of Object.entries(guardedTables)) {
    for (const action of ['INSERT','UPDATE','DELETE']) {
      const references=action==='INSERT' ? ['NEW'] : action==='DELETE' ? ['OLD'] : ['OLD','NEW'];
      sqlDb.run(`CREATE TRIGGER IF NOT EXISTS final_results_${table}_${action} BEFORE ${action} ON ${table}
        WHEN ${references.map(ref=>'EXISTS ('+query(ref)+')').join(' OR ')}
        BEGIN SELECT RAISE(ABORT,'最终成绩已确认，请管理员先解锁该项目成绩'); END`);
    }
  }
  for (const action of ['UPDATE','DELETE']) {
    sqlDb.run(`CREATE TRIGGER IF NOT EXISTS final_results_players_${action} BEFORE ${action} ON players
      WHEN ${action==='UPDATE' ? "(OLD.name IS NOT NEW.name OR OLD.gender IS NOT NEW.gender OR OLD.student_id IS NOT NEW.student_id OR OLD.college IS NOT NEW.college OR OLD.phone IS NOT NEW.phone OR OLD.seed IS NOT NEW.seed OR OLD.registration_status IS NOT NEW.registration_status) AND (" : "("}
      EXISTS (
        SELECT e.id FROM entry_members em JOIN entries en ON en.id=em.entry_id
        JOIN tournament_events e ON e.id=en.event_id WHERE em.player_id=OLD.id AND e.results_locked=1
      ) OR EXISTS (
        SELECT e.id FROM matches m JOIN stages s ON s.id=m.stage_id JOIN tournament_events e ON e.id=s.event_id
        WHERE (m.player1_id=OLD.id OR m.player2_id=OLD.id) AND e.results_locked=1
      ) OR EXISTS (
        SELECT e.id FROM team_members tm JOIN teams t ON t.id=tm.team_id JOIN tournament_events e ON e.id=t.event_id
        WHERE tm.player_id=OLD.id AND e.results_locked=1
      )
      ) BEGIN SELECT RAISE(ABORT,'该选手参与的项目最终成绩已确认，请先解锁'); END`);
  }

  sqlDb.run(`CREATE TRIGGER IF NOT EXISTS final_results_tournament_delete BEFORE DELETE ON tournaments
    WHEN EXISTS(SELECT id FROM tournament_events WHERE tournament_id=OLD.id AND results_locked=1)
    BEGIN SELECT RAISE(ABORT,'请先解锁该赛事的最终成绩'); END`);
  sqlDb.run(`CREATE TRIGGER IF NOT EXISTS final_results_event_rules BEFORE UPDATE OF scoring_config ON tournament_events
    WHEN OLD.results_locked=1 AND OLD.scoring_config IS NOT NEW.scoring_config
    BEGIN SELECT RAISE(ABORT,'请先解锁最终成绩'); END`);

  sqlDb.run(`CREATE TRIGGER IF NOT EXISTS final_results_event_delete BEFORE DELETE ON tournament_events
    WHEN OLD.results_locked=1 BEGIN SELECT RAISE(ABORT,'请先解锁最终成绩'); END`);

  saveDB();

  // 包装 API，兼容 better-sqlite3 常用语法
  db.prepare = (sql) => {
    let boundParams = [];
    
    const stmtAPI = {
      run: (...params) => {
        const p = params.length ? params : boundParams;
        db._sqlDb.run(sql, p);
        const res = db._sqlDb.exec("SELECT last_insert_rowid()");
        saveDB();
        return { 
          lastInsertRowid: res.length && res[0].values.length ? res[0].values[0][0] : null 
        };
      },
      get: (...params) => {
        const p = params.length ? params : boundParams;
        const stmt = db._sqlDb.prepare(sql);
        stmt.bind(p);
        let row = null;
        if (stmt.step()) {
          const cols = stmt.getColumnNames();
          const vals = stmt.get();
          row = {};
          cols.forEach((col, i) => row[col] = vals[i]);
        }
        stmt.free();
        return row;
      },
      all: (...params) => {
        const p = params.length ? params : boundParams;
        const results = [];
        const stmt = db._sqlDb.prepare(sql);
        stmt.bind(p);
        while (stmt.step()) {
          const cols = stmt.getColumnNames();
          const vals = stmt.get();
          const obj = {};
          cols.forEach((col, i) => obj[col] = vals[i]);
          results.push(obj);
        }
        stmt.free();
        return results;
      }
    };

    // 支持链式 .bind().run() 或直接 .run(params)
    stmtAPI.bind = (...params) => {
      boundParams = params;
      return stmtAPI;
    };

    return stmtAPI;
  };

  db.exec = (sql) => {
    db._sqlDb.run(sql);
    saveDB();
  };

  db.transaction = (fn) => {
    return (...args) => {
      const isOuter = transactionDepth === 0;
      if (isOuter) db._sqlDb.run('BEGIN IMMEDIATE');
      transactionDepth += 1;
      try {
        const result = fn(...args);
        if (isOuter) db._sqlDb.run('COMMIT');
        transactionDepth -= 1;
        if (isOuter && transactionDirty) saveDB();
        return result;
      } catch (e) {
        if (isOuter) {
          try { db._sqlDb.run('ROLLBACK'); } catch (_) {}
        }
        transactionDepth -= 1;
        if (isOuter) transactionDirty = false;
        throw e;
      }
    };
  };

  require('./utils/migrateFreshmanDraw')(db, DB_PATH);

  db.ready = true;
  console.log('数据库初始化完成');
}

// 异步初始化
init().catch(err => {
  console.error('数据库初始化失败:', err);
  process.exit(1);
});

module.exports = db;