<h1 align="center">OpenCode-Mem</h1>

<p align="center">
  <strong>跨平台 AI 编程助手持久化记忆系统</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL%203.0-blue.svg" alt="License"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/version-1.0.0-green.svg" alt="Version"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg" alt="Node"></a>
</p>

<p align="center">
  基于 <a href="https://github.com/thedotmack/claude-mem">claude-mem</a> 改造，<strong>新增 OpenCode 平台适配</strong>，支持 Claude Code、Cursor 和 OpenCode 三大 AI 编程平台。
</p>

---

## 这是什么？

OpenCode-Mem 是一个 AI 编程助手的**持久化记忆插件**。它能自动捕获你和 AI 的协作过程（工具调用、文件编辑、命令执行等），用 AI 压缩后存入数据库，在下次开启新会话时自动注入相关上下文——让 AI **记住你之前做了什么**。

### 支持平台

| 平台 | 适配器 | 状态 |
|------|--------|------|
| [Claude Code](https://claude.com/claude-code) | `claude-code` | 完整支持 |
| [Cursor](https://cursor.com) | `cursor` | 完整支持 |
| [OpenCode](https://opencode.ai) | `opencode` | **新增支持** |
| 其他平台 | `raw` (fallback) | 基础支持 |

---

## 相比原版 claude-mem 的改动

### 新增 OpenCode 适配器

**`src/cli/adapters/opencode.ts`** — CLI 层适配器

将 OpenCode 的字段格式统一映射到内部标准接口：

```
OpenCode 字段                →  标准化字段
directory / worktree         →  cwd
sessionId / id               →  sessionId
tool / args / result         →  toolName / toolInput / toolResponse
content / message            →  prompt
filePath + 无 tool           →  write_file (文件编辑自动识别)
```

**`src/cli/adapters/index.ts`** — 注册 `opencode` 平台

**`src/cli/handlers/session-init.ts`** — OpenCode 跳过 SDK agent 初始化（与 Cursor 相同策略）

### 新增 OpenCode 桥接插件

**`opencode/claude-mem-opencode.ts`** — OpenCode 原生插件

因为 OpenCode 采用进程内 JS 模块插件机制（不是 CLI 命令调用），所以需要一个桥接插件将 OpenCode 事件转发到 claude-mem Worker API。

事件映射：

| OpenCode 事件 | Worker API |
|---|---|
| `session.created` | 追踪 session ID |
| `message.updated` (用户消息) | `POST /api/sessions/init` |
| `tool.execute.after` | `POST /api/sessions/observations` |
| `file.edited` | `POST /api/sessions/observations` |
| `session.idle` | `POST /api/sessions/summarize` + `complete` |
| `experimental.session.compacting` | `GET /api/context/inject` (注入记忆) |

---

## 快速开始

### Claude Code 用户

```bash
/plugin marketplace add thedotmack/claude-mem
/plugin install claude-mem
```

重启 Claude Code，历史上下文将自动注入新会话。

### Cursor 用户

```bash
npm run cursor:install
```

### OpenCode 用户

将桥接插件复制到 OpenCode 插件目录：

```bash
# 全局安装
cp opencode/claude-mem-opencode.ts ~/.config/opencode/plugins/

# 或项目级安装
cp opencode/claude-mem-opencode.ts .opencode/plugins/
```

确保 Worker 服务在运行：

```bash
npm run worker:start
```

OpenCode 启动时会自动加载插件，开始记录会话记忆。

---

## 核心功能

- **持久化记忆** — 上下文跨会话保留
- **AI 压缩** — 用 Claude Agent SDK 智能压缩观察内容
- **渐进式披露** — 分层记忆检索，节约 token
- **语义搜索** — SQLite FTS5 + Chroma 向量数据库混合搜索
- **Web 查看器** — http://localhost:37777 实时查看记忆流
- **隐私控制** — `<private>` 标签排除敏感内容
- **多平台** — 一套记忆，Claude Code / Cursor / OpenCode 通用

---

## 工作原理

### 5 阶段生命周期

```
SessionStart → UserPromptSubmit → PostToolUse → Stop → SessionEnd
```

### 数据流

```
IDE 事件 → 适配器标准化 → Handler 处理 → Worker API → AI 压缩 → SQLite + Chroma
                                                                       ↓
下一会话 ← 上下文注入 ← GET /api/context/inject ←───────────── 数据库查询
```

### 适配器架构

```typescript
interface PlatformAdapter {
  normalizeInput(raw: unknown): NormalizedHookInput;   // IDE 输入 → 统一格式
  formatOutput(result: HookResult): unknown;           // 结果 → IDE 期望格式
}
```

所有业务逻辑在 Handler 层，与具体 IDE 无关。新增平台只需实现 `PlatformAdapter` 接口。

---

## 配置

设置文件：`~/.claude-mem/settings.json`（首次运行自动创建）

常用命令：

```bash
npm run worker:start     # 启动 Worker 服务
npm run worker:stop      # 停止
npm run worker:restart   # 重启
npm run worker:status    # 查看状态
npm run build            # 构建项目
npm run build-and-sync   # 构建 + 同步 + 重启
```

---

## 系统要求

- **Node.js** >= 18.0.0
- **Bun** >= 1.0.0（自动安装）
- **uv**（Python 包管理器，Chroma 需要，自动安装）

---

## 项目结构

```
src/
├── cli/
│   ├── adapters/          # 平台适配器（claude-code, cursor, opencode, raw）
│   ├── handlers/          # 事件处理器（context, session-init, observation...）
│   └── hook-command.ts    # Hook 入口
├── services/
│   ├── worker/            # Worker 业务逻辑
│   ├── sqlite/            # 数据库层
│   ├── sync/              # Chroma 同步
│   └── worker-service.ts  # Worker 主入口
└── ui/viewer/             # React 查看器

opencode/
└── claude-mem-opencode.ts # OpenCode 桥接插件

plugin/                    # 构建产物
cursor-hooks/              # Cursor 集成文档
```

---

## 致谢

本项目基于 [claude-mem](https://github.com/thedotmack/claude-mem)（作者：Alex Newman [@thedotmack](https://github.com/thedotmack)）改造。原项目采用 AGPL-3.0 许可证，本项目遵循相同许可。

---

## License

**GNU Affero General Public License v3.0** (AGPL-3.0)

See [LICENSE](LICENSE) for details.
