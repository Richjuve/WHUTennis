# WHU Tennis

校园网球赛事管理系统。公开页面提供签表、小组排名、赛程、成绩和统计。办赛工作台支持单打、双打和团体报名，编排阶段、安排赛程、录入比分及确认成绩。

## 本地运行

准备 Node.js 和 npm，在仓库根目录安装依赖。

```bash
npm run install-all
```

首次验证可使用独立数据库。以下命令将数据库和自动生成的会话密钥保存在同一个临时目录。

```bash
tennis_dev_dir="$(mktemp -d)"
export TENNIS_DATABASE_PATH="$tennis_dev_dir/tennis.db"
printf '设置本地管理员密码 > '
read -rs TENNIS_ADMIN_PASSWORD
printf '\n'
export TENNIS_ADMIN_PASSWORD
npm run dev
```

访问 [本地网站](http://localhost:3000)。React 开发服务器默认监听 3000，并将 API 请求代理到 3001。空库的初始管理员用户名是 `admin`。继续使用同一数据库时，沿用库中已保存的账号和密码。

## 构建与运行

```bash
npm run build
NODE_ENV=production npm start
```

生产模式下 Express 同时提供 API 和 `client/build` 静态文件，默认监听 3001。部署时配置可持久保存的数据库目录和会话密钥，并为每个数据库文件运行一个服务进程。

| 环境变量 | 作用 |
| --- | --- |
| `PORT` | Express 监听端口，默认 `3001`。单独更改后端端口时，需同时调整开发代理。 |
| `NODE_ENV` | 设为 `production` 后由 Express 提供构建好的前端。 |
| `TENNIS_DATABASE_PATH` | 数据库文件路径，默认 `server/database.db`。父目录需存在且可写。 |
| `TENNIS_ADMIN_PASSWORD` | 库内没有管理员时使用的初始密码。未指定时生成随机密码，仅在同时使用默认数据库路径时打印。 |
| `TENNIS_SESSION_SECRET` | 会话签名密钥。未设置时读取或创建数据库同路径下的 `<数据库文件名>.session-key`。 |

## 验证

在仓库根目录运行以下命令。后端脚本各自创建临时数据库。

```bash
(set -e
 for test_file in server/tests/*.js; do
   node "$test_file"
 done)
(cd client && CI=true ./node_modules/.bin/react-scripts test --watchAll=false --runInBand)
npm run build
```

## 项目文档

| 文档 | 内容 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | AI 编程代理的开发与交付规范 |
| [系统架构](docs/ARCHITECTURE.md) | 路由、模块和新旧签表兼容 |
| [设计规范](docs/DESIGN_SYSTEM.md) | 布局、组件、样式和交互 |
| [赛事规则](docs/TOURNAMENT_RULES.md) | 计分、排名、签表和晋级 |
| [数据库](docs/DATABASE.md) | 表关系、约束、迁移和存储 |
| [更新记录](CHANGELOG.md) | 未发布变更及发布记录 |
