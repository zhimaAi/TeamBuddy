---
name: teambuddy-im-bot-cli
description: 实现 IM Bot 与本地 CLI 的双向通讯能力。当远程通道（微信 / 企业微信 / 飞书 / 钉钉）收到用户消息时，由 TeamBuddy 本地服务先做确定性指令识别与自然语言意图判断，命中本地快路径时直接返回；未命中时由本 Skill 通过本地环回 HTTP 接口代为操作 TeamBuddy 客户端（查看我的工作 / 项目 / 流水线 / 专家团 / CLI / 模型 / Vibe 工具、创建任务、启动、下一步、切换执行方式等），并把结果回传到当前通道。
---

# IM Bot CLI（teambuddy-im-bot-cli）

本 Skill 是远程通道兜底链路的「代为操作本地客户端」能力。TeamBuddy 本地服务已经实现了确定性指令与自然语言意图的快路径；本 Skill 仅在 Go 端没有命中且 CLI 兜底被触发时使用，用来通过本地环回 HTTP 接口操作 TeamBuddy 客户端。

## 〇、支持的通道

本 Skill 与具体通道无关，结果回传通过请求体的 `channel_type` 决定目标通道。本期支持：

| channel_type | 通道       | 备注                                       |
| ------------ | -------- | ---------------------------------------- |
| `wechat`     | 微信       | 现状，扫码登录 + iLink HTTP 长轮询                  |
| `wecom`      | 企业微信     | `gorilla/websocket` 订阅 aibot_* 协议        |
| `feishu`     | 飞书       | `larkws` 长连接（计划 P3 实接）                   |
| `dingtalk`   | 钉钉       | Stream 模式（计划 P3 实接）                      |
| `qq`         | QQ       | 预留扩展点，本期不实接                              |
| `app`        | 客户端内通道   | 预留扩展点，本期不实接                              |

**省略 `channel_type` 等同于 `wechat`**：旧 Skill 客户端与旧调用方行为不变，兼容性铁律。

## 一、整体流程

```
远程通道消息（channel_type: wechat | wecom | feishu | dingtalk）
  │
  ├── ① Go 确定性指令：/tt /pro /clis /clim /pls /egs /vcl /ti /ct /n /swm /swr /swcli /task /help /exit /c /r /d ...
  │        ↓ 命中即处理，同步返回，不创建任务、不拉起 CLI
  │
  ├── ② Go 自然语言意图：现有 13 条 + 本次扩展（我的工作 / 项目 / 流水线 / 专家团 / CLI / Vibe 工具）
  │        ↓ 命中即处理
  │
  └── ③ Go 未命中 → dispatchToCLI 创建兜底任务 → CLI 加载 teambuddy-im-bot-cli Skill
            ↓ 技能理解自然语言 → 调用 /api/local/cli-skill/* → chat-reply 回传到原通道
```

**为什么必须有共享服务层**：① 和 ③ 实现的是同一批功能。若 Go 内联一套逻辑、Skill 接口再写一套，两处必然漂移（这正是历史上 `SKILL.md` 写满虚构接口的成因）。本版本抽出了唯一业务层 `SkillSurface`，Go 指令处理与 Skill HTTP 接口都调用它。

**通道无关的请求/响应**：所有 `/api/local/cli-skill/*` 请求在 body 中新增可选 `channel_type` 字段，决定结果投递到哪个通道的 outbox；省略时默认 `wechat`，与旧客户端完全兼容。

## 二、连接方式

本 Skill 调用的是本机 TeamBuddy 环回服务，**不需要任何 API Token**：

1. 读取运行时地址。存在 `~/.teambuddy.mlink`、`~/.teambuddy/data/base.db`、`~/.teambuddy/data/goteams.db` 或 `~/.teambuddy/.teambuddy-root` 时读 `~/.teambuddy/runtime/runtime.json`；否则存在 `~/.goteams` 或 `~/.goteams.mlink` 时读 `~/.goteams/runtime/runtime.json`；否则读新路径。只读 HOME 默认数据根里的这一份，不跟随工作空间指针。仅有 `runtime.json` 不视为新方案已生效。
2. 地址必须是 `127.0.0.1:<port>`、`[::1]:<port>` 或等价 loopback；不是 loopback 时立即停止。
3. 基础地址为 `http://<address>`。每个请求都携带固定协议标记：`X-GoTeams-Skill-Client: teambuddy-v1`。
4. 按当前会话语言发送 `X-GoTeams-Lang: zh-CN` 或 `X-GoTeams-Lang: en-US`；无法判断时省略，由 TeamBuddy 使用默认语言。
5. **不带 `Origin` 头**（后端 `requireTaskSkillCaller()` 会拦截任何带 `Origin` 的请求）。
6. 不查找、不读取、不传递 TeamBuddy 的 API Token、浏览器 Cookie 或云端 JWT。

后端启动时随机监听 loopback 端口（受 `GOTEAMS_LISTEN_ADDR` 影响，默认 `127.0.0.1:18900`），端口写入当前方案默认数据根的 `runtime/runtime.json`。新旧根或新旧指针同时存在时用 `~/.teambuddy`；仅有旧目录或旧指针时用 `~/.goteams`。即使采用默认端口，也必须从该文件读取实际监听地址，避免环境变更后接口请求被拒。

Windows 优先使用 PowerShell `Invoke-RestMethod`；macOS/Linux 可使用 `curl`。发送 JSON 时设置 `Content-Type: application/json`，使用工具提供的 JSON 序列化能力。访问 loopback 时不走 HTTP 代理：PowerShell 先执行 `[System.Net.WebRequest]::DefaultWebProxy = $null`，curl 加上 `--noproxy '*'`。

## 三、命名空间与鉴权（重要）

所有接口统一挂在 `/api/local/cli-skill/` 路径下。后端通过 `requireTaskSkillCaller()` 中间件（`server.go`）豁免 API Token 校验，只要求：

- 来源 IP 是 loopback（`127.0.0.1`、`::1` 等）；
- 请求头带 `X-GoTeams-Skill-Client: teambuddy-v1`；
- **不**带 `Origin` 头（浏览器发起的跨站请求一律 403）。

**不读取、不传递任何 Token**。这不是本次新开的口子，而是既有设计（计划 §5.7）。

**路径必须是单前缀**：所有接口的真实路径是 `/api/local/cli-skill/<endpoint>`。注册侧只在 `/api/local` 路由组下挂一次 `/cli-skill` 前缀（`server.go` 的 `RegisterCLISkillRoutes(local.Group("/cli-skill", requireTaskSkillCaller()))`），**不存在** `/api/local/cli-skill/cli-skill/...` 这类双前缀形态。仍按双前缀拼接的旧 Skill 客户端必须同步改为单前缀，否则一律 404。

## 四、引用语义：必须用友好 ID（小数字）

**所有参数值必须使用友好 ID**（小数字），禁止让用户在命令里输入 uuid。

| 实体 | 命令中使用的友好 ID | 服务端解析 |
|------|---------------------|------------|
| 任务 | `short_id`（`@1`、`-id=1`） | `taskByShortID` → uuid；未命中则按任务列表序号（按 `short_id ASC`）反查 |
| 项目 | 列表序号（1-based） | 全查 `gt_projects ORDER BY created_at, rowid LIMIT 1 OFFSET N-1` |
| 流水线 | 列表序号 | `pipeline.Service.List` 输出（本地 + 云端缓存段）取第 N 项 |
| 专家团 | 列表序号 | `expertgroup.Service.List` 输出（本地 + 云端缓存段）取第 N 项 |
| CLI | 列表序号 | `executor.GetCLIDiscovery(ctx)` 的探测结果，再按 `cli_type` 升序稳定排序后取第 N 项 |
| 模型 | 列表序号 | 由 `-cid=` 解析出 cli_type，再按模型顺序取第 N 项；也可只给 `-mid=`（CLI 沿任务当前 `execution_tool`，取 `executor.GetCLIModels`） |
| Vibe 工具 | 列表序号 | `taskruntime.VibeCodingTools()` 固定顺序取第 N 项 |
| 我的工作 | 列表序号 | R1 输出顺序取第 N 项 |

**序号稳定性**：项目、流水线（本地段）、专家团（本地段）按 `created_at, rowid ASC`，新条目追加在末尾，已有序号不变；云端段按首次同步顺序，UUID 由 `sourceKey + cloudID` 确定性生成。云端段新增时，已有条目序号**会**整体 +1（用户按最新一次列表输出操作即可）。

**任务为什么沿用 short_id 而不是列表序号**：现有 `/task` 与 `@1` 都按 `short_id ASC` 展示，short_id 本来就是稳定友好 ID；新建任务不会让其他任务序号后移。

**不缓存、不持久化**：每次命令独立全量查询 + 排序取第 N 项；无跨轮状态。

**解析失败即硬失败**：序号越界、列表为空、指向对象不存在 → 明确错误，**不取最近项、不默认补全**（计划 §5.5）。

## 五、接口清单

### 5.1 查看类（R1~R9）

所有 `lookup/*` 返回统一结构 `{"items":[{"index":1,...}], "total":N}`，`index` 即后续命令中使用的友好 ID；同时回显真实标识（short_id / cli_type / 模型名）便于核对。

| # | 接口 | 说明 |
|---|------|------|
| R1 | `GET /cli-skill/lookup/team-work` | 我的工作（云端，序号 + type + id + 标题 + 是否已建本地任务） |
| R2 | `GET /cli-skill/lookup/projects` | 本地项目（序号 + 名称 + 目录） |
| R3 | `GET /cli-skill/lookup/pipelines` | 流水线（本地 + 云端缓存，序号 + 名称 + 步骤数） |
| R4 | `GET /cli-skill/lookup/expert-groups` | 专家团（本地 + 云端缓存，序号 + 名称 + 是否 ready） |
| R5 | `GET /cli-skill/lookup/clis` | 已安装 CLI（序号 + cli_type + 名称 + 是否安装 + 模型数） |
| R6 | `GET /cli-skill/lookup/models?cli=<N>` | 指定 CLI 序号的模型列表（序号 + 模型名） |
| R7 | `GET /cli-skill/lookup/vibe-tools` | Vibe Coding 工具（序号 + 工具 + ready / installed） |
| R8 | `GET /cli-skill/lookup/tasks?status=&source_type=` | 任务列表（序号 + short_id + 标题 + 状态 + 执行方式） |
| R9 | `GET /cli-skill/lookup/tasks/:uuid` | 任务详情（`:uuid` 占位是友好 ID） |

**列表输出格式**（与微信通道 `/pro` / `/pls` 一致）：

```
1  GoTeams 客户端
2  缓存管理平台
```

**R9 详情返回**：任务 ID（short_id + uuid）、标题、所属项目（名 + 序号）、流水线（名 + 序号）、关联项目（名 + 序号）、关联目录、工作目录、任务状态、执行方式、CLI、模型、当前步骤。

> 详情中的关联对象同时给出**名称 + 友好序号**（由服务端反查列表位置填充），避免用户再去看 uuid。

### 5.2 写类（W1~W9）

所有写接口的路径参数 `:uuid` 实际承载的是**友好 ID**（任务 short_id 或任务列表序号）。

| # | 接口 | 说明 |
|---|------|------|
| W1 | `POST /cli-skill/tasks` | 创建任务（本地或团队导入） |
| W2 | `POST /cli-skill/tasks/from-template` | 参考已有任务配置创建团队工作 |
| W3 | `POST /cli-skill/tasks/:uuid/start` | 启动任务运行 |
| W4 | `POST /cli-skill/tasks/:uuid/next` | 进入下一步；末步时返回「已经是最后一步了」，不自动完成任务 |
| W5 | `PUT /cli-skill/tasks/:uuid/execution-mode` | 切换模型 / CLI / 执行方式 |
| W6 | `POST /cli-skill/tasks/:uuid/complete` | W4 的同义别名（同一个 handler，末步同样不改任务状态） |
| W7 | `POST /cli-skill/tasks/:uuid/cancel` | 取消执行（stop sessions + status=blocked），body 可选 `{"force": true}` |
| W8 | `POST /cli-skill/tasks/:uuid/resume` | 恢复执行（status 改回 active），body 可选 `{"force": true}` |
| W9 | `POST /cli-skill/tasks/:uuid/done` | 标记完成（status=done），body 可选 `{"force": true}` |

W6 与 W4 完全同源（注册时复用同一个 handler），只为兼容按 REST 直觉调用 `/complete` 的客户端；两者返回体一致，不会各自漂移。

W7~W9 与微信 `/c /r /d -f` 共用同一份 `SkillSurface` 业务核心（`WechatCancelTask` / `WechatResumeTask` / `WechatCompleteTask`），让 CLI Skill 兜底具备自然语言批量操作任务状态的能力；路径上 W9 用 `/done`（不是 `/complete`）以避免与 W6 同名混淆——W6 是「推进下一步」、W9 是「直接标记完成」。

### 5.3 W1 创建任务

```http
POST /api/local/cli-skill/tasks
Content-Type: application/json
```

请求体：

```json
{
  "title": "新任务标题",
  "description": "可选描述",
  "project_index": 2,
  "subproject_indexes": [3, 4],
  "work_dirs": ["/path/one", "/path/two"],
  "pipeline_index": 1,
  "step_configs": [
    { "cloud_step_id": "step-1", "cli_type": "claude", "model": "claude-sonnet-5" }
  ],
  "execution_mode": "pipeline",
  "execution_tool": "",
  "model_name": "",
  "expert_group_index": 0,
  "status": "active",
  "work_item_type": "",
  "work_item_id": "",
  "workspace_id": 0
}
```

- `title` 必填；
- `project_index` / `pipeline_index` / `expert_group_index` 缺省为 0（不引用）；
- `work_item_type` + `work_item_id` 都非空时启用**团队导入**路径（与现有 `importTeamTask` 一致）；
- `step_configs` 仅当指定了 `pipeline_index` 时生效；每条以 `step_uuid` / `cloud_step_id` / `source_step_id` 之一定位步骤。

**响应形状按分支不同**：

纯本地创建（`work_item_type` / `work_item_id` 任一为空）走 `createLocalTaskCore`，返回：
```json
{ "task_uuid": "uuid", "short_id": 5, "title": "新任务标题" }
```
团队导入分支（两者都非空）走 `importTeamTask`，返回：
```json
{ "uuid": "uuid" }
```
即团队导入分支复用 `importTeamTask` 的既有响应体，**不含** `task_uuid` / `short_id` / `title`。云同步失败时额外带 `warning` 字段，`uuid` 仍然有效（任务已落库）。

### 5.4 W2 参考任务创建团队工作

```http
POST /api/local/cli-skill/tasks/from-template
Content-Type: application/json
```

请求体：

```json
{
  "template": "1",
  "work_item": 2,
  "title": "可选"
}
```

- `template`：参考任务的友好 ID（short_id 或任务列表序号）；服务端解析为 uuid；
- `work_item`：R1「我的工作」列表中的 1-based 序号（≥1）—— 这是 **W2 HTTP 接口**的字段约定；**微信侧 `/ctt` 用的是云端 work item 的 ttid**（与 `/tt` 输出里 `<...>` 段同源），由 `WechatCreateTeamTaskFromTemplate` 拉 `GetMyWork` 反查得到列表序号后写入 `work_item`，避免「列表序号随过滤重排漂移」；
- 继承模板的 `project_uuid`、关联项目、`work_dirs`、`work_dir`、子项目、流水线、`step_configs.cli_type` / `model_name`；
- 模板已选流水线但**没有云端流水线 ID**（`CloudPipelineID` 为空）时，**不**硬失败，而是分支到与 UI 团队工作创建同源的 `createTask` 路径（`POST /api/local/tasks`）：本地 `pipeline_uuid` + 团队工作项 `work_item_type` / `work_item_id` + `workspace_id`（由 `createTask` 内部从 `GetWorkItems` 自动补全），`status=pending` + `create_notification=true`，行为与 `web/.../ConfigureTeamTaskModal.vue` 完全一致；
- 模板已选流水线且**有** `CloudPipelineID` 时，**不会**退化为传本地 UUID（那会让云端恒 `pipeline_id_invalid`），走现有 `importTeamTask` 路径，自动补全 `workspace_id`、同步云端流水线、创建 `source_type=cloud` 任务；
- 未登录 / 云端客户端未就绪 → `401 not_authenticated` 或 `cloud_session_expired`。

响应体**两路一致**：成功为 `{"uuid":"..."}`，云同步失败时额外带 `warning`（云端流水线分支走 `importTeamTask`，本地流水线分支走 `createTask` —— 两条路径的返回字段一致）；不含 `task_uuid` / `short_id` / `title`，这两项由微信侧包装层（`WechatCreateTeamTaskFromTemplate`）从 `gt_remote_task_aliases.short_id` 与 `gt_tasks.title` 二次查表后用 `localserver_skill_team_task_created` 文案渲染。

### 5.5 W3 / W4 启动与下一步

```http
POST /api/local/cli-skill/tasks/:uuid/start
POST /api/local/cli-skill/tasks/:uuid/next
```

`:uuid` 是任务友好 ID（short_id 或列表序号）。

- W3 启动：任务已在运行时 `200 {"status":"active", "session_uuid":""}`；本次真正拉起执行时 `202 {"session_uuid":"..."}`。
- W4 下一步：
  - 非末步：`200 {"task_done":false, "next_step_uuid":"...", "auto_started":true, "session_uuid":"..."}`；步骤推进成功但下一步自动启动失败时，仍为 `200`，只是把 `auto_started` 置 `false` 并附加 `start_error` 文案（步骤已提交，不回滚）；
  - 末步：`200 {"task_done":true, "next_step_uuid":"", "message":"已经是最后一步了", "auto_started":false}`。**末步守卫前移到调用之前**——服务端先探测是否还有 `status='pending'` 的后续步骤，没有则直接返回，**不调用 `CompleteStep`、不写库**，任务状态与步骤状态原样保留；
  - 当前没有可推进的步骤：`400 {"error":"...","code":"no_active_step"}`。
- W6 `/complete` 与 W4 同源，行为与返回体完全一致。

### 5.6 W5 切换执行方式

```http
PUT /api/local/cli-skill/tasks/:uuid/execution-mode
Content-Type: application/json
```

响应：
```json
{ "assigned": true, "switched": false, "before": {...}, "after": {...} }
```
`before` / `after` 是 `describeCurrentExecutionCore` 输出的执行态快照（`execution_mode` / `execution_tool` / `model_name` / `status`）；`switched` 即请求里的 `replace_existing`。

请求体（`mode` 必填，其余按 mode 选填）：

| mode | 必填字段 | 行为 |
|------|----------|------|
| `cli` | `model_index`（模型序号）**或** `model_name`（显式模型名）；CLI 目标由 `cli_index`（CLI 序号）或 `tool`（显式 cli_type）给出，两者都缺时沿用任务当前 `execution_tool` | 原地更新 CLI / 模型，无会话被停止 |
| `vibe_coding` | `vibe_tool_index`（Vibe 工具序号）或 `tool` | 切换 Vibe Coding 工具（先归档再重建） |
| `pipeline` | `pipeline_index`（流水线序号，≥1，不得为 0） | 切换流水线（先归档再重建） |
| `expert_group` | `expert_group_index`（专家团序号，≥1，不得为 0） | 切换专家团（先归档再重建） |

`mode=cli` 时模型目标**不可省略**，缺一即硬失败，不会静默按第 1 项补全。解析路径与失败形态（`SkillSurface` 自身校验抛出的都是 `errSkillBadRequest`，故 `code` **恒为 `skill_request_invalid`**，具体原因只在 `error` 文案里）：

| 入参 | 行为 |
|------|------|
| `cli_index`≥1 + `model_index`≥1 | `resolveModelIndex`：在该 CLI 的模型列表（`executor.GetCLIModels`）内取第 N 项 |
| `cli_index`≥1，无 `model_index` / `model_name` | `model_index` 视为 0 → `400 skill_request_invalid`（文案「模型序号无效」） |
| 仅 `model_index`≥1（无 `cli_index` / `tool`） | `resolveModelForCurrentCLI`：CLI 取任务当前 `execution_tool`，取其模型列表第 N 项；任务无当前 CLI → `400 skill_request_invalid`（文案「需要先指定 CLI」） |
| 仅 `model_name`（无 `cli_index` / `tool`） | `tool` 取任务当前 `execution_tool`，模型用显式值；任务无当前 CLI → `400 skill_request_invalid` |
| `cli_index` 越界（> 已安装 CLI 数） | `400 skill_request_invalid`（文案「CLI 序号无效」） |
| 显式 `tool` + `model_name` | 直接用显式值，仅过 `ValidateCLITarget`；缺模型名 → `400 execution_mode_target_invalid` |

`replace_existing` 默认 `false`（不重建）；`true` 时按 `mode` 走切换路径（`switchExecutionModeCore`），**先归档当前执行再重建**（与 `/swr` 行为一致，**直接执行，不做二次确认**）。

示例一：按序号切到任务当前 CLI 的第 2 个模型（`-mid=2` 单独提供，`cli_index` 省略）：

```json
{ "mode": "cli", "model_index": 2, "replace_existing": false }
```

示例二：切到第 3 个 CLI 的第 1 个模型：

```json
{ "mode": "cli", "cli_index": 3, "model_index": 1, "replace_existing": false }
```

示例三：显式指定 cli_type 与模型名：

```json
{ "mode": "cli", "tool": "codex", "model_name": "gpt-5-codex", "replace_existing": false }
```

> `/swm` 类只切模型的场景：`cli_index` / `tool` 都缺时，服务端先读取该任务当前 `execution_tool` 作为 `tool`，再按 `executor.GetCLIModels` 取 `model_index`，避免 `ValidateCLITarget` 因 tool 为空失败。

### 5.7 W7~W9 任务状态管理

```http
POST /api/local/cli-skill/tasks/:uuid/cancel
POST /api/local/cli-skill/tasks/:uuid/resume
POST /api/local/cli-skill/tasks/:uuid/done
Content-Type: application/json
```

`:uuid` 是任务友好 ID（short_id 或任务列表序号），与 W3~W6 一致。请求体：

```json
{ "force": true }
```

`force` 缺省为 `false`；三个接口的语义：

| 接口 | 行为 | 失败响应 |
|------|------|----------|
| W7 cancel | 停止 sessions（`orchestrator.StopTaskSessions`） + `gt_tasks.status='blocked'` | 业务失败时返回标准错误，**不会回滚已停止的会话**（最佳努力：stop 失败仅记 warn，主流程继续） |
| W8 resume | `blocked` / `done` → `active`；其他状态保持不变 | 同 W7 |
| W9 done | `gt_tasks.status='done'`（不再推进步骤，与 W6「推进下一步」语义不同） | 同 W7 |

统一返回：

```json
{
  "task_uuid": "解析后的真实 UUID",
  "force": true,
  "text": "本地化后的执行回执（含列表收尾）"
}
```

#### 5.7.1 与微信命令的语义对齐

- W7 ↔ `/c`、`cancel`、`取消`（带 `-f` 或 body.force=true 走直接执行，否则微信侧另有 state 二次确认）
- W8 ↔ `/r`、`resume`、`继续`（同上）
- W9 ↔ `/d`、`done`、`完成`（同上）

W7~W9 与微信 `/c -f /r -f /d -f` 走同一份 `SkillSurface` 业务核心（`WechatCancelTask` / `WechatResumeTask` / `WechatCompleteTask`），两边不会再各自漂移。

#### 5.7.2 批量任务状态操作

**不要试图在后端构造批量接口**——HTTP 状态对长期不变的"任务状态管理"语义没有批量需求；按 ID 循环逐条调用 W7~W9 是预期用法。

**典型示例：自然语言「强制取消任务 1、3、5」**

1. 先调 R8 `GET /cli-skill/lookup/tasks?status=active`，确认 1/3/5 都存在且处于 active 状态（避免误取消 done 任务）；
2. 按 ID 循环逐条调用 `POST /tasks/1/cancel`、`/tasks/3/cancel`、`/tasks/5/cancel`，每条 body `{"force": true}`；
3. 失败时按 `error`/`code` 决定重试或告知用户（见 §七）；
4. 成功结果直接拼装 `text` 字段回传给微信用户。

为什么 `force=true`：CLI Skill 路径没有"用户下一条确认消息"这种交互能力，所有写操作都应被视为**已经表达完整意图**；`force` 仅作为参数透传给业务核心，便于调用方决定是否要记录「跳过二次确认」的语义。

### 5.8 安全策略：以参数完整性替代二次确认

切换类命令**直接执行，不做二次确认**。理由：这些命令必须提供完整参数（`-t=`、`-id=`、`-mid=`、参考任务与工作项引用）才能成立，参数齐全本身就构成明确的意图表达；缺参或引用无效时接口会直接失败，不存在"手滑触发"。

**适用范围仅限「切换执行方式」**（`/swm` `/swcli` `/swr` 及 W5）。

微信侧的**任务状态操作**（`/c` 取消执行、`/r` 恢复、`/d` 完成）有另一套语义：

- 命令路径：首次进入微信 state 的二次确认（回 `yes`/`y`/`是`/`对` 或 `-f` 直接执行），不暴露给 CLI Skill；
- **CLI Skill 路径**：直接调用 W7~W9，body `{"force": true}` 跳过二次确认；与 `/c -f /r -f /d -f` 共享同一份业务核心。

自然语言意图（如「强制取消任务 5」）：检测到「强制 / 直接 / -f / force」关键词时，跳过 state 二次确认走 W7；其它走二次确认的意图（目前只有 `nlIntentCancelTask`）按原逻辑等用户确认。两者不要混淆。

落地要求：

- 缺参必须硬失败：不得用默认值静默补全；
- 引用必须显式校验：友好 ID 不存在或类型不匹配时返回明确错误，不猜测最接近项；
- 切换类命令返回**变更前 → 变更后**对比（mode / CLI / 模型 / 目标名），让结果可核验；
- `/swr` 走既有归档链路（`archiveCurrentExecutionTx` + `flushTaskExecution` + `SwitchExecution`），旧执行可通过**客户端 HTTP 接口**（非 cli-skill 命名空间）`GET /api/local/tasks/<uuid>/execution-history` 查回。

## 六、保留的旧接口

为了与已有的 Skill 客户端兼容，下列路径仍可用（与新接口共享实现）：

- `POST /api/local/cli-skill/chat`、`POST /api/local/cli-skill/chat-reply`、`POST /api/local/cli-skill/messages`
- `POST /api/local/cli-skill/tasks/:uuid/activities`、`GET /api/local/cli-skill/tasks/:uuid`

**新实现的 Skill 客户端应优先使用 R1~R9 / W1~W9**。旧接口不会再扩展能力。

### 6.1 `channel_type` 字段（计划 §五.4）

所有写接口的请求体新增**可选**字段 `channel_type`（取值见 §〇 表），决定结果投递到哪个通道的 outbox：

- **省略 = `wechat`**：旧 Skill 客户端与旧调用方行为不变
- **传错通道**：结果会被回传到所传通道的 outbox，而不是发起兜底任务的通道——会得到错乱的用户体验

```json
// 示例：把兜底任务结果回传到企微
{
  "content": "任务已创建并开始执行",
  "task_uuid": "...",
  "reply_type": "direct_message",
  "channel_type": "wecom"
}
```

**为什么必须有这个字段**：兜底任务由哪个通道发起，结果就应该回到哪个通道，否则用户从企微发起，结果却发到微信，会引起混淆。`dispatchToCLI` 在 `buildCLISkillPrompt` 中注入 `ChannelType` 参数，提示中已写明「回复时必须带上 `channel_type=<ChannelType>`」。

## 七、错误约定

所有失败响应都是**同一个 JSON 形状**（`i18n.Error` / `i18n.LocalServerKeyError`）：

```json
{ "error": "本地化后的文案", "code": "稳定错误码" }
```

- `error`：已按请求的 `X-GoTeams-Lang` / `Accept-Language` 本地化的人类可读文案；响应头同时回带 `Content-Language`。
- `code`：机器可判定的稳定错误码，供 Skill 做分支判断；**不要**用 `error` 文案做判断。
- **不存在 `i18n_key` 字段**（历史版本的本节描述是虚构契约）。i18n 键名只存在于服务端，不对外暴露。

状态码与 `code` 的对应：

| HTTP | 场景 | `code` 取值 |
|------|------|-------------|
| 400 | **写接口（W 系列）** 入参/引用不合法，由 `SkillSurface` 自身校验抛出（`writeSkillError` 处理 `errSkillBadRequest`） | **恒为 `skill_request_invalid`**（固定写死，不随具体原因变化；「CLI 序号无效」「模型序号无效」「任务引用无效」等差异只体现在 `error` 文案里） |
| 400 | 写接口入参在**领域层**校验失败（`errSkillInvalidInput` → `ValidateExecutionTarget` / `ValidateCLITarget`） | 由 `i18n.Key` 按错误文本映射，常见 `execution_mode_target_invalid`（CLI/模型为空）、`execution_mode_required`、`pipeline_required`、`expert_group_required` |
| 400 | **读接口（R 系列）** 显式携带 code 的参数校验 | `cli_index_invalid`、`task_uuid_invalid` |
| 400 | 写接口的显式 code 分支 | `task_title_required`、`no_active_step`、`cloud_pipeline_cache_failed`、`work_item_id_invalid`、`pipeline_required_for_team_task`、`skill_task_ref_required`、`skill_template_requires_pipeline`、`skill_team_work_index_invalid`、`skill_team_work_item_missing`、`skill_activity_content_invalid`、`skill_activity_type_invalid` |
| 400 | 请求体本身不是合法 JSON / 不符合结构 | `request_invalid` |
| 401 | 未登录或云端会话已过期 | `not_authenticated` / `cloud_session_expired` |
| 403 | 呼叫方不合法（带 `Origin`、缺 `X-GoTeams-Skill-Client`、来源非 loopback） | `skill_caller_forbidden` / `skill_loopback_required` |
| 404 | 任务/步骤/项目等引用对象不存在 | `task_not_found` / `step_not_found` / `project_not_found` / `execution_history_not_found` |
| 409 | 状态冲突：有其他会话在跑、执行方式冲突、远端待确认 | `task_has_active_sessions` / `execution_mode_conflict` / `wechat_uncertain_action_required` / `expert_routing_pending` |
| 500 / 502 | 内部错误 / 云端调用失败（i18n 键兜底为 `localserver_internal_error`，**不泄露内部错误细节**） | 空（无 `code` 字段） |
| 503 | 执行切换所需编排器未就绪 | `execution_switch_unavailable` |

> **读接口与写接口的 `code` 粒度不同**，这是实现现状：写接口把"参数不合法"统一收敛为 `skill_request_invalid`（一个 code 对应一类失败），读接口则逐项给出具体 code。客户端若要区分写接口的具体失败原因，只能读 `error` 文案——这也是为什么 §5.6 用表格逐一列出**入参组合 → 文案**，而不是让调用方去分支 `code`。

补充约定：

- 写接口的失败**不改变任何状态**：引用越界、缺参、校验失败一律在写库前返回，不做"部分成功"。
- 错误响应**不**包含敏感数据（Token、密码、Cookie、云端 JWT、完整请求体等）。
- 引用越界统一走 `400`（Skill 自身解析）或 `404`（领域层查不到），不会回退到"最近的项"。

## 八、命令对照表（与所有远程通道一致）

> 「远程通道」统称微信 / 企业微信 / 飞书 / 钉钉。命令集在所有通道下行为一致，差异只在传输层（如何连、如何收、如何发）与文案（按 `channel_type` 适配的 i18n 键）。

| 通道命令 | HTTP 接口 | 用途 |
|----------|-----------|------|
| `/task [-a\|-r\|-f\|-e]` | R8 | 任务列表（-a 全部、-r 进行中、-f 已完成、-e 已阻塞） |
| `/tt` | R1 | 我的工作 |
| `/pro` | R2 | 本地项目 |
| `/pls` | R3 | 流水线 |
| `/egs` | R4 | 专家团 |
| `/clis` | R5 | CLI 列表 |
| `/clim -cid=N` | R6 | 模型列表 |
| `/vcl` | R7 | Vibe Coding 工具 |
| `/ti -id=N` | R9 | 任务详情 |
| `/ct -t=...` | W1 | 创建任务（**仅本地任务**，见下方能力边界） |
| `/n -id=N` | W4 | 下一步（末步不改状态） |
| `/swm -id=N [-cid=C] (-mid=M \| -emdl=模型名)` | W5（`mode=cli`） | 切 CLI / 模型；**`-mid` 可单独给出**（不给 `-cid` 时沿用任务当前 CLI） |
| `/swcli -id=N -cid=C (-mid=M \| -emdl=模型名)` | W5（`mode=cli`） | 切 CLI / 模型；**`-cid` 与 `-mid` 均必填**（`-mid` 可被 `-emdl=` 显式模型名替代），缺一即硬失败 |
| `/swr -t=cli\|pls\|egs\|vcl -id=N [-plid=N] [-egid=N] [-vid=N]` | W5（`replace_existing=true`） | 切执行方式（先归档再重建）；失败只返回错误响应，**不会影响进程存活** |
| `/exit /q /退出` | （无） | 退出当前任务；CLI Skill 无对应 HTTP（只对"当前绑定"生效，自然语言下走 §8.2 的兜底） |
| `/c /cancel /取消 [-f]` | W7 | 取消执行（停止 sessions + status=blocked）；`-f` 直接执行，不带走二次确认 |
| `/r /resume /继续 [-f]` | W8 | 恢复执行（status 改回 active）；`-f` 直接执行，不带走二次确认 |
| `/d /done /完成 [-f]` | W9 | 标记完成（status=done）；`-f` 直接执行，不带走二次确认 |

### 8.1 微信侧的能力边界（不是缺陷，也不是回归）

微信快路径只做「参数解析 + 文案编排」，业务一律转发 `SkillSurface`。以下入口**微信侧不提供**，属**能力边界**而非缺失：

| 能力 | 微信侧 | 说明 |
|------|--------|------|
| 团队导入（`work_item_type` + `work_item_id`） | ✗ 不提供 | 需要 R1「我的工作」的云端工作项与服务端 `workspace_id` 补全；微信侧无此入参，统一走 CLI Skill 的 **W1 接口**（`work_item_type` + `work_item_id` 都非空即启用）。历史上 `/ct -tw` 挂过这个入口，但 `mapTeamWorkType` 恒返回空，链路从来不可达，故连同 `-wiid` 一并删除。 |
| 参考任务建团队工作 | ✓ 提供 | `/ctt -tid=<本地任务短 ID> -ttid=<我的工作 ttid>`；`ttid` 在微信侧翻译为 R1 序号后走 **W2 接口**。 |
| 直接启动任务运行（W3 `/tasks/:uuid/start`） | ✗ 不提供 | 微信侧靠 `/n` 推进步骤时的自动启动（`auto_started`）驱动，不单独暴露"启动"命令。 |

**`/swr` `/swm` `/swcli` 都是正常可用的命令**：它们走 `assignExecutionModeCore` / `switchExecutionModeCore` 这两个 gin-free 核心方法，只做参数解析与业务校验，失败时返回一个标准错误响应（见 §七），不会影响 TeamBuddy 进程存活。早期版本依赖伪造的 `gin.Context`（在 `workLoop` goroutine 中触发 nil panic）的历史问题，已随 gin-free 写核心的下沉彻底移除。

## 九、注意事项

- 每个请求都携带 `X-GoTeams-Skill-Client: teambuddy-v1`，按当前会话语言发送 `X-GoTeams-Lang`，不使用任何 API Token、Cookie 或云端 JWT。
- 不带 `Origin` 头，避免被后端 `requireTaskSkillCaller()` 拦截。
- **任务 UUID 是 36 字符的 UUID 格式；任务 short_id 是从 1 开始的简短整数**。在所有 R/W 接口中，路径参数 `:uuid` 实际承载的是**友好 ID**（short_id 或列表序号），由后端内部解析为 uuid。
- 不擅自改变后端接口契约。如发现契约不一致，应先反馈差异和影响范围。
- 不缓存、不持久化：每次命令都即时全量查询与解析。
- **CLI / 模型序号不稳定**：CLI 列表来自 `executor.GetCLIDiscovery(ctx)` 的实时探测结果（再按 `cli_type` 升序稳定排序），安装/卸载 CLI 会让序号整体位移；模型列表来自 `executor.GetCLIModels`，同样随 CLI 版本与配置变化。请以最近一次 R5 / R6 输出为准，不要跨轮复用序号。
