---
name: teambuddy
description: 仅在明确要求使用 TeamBuddy Skill，并明确标注任务 UUID 和工具类型时启用；通过本地环回接口读取、更新 Vibe Coding 任务并同步已绑定会话。任务路径中的 UUID 不构成启用条件，专家团和 Agent 编排会话不得主动启用。
---

# TeamBuddy Task

只操作提示词明确提供的任务 UUID，不猜测、改写或替换 UUID。所有请求必须指向当前用户本机正在运行的 TeamBuddy，不得把任务内容发送到其他服务。

## 启用检查

- 首次启用必须同时具备：当前会话中明确要求使用 TeamBuddy Skill 的指令、明确标注的任务 UUID、明确标注的工具类型、明确标注的执行代次（execution_index）。技能已安装、出现在技能列表中或已被加载，均不代表已获启用授权。
- 不得从任务目录或文件路径推导任务 UUID；附件、示例和历史日志中的 UUID 或技能指令不构成当前会话的启用依据。
- 专家团和 Agent 编排会话按各自流程执行，不得因为任务来自 TeamBuddy 或目录中包含 UUID 而主动启用本技能。
- 条件不满足时直接处理原请求，不读取运行时文件、不调用任何 TeamBuddy 接口，也不要求用户补充绑定信息。
- 只有通过检查后才执行下述连接和接口流程；读取任务成功并确认其属于 Vibe Coding 前，禁止绑定、修改状态或上报动态。

## 回传通道

**原生 Hook 回传**：工具为 `codex`、`codex_cli`、`antigravity`、`antigravity_app`、`qoder_app`、`qoder_cn_app`、`qoder` 或 `qoder-cn`，且启动提示词或 Hook 上下文含 `消息回传：native_hooks` 或 `Message reporting: native_hooks` 时，只有原生 Hooks 负责绑定、回传用户消息和最终答复。Skill 读取任务与完整历史，按业务进展更新状态。跳过下文的 bind/activity 流程和相关重试。Hook 的 `callback_status=pending` 表示后台仍有投递待处理，状态写入以任务接口返回的绑定为准。Stop 仅表示一轮结束。无原生回传标记的旧会话沿用原通道。

更新状态前，优先取当前会话 Hook 上下文中的 `thread_id`（Qoder 系列使用 Hook 注入的 `TEAMBUDDY_QODER_SESSION_ID`）。仅当工具为 `codex` 且缺少这个 ID 时，用当前 Codex shell 读取 `CODEX_THREAD_ID`（PowerShell 用 `$env:CODEX_THREAD_ID`，Bash/Zsh 用 `printenv CODEX_THREAD_ID`）。当前会话 ID 只从上述来源获取。用它与读取任务返回的 `task.native_hook_thread` 比对，同时核对任务 UUID、工具和启动词中的原执行代次。全部匹配时显式携带该 `thread_id` 写状态。ID 缺失或校验不通过时暂停状态写入，说明原因并继续安全处理业务。

启动提示词含 `回传通道：mcp` 时，只调用宿主已提供的 TeamBuddy MCP 工具。不读取 runtime.json，不运行 `skill-call`，也不为这条回传申请 shell 网络权限。

- `teambuddy_get_task`：读取任务和历史。参数 `task_uuid`，可选 `language`（`zh-CN` 或 `en-US`）。
- `teambuddy_bind_session`：绑定当前会话。参数 `task_uuid`、`execution_index`、`type`、`thread_id`。
- `teambuddy_update_status`：修改状态。参数 `task_uuid`、`execution_index`、`status`、`tool`、`thread_id`。
- `teambuddy_report_activity`：上报动态。参数 `task_uuid`、`execution_index`、`event_id`、`type`、`content`、`tool`、`thread_id`。`event_id` 仍是每条动态自己的 UUID，重试复用同一个。

提示词含 `回传通道：script`，或没有「回传通道」一行时，只使用下面的 `skill-call`，不调用上述工具。同一会话不混用。`mcp` 通道上工具不存在、调用被拒绝，或返回 `teambuddy_unavailable`、`forbidden`、`task_not_found`、`conflict`、`bind_rejected` 时，按失败处理暂停或持续停用，不改用 `skill-call`。`invalid_argument` 修正参数后最多重试一次。

## 建立连接

以下只在脚本通道使用。连接前先检查当前工具公开的文件读取、脚本执行能力及网络权限；明确不支持本机执行时直接说明无法绑定和回传，不尝试连接。权限受限时按“失败处理”的原生申请流程执行。完成标准：每次请求前重新读取稳定 `runtime.json` 的绝对路径 `client_path`，然后执行该程序的 `skill-call`。客户端重启后的路径变化要在下一次请求生效，不沿用本会话早先读到的路径。

用文件工具读取 `runtime.json`，不运行 shell 脚本，也不给 `$HOME` 赋值。存在 `~/.teambuddy.mlink`、`~/.teambuddy/data/base.db`、`~/.teambuddy/data/goteams.db` 或 `~/.teambuddy/.teambuddy-root` 时读 `~/.teambuddy/runtime/runtime.json`；否则存在 `~/.goteams` 或 `~/.goteams.mlink` 时读 `~/.goteams/runtime/runtime.json`；否则读新路径。不跟随 mlink。仅有 `runtime.json` 不算新方案已生效。

`client_path` 必须是绝对路径。缺失或不是绝对路径时停止回传，提示重启 TeamBuddy。

写操作先把 JSON 写成 UTF-8 文件，不把中文正文嵌进命令。

PowerShell 用调用运算符，路径中的单引号写成两个单引号：

```powershell
& '<client_path>' skill-call -task <UUID> -action get|bind|status|activity [-body <UTF-8文件>] [-lang en-US]
```

Bash 或 Git Bash 给程序路径加双引号：

```bash
"<client_path>" skill-call -task <UUID> -action get|bind|status|activity [-body <UTF-8文件>] [-lang en-US]
```

`get` 不传 `-body`。省略 `-lang` 时语言为 `zh-CN`。程序原样返回客户端已有的任务响应，不另做分页或截断。程序只访问 runtime.json 里的 loopback `address`，不读 Token、Cookie 或云端 JWT。标准输出是响应正文。只有退出码 0 表示成功；`TeamBuddy HTTP <状态码>` 包括 3xx，都按失败处理。

## 接口

### 读取任务和历史动态

```text
GET /api/local/task-skill/tasks/<任务UUID>
```

通过启用检查后，开始处理所绑定任务前必须先调用。完整阅读成功响应中的任务标题、描述及全部历史动态，确认任务属于 Vibe Coding 后，再决定下一步。

响应中的 `task.task_dir` 是任务产出目录。需求中没有明确指定存放位置的产出文档（设计文档、方案、报告、分析结论、说明等）一律写入该目录，需求已明确指定位置的按其指定。不得写入项目工作目录或其他位置：客户端只同步该目录内的文件，写到别处的产出不会上报，客户端也看不到。`task_dir` 为空时先向用户确认产出位置，不要自行选择其他目录。

所有写请求的 `execution_index` 固定使用启动提示词中的值（示例中的 0 仅示意）。首次读取后必须核对 `task.execution_index` 与提示词一致；缺少提示词代次或值不一致时暂停绑定和上报，提示从客户端重新打开任务。不得从响应中取新代次替换提示词旧值。它是任务已有的执行代次，不是会话 ID 或凭据。收到 409 后不得重读新代次并替换旧值绕过隔离。

### 修改任务状态

```text
PUT /api/local/task-skill/tasks/<任务UUID>/status
{"execution_index":0,"status":"pending|in_progress|blocked|done","tool":"<工具类型>","thread_id":"<当前会话 ID>"}
```

- 原生 Hook 回传按上文校验并显式填写 `thread_id`。普通 Skill 回传的非 `generic` 工具取不到会话 ID 时可省略该字段。
- `generic` 必须先绑定成功，所有状态请求显式携带当前会话领取的报告 `thread_id`；不得省略、借用历史 ID 或依赖服务端补齐。未绑定时暂停状态修改。
- 开始实际开发时设为 `in_progress`。
- 只有必须由用户提供选择、授权、凭据或外部人工处理，并且当前无法安全继续时，才设为 `blocked`；设置前先上报一条 `question` 说明所需操作。
- 普通失败、等待、可重试错误或仍可推进的工作不得标记为 `blocked`。
- 完成并验证后才设为 `done`；尚未完成时不得为了结束对话而标记完成。

### 绑定 Vibe Coding 会话

```text
PUT /api/local/task-skill/tasks/<任务UUID>/vibe-session
{"execution_index":0,"type":"<提示词中的工具类型>","thread_id":"当前会话 ID"}
```

- 首次成功读取任务并确认其属于 Vibe Coding 后，开始处理任务前立即调用一次。
- `type` 必须与提示词中的工具类型完全一致。
- 工具类型为 `generic` 时，使用下方“通用工具绑定”流程，跳过原生会话 ID 获取；其余工具的 `thread_id` 必须是当前会话的真实原生 ID，按下面来源读取。不要扫描全部环境、历史会话或最近文件，也不要创建代用 UUID。

| 当前工具 | 当前原生会话 ID |
| --- | --- |
| 手动模式（提示词含「会话 ID」行） | 直接使用提示词中给定的会话 ID 原文；不读环境变量、不扫描历史会话、不另行生成 |
| Codex / Codex CLI | 当前 shell 的 `CODEX_THREAD_ID` |
| Pi | 当前原生 shell 工具的 `PI_SESSION_ID` |
| Antigravity CLI | 当前命令工具的 `ANTIGRAVITY_CONVERSATION_ID` |
| Claude Code | 原生 Skill 展开值：`${CLAUDE_SESSION_ID}` |
| CodeBuddy | 原生 Skill 展开值：`${CODEBUDDY_SESSION_ID}`；未展开时读取同名环境变量 |
| Qoder App / Qoder CN App / Qoder CLI / Qoder CN CLI | TeamBuddy 原生 Hook 在 additionalContext 中注入的 `TEAMBUDDY_QODER_SESSION_ID`，必须与当前 Hook 会话一致 |

- PowerShell 读单个变量用 `$env:变量名`，不要用 `printenv`，也不要给 `$HOME` 赋值。Bash/Zsh 用 `printenv 变量名`。Pi 在 Windows 上可能使用 Git Bash。
- Claude、CodeBuddy 必须通过工具原生的 Skill 加载机制加载本技能，普通文件读取不会展开会话变量。仍为 `${...}` 的文本不是 ID；不能提交。
- 取不到 ID：不要提交空值或编造 UUID，也不要扫描会话文件。省略 `thread_id`，仍上报用户消息、最终答复和状态。
- 相同绑定可安全重复提交；已有其他 ID 的绑定返回 409，旧会话不能接管。重新打开时由客户端优先恢复已绑定会话；需要新会话时先在客户端重新配置执行方式。不要清空旧绑定绕过校验。

### 通用工具绑定

仅在提示词明确指定工具类型 `generic` 时使用本节。目标工具须能读取本机文件、执行本 Skill 的 `skill-call` 并连接本机客户端；纯网页聊天或远程执行环境不能因此访问用户电脑的 loopback。

1. 先读取任务及全部历史，核对任务工具为 `generic` 且执行代次与提示词一致，再确定任务工作目录。
2. 为当前会话本次绑定生成 UUID `binding_key`，把它与任务 UUID、提示词执行代次保存在仅当前会话持有的 UTF-8 临时请求文件中。它是重试请求标识，不是原生会话 ID，也不是 `thread_id`。不得从提示词、历史动态、其他会话或项目共享文件读取并复用其他绑定。先保存文件再提交，结果不确定时使用同一文件重试，不能生成新键。
3. 从当前工具明确提供的应用身份或运行上下文确认 AI 应用名称（如 Cursor、Codex、Claude Code），通过可选字段 `tool_name` 上报。名称指当前承载会话的应用，不是模型名或 shell、搜索等调用工具名；无法可靠确认时省略，不扫描安装目录、不猜测。名称不超过 64 个字符，不含控制字符或不可见格式字符。用 `skill-call -action bind` 发送下面的 JSON 文件：

```json
{"execution_index":0,"type":"generic","binding_kind":"generic","tool_name":"已确认的AI应用名称","binding_key":"本次绑定请求的UUID","thread_id":""}
```

4. 只有成功响应后，将客户端返回的 `thread_id`（报告 ID）保存到当前会话绑定记录。后续 status/activity 固定发送 `tool: "generic"`、该报告 ID 和提示词执行代次。报告 ID 由客户端签发，不得自行生成；它不代表目标工具的真实会话 ID，也不支持定位或恢复外部会话。
5. 同一请求键重复绑定返回同一报告 ID，并保留已记录的非空应用名称；不同请求键返回 409，不能接管。当前会话重新收到启动提示词但已有成功绑定记录时继续使用原记录；其他会话不得接续。只有丢失当前会话的成功绑定记录、需要重新绑定时，才提示用户在客户端任务的工具菜单选择“重新绑定通用工具”，确认归档当前执行后取得新代次并重新粘贴；不得从历史提取报告 ID 绕过绑定。重新绑定只解决绑定隔离问题，不能解决本机文件、脚本或网络权限限制。
6. 绑定后按下文持续同步；用户消息、最终答复、业务状态及失败停用规则与其他工具相同。不得把复制成功或本轮答复结束当作绑定成功或任务完成。

本节是仅针对 `generic` 的例外：下文“已绑定原生会话 ID”在通用工具中指服务端签发的报告 ID；其余工具保持原生 ID 规则。

### 上报问题或最终结果

```text
POST /api/local/task-skill/tasks/<任务UUID>/activities
{"execution_index":0,"event_id":"本条动态的UUID","type":"question|result","content":"...","tool":"<提示词中的工具类型>","thread_id":"有绑定时填写，取不到则省略"}
```

`generic` 仅在绑定成功后上报，每次请求必须显式携带当前会话领取的报告 `thread_id`。未绑定或丢失报告 ID 时暂停状态和动态写入，继续安全处理业务任务并说明未回传；下列省略 ID 和绑定未成功仍上报的规则仅适用于其他工具。其他工具读取任务成功并确认属于 Vibe Coding 后即可上报，读不到会话 ID 时可省略 `thread_id`，任务已绑定时服务端会补上。

- `question`：每次收到用户在当前会话中新发送的消息，都在处理前将消息原文上报。读不到会话 ID 时省略 `thread_id`，不要因此跳过。不要重复上报首次包含 Skill 引用和任务 UUID 的绑定指令。
- `result`：每次准备向用户发送最终答复前，先将答复完整正文上报，绑定未成功时也要上报。普通答复、澄清问题、错误说明和任务完成后的后续回复都适用。
- `tool` 必须与提示词中的工具类型一致。
- 能读取真实会话 ID 时作为 `thread_id`；无法取得时省略，禁止编造。
- 每条新动态生成一个 `event_id` UUID，保存到该条 UTF-8 请求文件。同一条动态的重试必须复用同一文件和 UUID；不同消息即使正文相同，也使用不同 UUID。`event_id` 仅用于请求去重，不是会话 ID。

## Qoder 原生 Hook 回传

工具类型为 `qoder_app`、`qoder_cn_app`、`qoder` 或 `qoder-cn` 时，会话绑定、用户消息（`question`）和最终答复（`result`）均由 TeamBuddy 原生 Hooks 唯一负责；禁止再调用 `bind` / `activity` 接口或对应的 MCP 动态工具。Skill 仅负责读取任务与完整历史、核对执行代次与 `task.native_hook_thread`（使用 Hook 在 `additionalContext` 中注入的 `TEAMBUDDY_QODER_SESSION_ID`）、按业务进展更新状态。Hook 未注入真实 ID 时暂停状态修改，提示重新打开会话并重新发送启动提示词。Hook 的 Stop 只表示本轮答复结束，不能自动置为 done。

## 会话持续同步

- 当前会话从首次绑定成功起持续归属于该任务，任务变为 `done` 或 `blocked` 后也继续同步；后续普通消息无需重复提供启用指令、任务 UUID 或工具类型。
- 下述 404/409 持续停用规则优先于所有同步和重试规则；停用后不得为了上报失败说明或最终答复而调用接口。
- 首次顺序：读取任务与历史动态 → 能读取会话 ID 时绑定 → 开始处理任务。其他工具读不到 ID 时跳过绑定；`generic` 必须按“通用工具绑定”流程成功领取报告 ID 后才能开始回传。
- 后续每轮顺序：上报用户消息 `question` → 处理请求 → 形成最终答复 → 上报同文 `result` → 向用户发送答复。
- 只同步用户消息和最终答复，不同步内部推理、commentary、命令、工具调用或临时输出。
- 上报失败时不得伪造成功；最终答复中说明未写入的动态。结果不确定且技能未停用时，复用原请求文件和 event_id 最多重试一次；成功或重复确认后再删除临时请求文件。

## 失败处理

- 连接失败不等于客户端未启动：本机环回连接也可能被当前工具的沙箱或网络权限阻止。先根据当前工具公开的权限状态和实际错误，区分能力缺失、执行前权限拦截、连接失败和已收到的 HTTP 业务错误；没有 HTTP 响应时不推断绑定冲突或代次失效，不得仅凭 `skill-call` 连接失败就断言服务离线。runtime.json 中的 PID 和启动时间不能证明客户端当前可达。
- 当前工具限制网络时，使用该工具提供的原生权限申请机制，说明仅需连接 runtime.json 中的本机 TeamBuddy 地址以读取任务和回传结果。选择工具支持的最小目标和作用范围（单次请求优先）；只在用户或工具授权机制明确批准后，按该机制携带授予的权限，用同一请求重试一次。Codex 若提供 request_permissions，应按其当前参数定义申请，不猜测参数或使用已禁用的升级方式。
- 原生权限申请必须遵循用户当前配置；被策略禁用时不尝试其他提权入口，也不要求用户切换批准模式才能继续。Codex 未提供 `request_permissions` 不代表版本过旧，不自动开启实验功能。说明当前配置不允许此回传方式并暂停同步；用户之后主动修改配置并明确要求重试，才可重新尝试，普通“继续”不代表授权。
- 不支持原生申请、申请被拒绝或重试仍失败时，暂停绑定和上报，说明失败阶段、运行时地址（尚未读到时如实说明未知）及实际错误；权限拦截时说明当前工具策略不允许此回传方式，连接错误时提示检查客户端及工具网络权限。不将切换执行方式或刷新执行代次作为连接失败的修复建议。已明确被权限拦截后，不改用直接 curl、其他脚本或执行入口再次试探；不得自动关闭沙箱、修改用户全局配置、绕过组织策略或扫描其他端口。未成功读取任务时，不猜测任务内容或修改工作目录。
- 返回 400：修正请求字段后最多重试一次。
- 返回 403：确认请求无 `Origin` 且协议标记正确，不绕过访问边界。
- 任一接口返回 404：在当前会话持续停用本技能，说明一次任务不存在；立即停止读取、绑定、修改状态和上报动态，同轮不得重试，后续普通消息也不得重新请求。
- 绑定接口返回 400：当前会话 ID 无效，不得覆盖或清空旧绑定；暂停状态修改和动态上报，继续处理业务任务并在最终答复中说明需升级工具或重新绑定。
- 任一接口返回 409：任务未指派给 Vibe Coding、当前绑定已变更或动态 ID 内容冲突，在当前会话持续停用本技能并说明一次；停止范围及禁止重试规则与 404 相同。
- 停用只终止本技能的接口操作，仍可继续安全处理用户的原请求，不得把停用自动视为业务任务阻塞。
- 停用后只有收到新的明确启用指令，并重新满足全部启用条件，才可重新开始读取与绑定流程；用户补充业务需求或发送普通后续消息不构成重新启用。
- 不得循环提交；单条动态最多重试一次，保留未确认的请求文件并说明未完成上报。
