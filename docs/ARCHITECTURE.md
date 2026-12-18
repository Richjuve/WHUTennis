# 系统架构

React 18、React Router 和 React Bootstrap 构成前端。开发时前端通过代理访问 Express API，生产模式由 Express 同源提供静态文件和 API。服务启动时先加载 sql.js 数据库并执行迁移，再监听端口。

## 页面入口

| 路由 | 模块与职责 |
| --- | --- |
| `/` | `Home` 浏览与筛选赛事。 |
| `/login` | `Login` 与 `AuthContext` 处理工作人员会话。 |
| `/tournament/:id` | `TournamentDetail` 组织公开签表、赛程、成绩和统计。 |
| `/admin/workbench/:tournamentId` | `AdminDashboard` 提供后台外壳。管理员经 `TournamentBuilder` 进入报名、阶段、排赛和成绩视图，其他工作人员进入 `ResultsWorkbench`。 |
| `/admin/profiles`、`/admin/settings`、`/admin/users` | 管理员维护档案、赛事和工作人员账号。 |

工作台用 URL 查询参数和现有工作台 hooks 处理视图及赛事选择。改导航时验证直接访问、刷新、前进后退、赛事切换和旧链接重定向。阶段选择按赛事和项目隔离，避免跨项目复用已选阶段或赛事数据。

## 服务边界

| 模块 | 职责 |
| --- | --- |
| [server/server.js](../server/server.js) | 注册 API、提供生产前端、等待数据库就绪。 |
| `auth`、`tournaments`、`events` | 工作人员会话、赛事和项目、最终成绩确认与解锁。 |
| `profiles`、`players`、`entries`、`teams` | 跨届档案、本届登记、项目报名单位和院系队伍。 |
| `stages`、`matches`、`teamTies` | 阶段配置、旧版选手对阵及晋级、团体对抗与子场。 |
| `draws`、`drawRules` | 新版报名单位签表、比分校验、小组排名和确认晋级。 |
| `schedule`、`statistics`、`finalResults` | 排赛、统计和最终成绩汇总。 |
| [server/db.js](../server/db.js) | 迁移、SQL 调用封装、事务和文件持久化。 |

前端根据角色展示操作。接口写入以各路由鉴权、资源归属检查和数据库锁定约束为准。修改权限时，分别从公开入口及相关角色验证读写行为。

## 签表兼容边界

- 赛事包含项目，项目下有阶段。新版阶段通过报名单位生成对阵，以 `entries.id` 连接双方和胜方。公开详情与编排页都使用 `EntryDraw`，由 `/api/draws` 提供数据和操作。
- 历史阶段继续使用 `players.id`、`group_players` 和旧版对阵字段。公开详情由 `GroupStandings` 或 `KnockoutBracket` 展示，后台由 `StageEditor` 的兼容分支处理。启动迁移会将未关联项目的历史阶段归入 `code='legacy'` 的项目。
- 前端以 `stage.draw_version` 选择签表分支。公共比分、对阵、分组矩阵由 `MatchPresentation` 共享。兼容分支里的普通项目名单可以从当前项目报名映射到登记选手，新版签表始终以报名单位 ID 运转。
