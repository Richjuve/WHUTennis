// players remains the tournament registration snapshot so existing draw references stay valid.
module.exports = function profileSchema(sql, operatorId) {
  sql.create_function('profile_operator', operatorId);
  const columns=sql.exec('PRAGMA table_info(players)')[0].values.map(row=>row[1]);
  if (!columns.includes('profile_id')) sql.run('ALTER TABLE players ADD COLUMN profile_id INTEGER');
  if (!columns.includes('registration_status')) sql.run("ALTER TABLE players ADD COLUMN registration_status TEXT NOT NULL DEFAULT 'active'");
  sql.run(`
    CREATE TABLE IF NOT EXISTS player_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,gender TEXT,student_id TEXT,
      college TEXT,phone TEXT,status TEXT NOT NULL DEFAULT 'active',merged_into INTEGER,
      revision INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS profile_student ON player_profiles(student_id);
    CREATE TABLE IF NOT EXISTS player_profile_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,profile_id INTEGER NOT NULL,registration_id INTEGER,tournament_id INTEGER,
      action TEXT NOT NULL,operator_id INTEGER,before_data TEXT,after_data TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    DROP TRIGGER IF EXISTS final_results_players_UPDATE;
  `);
  const normalizeGender=value=>({male:'男',m:'男',female:'女',f:'女'}[String(value || '').trim().toLowerCase()] || String(value || '').trim());
  const genderSql=ref=>`CASE LOWER(TRIM(COALESCE(${ref},''))) WHEN 'male' THEN '男' WHEN 'm' THEN '男' WHEN 'female' THEN '女' WHEN 'f' THEN '女' ELSE NULLIF(TRIM(${ref}),'') END`;
  const query=(text,...params)=>{
    const stmt=sql.prepare(text);
    try {stmt.bind(params);const rows=[];while(stmt.step()) rows.push(stmt.getAsObject());return rows;}
    finally {stmt.free();}
  };
  sql.run('BEGIN');
  try {
    for (const player of query('SELECT * FROM players WHERE profile_id IS NULL AND tournament_id IN (SELECT id FROM tournaments) ORDER BY id')) {
      const sid=String(player.student_id || '').trim();
      // Historic identity conflicts remain separate and can be reviewed in the profile screen.
      const candidates=sid ? query(`SELECT * FROM player_profiles WHERE student_id=? AND name=? AND COALESCE(${genderSql('gender')},'')=?
        AND merged_into IS NULL AND id NOT IN (SELECT profile_id FROM players WHERE tournament_id=? AND profile_id IS NOT NULL)`,
        sid,player.name,normalizeGender(player.gender),player.tournament_id) : [];
      let id=candidates.length===1 ? candidates[0].id : null;
      if (!id) {
        sql.run('INSERT INTO player_profiles(name,gender,student_id,college,phone) VALUES(?,?,?,?,?)',
          [player.name,normalizeGender(player.gender) || null,sid || null,player.college,player.phone]);
        id=query('SELECT last_insert_rowid() AS id')[0].id;
      }
      sql.run('UPDATE players SET profile_id=? WHERE id=?',[id,player.id]);
    }
    sql.run('COMMIT');
  } catch(error) {sql.run('ROLLBACK');throw error;}

  const snapshot=ref=>`json_object('name',${ref}.name,'gender',${ref}.gender,'student_id',${ref}.student_id,
    'college',${ref}.college,'phone',${ref}.phone)`;
  sql.run(`
    CREATE UNIQUE INDEX IF NOT EXISTS tournament_profile ON players(tournament_id,profile_id);
    CREATE TRIGGER IF NOT EXISTS profile_registration_validate BEFORE INSERT ON players
    BEGIN
      SELECT CASE WHEN NOT EXISTS(SELECT id FROM tournaments WHERE id=NEW.tournament_id)
        THEN RAISE(ABORT,'赛事不存在') END;
      SELECT CASE WHEN NEW.profile_id IS NOT NULL AND NOT EXISTS(
        SELECT id FROM player_profiles WHERE id=NEW.profile_id AND status='active' AND merged_into IS NULL
      ) THEN RAISE(ABORT,'选手档案已停用或不存在') END;
      SELECT CASE WHEN NEW.profile_id IS NULL AND TRIM(COALESCE(NEW.student_id,''))<>'' AND (
        (SELECT COUNT(*) FROM player_profiles WHERE student_id=TRIM(NEW.student_id) AND merged_into IS NULL)>1
        OR EXISTS(SELECT id FROM player_profiles WHERE student_id=TRIM(NEW.student_id) AND merged_into IS NULL
          AND (name<>TRIM(NEW.name) OR (COALESCE(gender,'')<>'' AND COALESCE(NEW.gender,'')<>'' AND ${genderSql('gender')} IS NOT ${genderSql('NEW.gender')})))
      ) THEN RAISE(ABORT,'学号对应的跨赛事档案存在身份冲突，请到选手档案核对或合并') END;
      SELECT CASE WHEN NEW.profile_id IS NULL AND EXISTS(
        SELECT id FROM player_profiles WHERE student_id=TRIM(NEW.student_id) AND merged_into IS NULL AND status<>'active'
      ) THEN RAISE(ABORT,'该选手档案已停用，请先恢复') END;
      SELECT CASE WHEN NEW.profile_id IS NULL AND TRIM(COALESCE(NEW.student_id,''))<>'' AND EXISTS(
        SELECT p.id FROM players p JOIN player_profiles pr ON pr.id=p.profile_id
        WHERE p.tournament_id=NEW.tournament_id AND pr.student_id=TRIM(NEW.student_id)
      ) THEN RAISE(ABORT,'该选手已在本届赛事登记，请使用现有报名记录') END;
    END;
    CREATE TRIGGER IF NOT EXISTS profile_registration_link AFTER INSERT ON players
    BEGIN
      INSERT INTO player_profiles(name,gender,student_id,college,phone)
      SELECT TRIM(NEW.name),${genderSql('NEW.gender')},NULLIF(TRIM(NEW.student_id),''),NEW.college,NEW.phone
      WHERE NEW.profile_id IS NULL AND (
        TRIM(COALESCE(NEW.student_id,''))='' OR NOT EXISTS(
          SELECT id FROM player_profiles WHERE student_id=TRIM(NEW.student_id) AND merged_into IS NULL));
      UPDATE players SET profile_id=COALESCE(NEW.profile_id,(
        SELECT id FROM player_profiles WHERE merged_into IS NULL AND (
          (TRIM(COALESCE(NEW.student_id,''))<>'' AND student_id=TRIM(NEW.student_id)) OR
          (TRIM(COALESCE(NEW.student_id,''))='' AND id=last_insert_rowid())
        ) ORDER BY id DESC LIMIT 1)) WHERE id=NEW.id;
      INSERT INTO player_profile_logs(profile_id,registration_id,tournament_id,action,operator_id,after_data)
      SELECT profile_id,id,tournament_id,'register',profile_operator(),${snapshot('players')}
        FROM players WHERE id=NEW.id;
    END;
    DROP TRIGGER IF EXISTS profile_registration_audit;
    CREATE TRIGGER profile_registration_audit AFTER UPDATE ON players
    WHEN OLD.name IS NOT NEW.name OR OLD.gender IS NOT NEW.gender OR OLD.student_id IS NOT NEW.student_id
      OR OLD.college IS NOT NEW.college OR OLD.phone IS NOT NEW.phone OR OLD.registration_status IS NOT NEW.registration_status
    BEGIN
      INSERT INTO player_profile_logs(profile_id,registration_id,tournament_id,action,operator_id,before_data,after_data)
      VALUES(NEW.profile_id,NEW.id,NEW.tournament_id,CASE WHEN OLD.registration_status IS NOT NEW.registration_status THEN NEW.registration_status ELSE 'registration_update' END,profile_operator(),
        ${snapshot('OLD')},${snapshot('NEW')});
    END;
    CREATE TRIGGER IF NOT EXISTS profile_registration_removed AFTER DELETE ON players
    BEGIN
      INSERT INTO player_profile_logs(profile_id,registration_id,tournament_id,action,operator_id,before_data)
      VALUES(OLD.profile_id,OLD.id,OLD.tournament_id,'remove_registration',profile_operator(),${snapshot('OLD')});
    END;
    CREATE TRIGGER IF NOT EXISTS profile_create_audit AFTER INSERT ON player_profiles
    BEGIN
      INSERT INTO player_profile_logs(profile_id,action,operator_id,after_data)
      VALUES(NEW.id,'create',profile_operator(),${snapshot('NEW')});
    END;
    CREATE TRIGGER IF NOT EXISTS profile_edit_audit AFTER UPDATE ON player_profiles
    BEGIN
      INSERT INTO player_profile_logs(profile_id,action,operator_id,before_data,after_data)
      VALUES(NEW.id,CASE WHEN NEW.merged_into IS NOT NULL THEN 'merge' WHEN OLD.status<>NEW.status THEN NEW.status ELSE 'update' END,
        profile_operator(),${snapshot('OLD')},${snapshot('NEW')});
    END;
  `);
};
