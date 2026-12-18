# 数据库结构与维护

SQLite 通过 sql.js 加载到进程内存，默认文件为 `server/database.db`。启动结构和增量迁移定义在 [db.js](../server/db.js) 与 [profileSchema.js](../server/utils/profileSchema.js)。下表中的关联包含逻辑引用，具体外键和约束以建表代码为准。

| 表 | 记录与关系 |
| --- | --- |
| `users` | 工作人员账号、角色、唯一用户名及密码哈希。 |
| `tournaments` | 一届赛事及其默认赛制、状态与比赛编号计数器。 |
| `tournament_events` | 赛事下的比赛项目，通过 `tournament_id` 归属赛事，保存项目赛制及成绩锁状态。 |
| `player_profiles`、`player_profile_logs` | 跨赛事档案、合并指向及档案和本届登记的变更记录。 |
| `players` | 本届登记快照，通过 `tournament_id` 归属赛事，`profile_id` 关联跨届档案。历史对阵引用本表。 |
| `entries`、`entry_members`、`entry_change_logs` | 项目报名单位、成员和换人记录。个人或双打单位通过成员表连到 `players`，团体单位通过 `entries.team_id` 连到队伍。 |
| `teams`、`team_members` | 队伍及其本届登记成员。队伍关联赛事和适用的团体项目。 |
| `stages`、`groups`、`group_players` | 项目阶段及小组。旧版小组名单和名次存于 `group_players`，新版通过分组对阵推导名单和排名。 |
| `matches` | 阶段对阵，可关联小组。保存参赛方、胜方、比分、状态、赛制快照和前序对阵。 |
| `team_ties`、`team_tie_matches` | 历史兼容的团体对抗及三个子场。子场通过 `match_id` 关联比赛，并记录出场登记选手。 |
| `match_schedule` | 每场至多一条排赛记录，使用 `match_id` 作为主键，保存时段、场地和公开状态。 |
| `advancement_logs`、`event_result_logs` | 晋级来源、目标及操作者，以及项目最终成绩确认与解锁记录。 |

## 关键约束

- `players(tournament_id, profile_id)` 有唯一索引。同一档案在同一赛事只有一条关联登记，历史成绩引用登记 ID。学号有查询索引，迁移时对存在身份歧义的旧数据保留独立档案。
- `entry_members` 和 `team_members` 对各自的参赛单位与登记选手组合去重。关联队伍的报名单位在同一项目内唯一。
- `matches.player1_id`、`player2_id`、`winner_id` 指向登记选手。对应的 `*_entry_id` 指向报名单位。淘汰赛 `player1_source_match_id` 与 `player2_source_match_id` 指向前序比赛，`stages.qualified_from` 指向来源阶段。
- `matches.id` 是内部主键。`match_number` 是赛事内展示编号，启动迁移补齐旧数据，新场次由触发器分配。删除对阵后不重排现有编号。
- 最终成绩锁由项目字段和数据库触发器保护。删除和清理前沿实际路由核对相关表、引用和审计记录。部分引用由应用层维护，修改时应明确检查归属及清理顺序。

## 迁移、事务与备份

- 结构迁移随服务启动执行。采用可重复执行的增量迁移，验证空库、旧库和迁移后重启。保留赛事、选手、对阵 ID 和历史比分。仓库内面向特定历史数据的修复脚本及带标记的启动迁移，仅适用于相应历史档案。
- 多表写入使用 `db.transaction(() => { ... })()`。回调必须同步执行。事务内写入延迟到外层提交后导出，回滚后不导出未提交更改。
- 同一数据库文件只由一个服务进程写入。升级前停止写入并备份数据库，使用副本演练迁移。需要在恢复时保留既有会话的部署，应同时妥善保存对应的会话密钥。
- 开发时使用 `TENNIS_DATABASE_PATH` 指向隔离文件。数据库、备份、学号、联系方式及密钥不得进入版本控制或测试样本。
