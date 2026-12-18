# WHU Tennis 2.0 – 第一批架构改造

本次修改基于上传的原始项目，采用增量方式扩展，保留旧版 `tournaments / players / stages / matches` 字段和旧 API。

## 本批已实现

### 赛事与项目
- `tournaments` 增加 `season_year`、`tournament_type`。
- 新增 `tournament_events`，支持男单、女单、男女不限双打、团体赛和 custom。
- 新增 `/api/events/by-tournament/:tournamentId`、创建、更新、删除接口。
- 旧赛事中尚未关联 Event 的阶段会归入“历史赛事项目”，避免旧阶段在新版赛事详情中消失。

### 参赛单位
- 新增 `entries`、`entry_members`。
- 支持个人和固定双打组合创建。
- 新增双打组合成员管理员调整接口，并写入 `entry_change_logs`。
- 新增 `/api/entries/by-event/:eventId` 和成员变更历史接口。

### 院系队伍与团体对抗
- 新增 `teams`、`team_members`。
- 新增 `team_ties`、`team_tie_matches`。
- 每次团体对抗预建男单、女单、混双三个子比赛。
- 管理员逐场选择队员；同一队员可参加多个单项。
- 混双校验每队一男一女。
- 管理员可以决定是否打满三场。
- 团体结果按三场子比赛胜场汇总。

### 赛制与晋级
- `stages` 增加 `event_id`、`stage_mode`、`scoring_config`。
- `matches` 增加参赛 Entry 引用、胜方 Entry、赛制快照和比赛类型字段。
- 支持赛事 / Event / Stage / Match 赛制配置继承。
- 支持独立抢七配置（`format: match_tiebreak`），比分录入和后端校验。
- 增加管理员单场赛制覆盖接口。
- 增加管理员显式手动晋级接口 `/api/matches/:id/advance` 和 `advancement_logs`。
- 比分提交不会自动更新下一轮。

### 前端
- 首页采用紫色专业风格、迎新赛 / 校赛入口、年份 / 类型 / 状态筛选和搜索。
- 管理后台可为年度赛事添加 Event。
- 阶段编排可选择 Event，并配置基础阶段赛制。
- 赛事详情增加 Event 切换。
- ScoreModal 可读取单场赛制快照，并录入独立抢七比分。

## 新增 API 路由

- `/api/events`
- `/api/entries`
- `/api/teams`
- `/api/team-ties`

详细接口以 `server/routes/*.js` 为准。

## 本批未完成 / 需要下一批继续

1. Event 级赛制配置编辑 UI。
2. Entry（个人 / 双打组合）报名、种子、分组、淘汰赛完整 UI。
3. 团体赛管理 UI：队伍维护、团体对阵创建、逐场选人、是否打满三场、团体比分展示。
4. KnockoutBracket 中的晋级确认操作 UI（后端接口已提供）。
5. 五盘三胜、决胜盘超级抢七、盘末抢七的输入校验和可视化细节完善。
6. 小组赛统计对独立抢七比赛的排名口径需要确定后再实现。
7. 现有旧版 ScoreModal、GroupStandings、KnockoutBracket 的完整集成测试。
8. 完整 React build 和 Railway 部署验证。

## 兼容性说明

- 旧 `players` 仍按 tournament_id 管理。
- 旧 `matches.player1_id / player2_id` 继续保留。
- 新项目可以使用 `entries` / `entry_members`。
- 旧阶段通过 custom 类型的“历史赛事项目”承载。
- 这是一批开发代码，不代表已部署线上。

## 验证情况

- Node.js server 文件通过 `node --check` 语法检查。
- 新增 SQL DDL 已用 SQLite 语法执行检查。
- 当前上传包未包含 `node_modules`，因此尚未运行 `npm run build`。
