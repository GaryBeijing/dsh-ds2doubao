# dsh-doubao-bridge

[简体中文](README.md) | English

Use the local Windows Doubao desktop app as a DeepSeek Harness (DSH) sub-agent: DSH delegates work over MCP, Doubao completes it inside a chosen project workspace, writes the final report into the working directory, and the bridge uploads that report and injects the result back into the DSH session that delegated the task.

## What this is

- It is a local DSH plugin bundle: a Host plugin, a Web client plugin, an MCP stdio server, and a native helper built on Windows UI Automation.
- **It is not an official Doubao API** and does not call private Doubao interfaces. **It does not add Doubao models to DSH's model list or model routing.** Doubao keeps running as the separate desktop app; the bridge only drives its UI to open a project, insert a prompt, and click Send.
- Inside its own conversation, Doubao uses the local-computer capabilities of the Doubao client to read and write files, run commands, and do the actual work. DSH delegates the task, receives the completion notice, and verifies the result itself.
- It is for DSH users on Windows who already use the Doubao desktop app and want an independent model to take on self-contained subtasks, with the result coming back to the current session. It is not intended for macOS or Linux, unattended servers, or scenarios that require a stable official API.

## Contents

- [What this is](#what-this-is)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Installation](#installation)
- [Quick start](#quick-start)
- [MCP tools](#mcp-tools)
- [Waiting for tasks](#waiting-for-tasks)
- [Concurrency](#concurrency)
- [Model selection](#model-selection)
- [Workspace routing](#workspace-routing)
- [Configuration](#configuration)
- [Doubao tasks activity badge](#doubao-tasks-activity-badge)
- [Limits and security](#limits-and-security)
- [Development and testing](#development-and-testing)
- [Troubleshooting](#troubleshooting)
- [Versions and releases](#versions-and-releases)

## How it works

```text
DSH main agent (DeepSeek)
  │  mcp__doubao__load_tools(["delegate_task"])
  │  mcp__doubao__delegate_task(workspace?, working_directory?, prompt, model?, reasoning_effort?)
  ▼
MCP server (stdio, server/mcp-server.mjs)
  │  1. Create or open a Doubao project (= workspace), attach the local folder, write project instructions
  │  2. Open a new conversation in the project; select and verify model / reasoning effort in Doubao's menu
  │  3. Ask the Host for a job-scoped callback capability; prepare <working_directory>\.dsh-bridge\<job_id>\report.txt
  │  4. Paste the wrapped task prompt and send it; return job_id immediately
  │  5. The watcher waits until report.txt is stable, then POSTs it to the Host on loopback
  ▼
Doubao desktop app (signed in, work mode enabled)
  │  Does the actual work in its own conversation
  │  Writes the final report once, as UTF-8, to report.txt
  ▼
DSH Host plugin (index.js, loopback-only HTTP server on 127.0.0.1)
  │  6. Accepts only loopback POSTs and validates the job-scoped capability token
  │  7. Maps job_id to the DSH Agent session that called delegate_task
  │  8. agent.steer(...): puts the notice in the next-step inbox; wakes an idle session
  ▼
Completion notice injected into the original DSH session
```

- **Direct writeback (the primary path)**: whenever the working directory is known and the Host callback service is available, the bridge prepares a per-job `.dsh-bridge/<job_id>/report.txt`. The prompt only asks Doubao to write the final report once and reply with a one-line confirmation. No callback URL appears in the prompt, and no PowerShell callback script is generated or run.
- **Completion notice**: the message injected by the Host is titled `[豆包子智能体任务完成通知]` (or `[豆包子智能体任务异常通知]` for an abnormal end), and contains the task ID, status, workspace, working directory, absolute report path, and report body. The inline body is capped at 8,000 characters; longer reports are truncated in the notice, but the `report.txt` path is always included so the full text can be read on demand.
- **Immediate injection**: the Host uses `agent.steer()`, so the notice enters the `next-step` inbox rather than `next-turn`. If the caller is still working in the same turn, the notice arrives at the next model step; if the caller is idle, it wakes the session and starts a new turn.
- **UI monitoring (fallback)**: only when the working directory is unknown, a report path cannot be prepared, or the Host callback service is unavailable does the task fall back to UI monitoring. In that mode the prompt asks Doubao to wrap the report between `[[DSH_RESULT_BEGIN:<job_id>]]` and `[[DSH_TASK_DONE:<job_id>]]`, and a watcher reads the Doubao UI and calls `/notify`. This mode occupies the current UI and cannot run alongside other tasks.

## Requirements

| Item | Requirement |
|---|---|
| Operating system | Windows x64. `dsh.bundle.platforms` in `package.json` declares only `win32`, and the native helper is built for Windows x64 only. |
| DeepSeek Harness | `0.3.0-rc.4` (`engines.dsh: "^0.3.0-rc.4"`; the bundle metadata follows the 0.3.0-rc.4 format). A desktop profile with the web client is needed to show the “豆包任务” activity badge. |
| Node.js | `>= 22.0.0` (`engines.node`). The MCP child process, watcher, and Host plugin all run on Node. |
| Doubao desktop app | The Windows Doubao client, installed, signed in, with **work mode** (工作模式) enabled. The bridge does not launch or sign in to Doubao; available models, quota, and local-computer capabilities are determined by the Doubao account and plan. |
| Package manager | pnpm (used by DSH when installing plugins). Git URL and tgz installs use pnpm to install the production dependency `@modelcontextprotocol/sdk@1.32.3`. |

## Installation

Source repository: <https://github.com/GaryBeijing/dsh-ds2doubao>
GitCode mirror: <https://gitcode.com/weixin_68744568/dsh-ds2doubao> (syncs code and tags; release packages are published on GitHub Releases)

At load time, `cordis.patch.yml` resolves `server/mcp-server.mjs`, `cwd`, and `state/` from the root of the installed package, so none of the three methods below requires editing machine-specific absolute paths. Every method starts from **Plugins → Add plugin** in DSH.

### Option 1: Git URL (recommended, self-contained)

Enter this in **Plugins → Add plugin**:

```text
https://github.com/GaryBeijing/dsh-ds2doubao
```

`github:GaryBeijing/dsh-ds2doubao` also works; append `#<40-character commit hash>` to pin a revision. The repository contains every runtime file, the prebuilt `bin/DoubaoUi.exe`, `native/DoubaoUi.cs`, and the build script, with no `prepare` or compile step; pnpm installs dependencies from `package.json`. The GitCode mirror tracks the same repository (<https://gitcode.com/weixin_68744568/dsh-ds2doubao>).

### Option 2: tgz package

Download `dsh-doubao-bridge-0.1.1.tgz` (or `0.1.0`) from [GitHub Releases](https://github.com/GaryBeijing/dsh-ds2doubao/releases), then enter the file's absolute path in **Plugins → Add plugin** (equivalent to `dsh plugin --profile <profile> add <absolute-path>.tgz`). This is the standard package layout produced by `npm pack`, with all runtime files included; pnpm installs the dependency as well.

### Option 3: ZIP package (extract to a local directory)

1. Extract `dsh-doubao-bridge-0.1.1.zip` to any directory. The top-level `dsh-doubao-bridge-0.1.1/` is the bundle root.
2. Install dependencies once in that directory. The ZIP does not ship `node_modules`, and a local directory is referenced through `link:`, so dependencies are not installed automatically:

   ```powershell
   cd <extract-dir>\dsh-doubao-bridge-0.1.1
   npm ci --omit=dev
   ```

3. In **Plugins → Add plugin**, enter the absolute path of this directory.

> **Note**: DSH `0.3.0-rc.4` **Plugins → Add plugin does not accept a `.zip` file directly**. Extract it first and choose the extracted directory. The ZIP includes `package-lock.json`, so `npm ci --omit=dev` is reproducible.

## Quick start

1. Open the Doubao desktop app, sign in, and switch to work mode. Keep the window visible: it may be covered by other windows, but do not minimize it.
2. In DSH, load the tools you need for this task. Tools are loaded on demand; before loading, only the loader, a one-line catalog, and the MCP server instructions are present:

   ```text
   mcp__doubao__load_tools(["delegate_task"])
   ```

3. Call `mcp__doubao__delegate_task` to submit the task. Here is a ready-to-adapt argument example (`model` and `reasoning_effort` are optional; omit them to use the default model policy):

   ```json
   {
     "workspace": "Weekly Report",
     "working_directory": "D:\\Reports\\Weekly",
     "prompt": "Read weekly.csv in the working directory, total this week's hours per project, write summary.md, and read it back to confirm the contents.",
     "model": "doubao-2.2-turbo",
     "reasoning_effort": "medium"
   }
   ```

   If the directory already belongs to a recorded workspace (for example, you delegated to it before with `working_directory`), you can omit `workspace`:

   ```json
   {
     "working_directory": "D:\\Reports\\Weekly",
     "prompt": "Append a short “Risks and blockers” section to summary.md and leave everything else unchanged."
   }
   ```

4. The tool returns immediately with `job_id`, the effective `model` / `reasoning_effort`, `callback_mode`, and related fields; **the task is usually still running when it returns**. If nothing is left but waiting, just end your turn. Do not sleep and do not poll task status; the completion notice will be injected automatically. Only when you must have the result inside the same turn should you call `mcp__doubao__wait_task(job_id)` once (120 seconds by default, 180 seconds at most).
5. When `[豆包子智能体任务完成通知]` arrives, open the report file path in the notice and verify the key outputs before reporting to the user. Doubao is an independent model, so its report is not guaranteed to be correct.

## MCP tools

After installation, DSH exposes six bridge tools on demand, plus the `mcp__doubao__load_tools` loader (the `mcp__doubao__` prefix comes from `serverName: doubao` in the Host and MCP configuration). With `toolLoading: on-demand`, sessions that never use Doubao carry only the loader, a catalog summary capped at 80 characters per line, and the brief MCP server instructions; the model loads the tools it actually needs. **The loaded list is scoped to the current Agent**: sub-agents, forks, and restored sessions do not inherit it and must load tools again.

| Tool | Purpose |
|---|---|
| `mcp__doubao__list_workspaces` | Read-only list of existing Doubao project/workspace names. It does not switch the UI. Call it only when the user wants to browse or pick an existing project, or when it is unclear which workspace should be reused. |
| `mcp__doubao__list_models` | Read-only view of the current model and reasoning effort, the live reasoning levels of the current model, the model capability catalog, and `default_policy` (current default model, default effort, whether fallback is active). Call it only when the user asks about available models/levels or when model selection fails and needs diagnosis. |
| `mcp__doubao__open_workspace` | Pre-create or open a Doubao project and enter a new conversation in it without sending a task. Parameters: `name` (required), `working_directory` (used only when creating), `instructions` (used only when creating). Existing projects keep their working directory and project instructions unchanged. |
| `mcp__doubao__delegate_task` | **The core tool.** Submits a task and immediately returns `job_id`; the report is delivered automatically on completion. Parameters: `prompt` (required, up to 16,000 characters), `workspace` (up to 80 characters), `working_directory` (up to 1,000 characters), `instructions` (used only when creating a project), `model`, `reasoning_effort`, `thinking_level`. Returns `job_id`, `status`, `workspace`, `working_directory`, `created_workspace`, `model`, `reasoning_effort`, `callback_mode`, `active_jobs`, `max_concurrency`, `notification`. |
| `mcp__doubao__get_task_status` | Queries one status snapshot by `job_id`: status, workspace, model/effort, timestamps, `result_available`, `result_chars`, `report_path`, notification state and error, and so on. Read-only, **not a waiting tool, and not meant for polling**. For a report that has already been injected, `result` is `null` by default; pass `include_result: true` explicitly to return the body again. |
| `mcp__doubao__wait_task` | A one-shot server-side blocking wait: waits for `job_id` to reach a terminal state or for `timeout_ms` to expire (default `120000`, maximum `180000`). Call it at most once, and only when the result is required in the same turn. It does not cancel or modify the task. Returns `waited_ms`, `wait_timed_out`, and the status snapshot; the body is not repeated by default, and the completion notice is still delivered by the Host at the next step. |

`prompt` only needs the task-specific goal, subject, and acceptance criteria (1–5 sentences is typical). The sub-agent role, working directory, report path, and execution/receipt requirements are added by the bridge; do not repeat the template. When existing material is needed, reference it by path instead of pasting it in full. Tool results carry both readable text for the model and MCP `structuredContent` from which the Host reads `job_id`.

**Token-cost notes**: sessions that do not use Doubao carry only the loader, a short catalog summary, and the MCP instructions; usually only `delegate_task` needs to be loaded, with `wait_task` added when an in-turn wait is required; for an already injected task, `get_task_status` does not repeat the body by default. Together these reduce the fixed prefix and duplicate context.

## Waiting for tasks

The recommended waiting model matches the asynchronous style of DSH's official sub-agents:

- **Preferred: after submitting, if you have no independent work left, end the turn.** The MCP process, independently of the model, keeps waiting for `report.txt` and the Host delivery receipt; when the task finishes, the Host injects the notice with `agent.steer`. No model tokens are consumed while waiting.
- **If you do have independent work, keep going** (writing docs, code, checking other parts); no extra waiting or polling step is needed.
- **Do not** `sleep` / `Start-Sleep` and then regenerate a reply, and do not loop over `get_task_status`: every tool return creates another model round and resends context, which only wastes tokens.
- **Only when the result is strictly required in the same turn**, call `mcp__doubao__wait_task(job_id, timeout_ms)` once. It waits on the MCP server for a terminal state or timeout (polling the local receipt every 250 ms, without consuming model tokens while waiting). The default is 120 seconds and the maximum is 180 seconds, below the MCP `toolCallTimeoutMs` of 240 seconds.
- If `wait_task` returns `wait_timed_out: true` (the task is still `running`), **do not wait again in a loop**; end the turn and wait for the completion notice, or do other work first.
- For multiple tasks, submit them together and end the turn; completion notices arrive independently per `job_id`, each as its own `next-step` message.

## Concurrency

In work mode, Doubao allows several conversations in the same project to generate in parallel. The bridge uses that to **serialize UI preparation while parallelizing task execution**:

- **Default limit: 4**, adjustable to 1–32 with `DOUBAO_BRIDGE_MAX_CONCURRENCY`. Both `sending` and `running` jobs occupy a slot. Once the limit is reached, a new submission fails immediately with an explicit error listing the active `job_id`s; it is not queued and does not touch the UI.
- **Serialized UI preparation**: each job takes the in-process async mutex `withUiLock` to open a new conversation in the project, select and verify the model/effort, prepare its own report path, paste the prompt, and click Send. The lock is released as soon as the message is sent and `job_id` is returned; Doubao then generates in each conversation in parallel. Even if the model issues several `delegate_task` calls in the same step, they will not click the wrong menu or paste into the same conversation.
- **Independent delivery, no cross-talk**: concurrent jobs must use direct writeback. Each has its own `job_id`, its own `<working_directory>\.dsh-bridge\<job_id>\report.txt`, and its own loopback callback capability URL. The MCP watcher reads only its own report file and the `host-delivered.json` receipt keyed by `job_id`; it never reads the screen, so it cannot mistake conversation A's reply for B's, and switching conversations in the background cannot mix results.
- **Fallback jobs monopolize the UI**: a job with an unknown working directory or no way to prepare writeback falls back to UI monitoring, which reads only the currently visible conversation. While it runs, new submissions, `open_workspace`, and switching the current workspace are all rejected.
- **Slot release**: a job completes and frees its slot once the Host delivery receipt is confirmed by the watcher. If Doubao never writes a usable `report.txt`, the job waits until the timeout (30 minutes by default) and then sends an abnormal notice.
- **Restart recovery**: after the MCP process restarts, the next call to any MCP tool triggers `ensureResumed()`, which resumes monitoring for every unfinished job (including all direct jobs). Jobs still in `sending`, whose send was never confirmed, are marked failed with an explanation that it is unknown whether Doubao received the prompt. After a Host restart, if the original Agent is not in memory, notices are stored in `host-pending.json` and delivered once an Agent is created again for the same session.
- **Scope of the lock**: `withUiLock` is an in-memory lock inside a single MCP process, not a cross-process or cross-account lock. Do not drive the same Doubao window from multiple DSH processes or multiple MCP servers at once.

## Model selection

Doubao's real model menu is the sole authority. After every selection the bridge reads the selector text next to the composer and verifies it; if verification fails it raises an error and does not send the task.

- **Default policy (when `model` is omitted)**: prefer the DeepSeek Flash family (`DeepSeek V4.1 Flash` in the catalog; aliases such as `DeepSeek Flash`, `deepseek-flash`, and `ds-v4.1-flash` are accepted) and set reasoning effort to `高` (high).
- **Automatic fallback when Flash is unavailable**: if the current menu has no usable DeepSeek Flash, the bridge uses the model `自动` (Auto) and **does not set a reasoning level**. If the caller also explicitly requested a reasoning effort other than `自动`, it fails with a clear error before sending.
- **Explicit choices are honored**: a user-specified `model` / `reasoning_effort` is selected and verified as given, never overwritten by the default policy. If only the model is given, that model's default/current effort is used; if only the effort is given, DeepSeek Flash is preferred with that effort. `thinking_level` is a Chinese alias of `reasoning_effort`; when both are passed they must agree.
- **Effort values**: `自动`, `低`, `中`, `高`, `极高`, `最高` (English aliases `auto`, `low`, `medium`, `high`, `xhigh`, `max`). The levels actually available depend on the selected model; an unsupported level returns the model's available list and is never silently downgraded. The model `自动` does not accept a separate reasoning effort (passing `自动` is the same as leaving it unset).
- **Catalog versus live menu**: `MODEL_CAPABILITIES` is a static routing table in code (21 entries compiled from an observed menu, 20 selectable on the observed account), used for name normalization, alias resolution, default model selection, and menu-item recognition. Available models and levels can differ by account, plan, or Doubao version. `list_models` reads the current menu from a single RawView snapshot (including off-screen items, without scrolling or activating the window) and returns live results plus `default_policy`. Models marked as not selectable for the current account are rejected before sending.
- **No pre-query needed**: when the user has not specified a model, there is **no need** to call `list_models` first. Call it only when the user asks which models/levels exist, or when model selection fails and needs diagnosis.

Example of choosing a model and effort per task (both fields are optional):

```json
{
  "workspace": "Weekly Report",
  "working_directory": "D:\\Reports\\Weekly",
  "prompt": "……",
  "model": "Kimi K3.1 Pro",
  "reasoning_effort": "high"
}
```

## Workspace routing

A Doubao “project” is what this document calls a workspace. Each `delegate_task` opens a **new conversation** inside that project. The bridge follows these routing rules, and the model should not interrupt the user repeatedly to ask which workspace to use:

1. A `workspace` or `working_directory` **explicitly given by the user** is a hard constraint and must be used as is, without renaming it or changing the path.
2. **A recorded directory lets you omit `workspace`**: when only `working_directory` is passed, `rememberedWorkspaceFor()` normalizes the path (case-insensitive on Windows) and matches it against `state/workspaces.json` first, then against previous jobs; a match reuses that workspace automatically.
3. **A brand-new project needs both a name and a directory**: pass `workspace` (1–80 characters) together with an absolute `working_directory` (1–1,000 characters). The bridge creates the directory if needed, creates a Doubao project with the same name, attaches that local folder, writes the project instructions (the built-in sub-agent instructions by default, overridable with `instructions`), and opens a new conversation. Prefer a path the user supplied; otherwise choose an independent, durable subdirectory inside or beside the current project, never a drive root or an unrelated project root.
4. **Existing project**: the bridge only opens a new conversation in it. If `working_directory` is also passed, it is recorded or updated in `state/workspaces.json`, but the Doubao project's existing working directory, project instructions, and plugins are **not modified**. If `working_directory` is omitted, the recorded directory is used, or the directory recorded by an earlier job in the same workspace.
5. **Browsing or preparing only**: call `list_workspaces` only when the user wants to browse or pick an existing project, or when the workspace to reuse is unclear. Call `open_workspace` only when the user asks to prepare a project without sending a task. Normal delegation calls `delegate_task` directly.

For a manual project that was not created by the bridge, `state/workspaces.json` has no record of it. Pass the correct `working_directory` explicitly the first time; otherwise the job has no direct writeback path and can only fall back to UI monitoring.

## Configuration

The defaults live in `cordis.patch.yml` and normally do not need editing. It registers two parts: the Host plugin `dsh-doubao-bridge-host` (`@local/dsh-doubao-bridge`) and the MCP client `mcp-server-doubao` (`@deepseek-ai/dsh-mcp-client`, stdio, `serverName: doubao`).

| Setting | Default / current value | Purpose |
|---|---|---|
| `toolLoading` | `on-demand` | MCP client loads tools on demand; until then only the loader and a one-line catalog summary are sent. |
| `catalogDescriptionMaxLength` | `80` | Maximum characters per catalog line (the first line of each tool description). |
| `toolCallTimeoutMs` | `240000` | Timeout for a single MCP tool call (ms). Creating a workspace touches several UI steps; `wait_task` waits at most 180 seconds, leaving headroom. |
| `startupTimeoutMs` | `30000` | Timeout for the MCP child process to start and discover tools (ms). |
| `failOnStartupError` | `true` | Lets DSH report an MCP server startup failure instead of degrading silently. |
| `reconnect` | enabled; initial `500 ms`, max `10000 ms`, up to `10` attempts | Reconnect policy after the MCP stdio child process exits. |
| Host / MCP `serverName` | `doubao` | Source of the `mcp__doubao__` tool prefix; both sides must match. |
| Host `maxResultChars` | `8000` (minimum `1000`) | Maximum characters of report body inlined in a completion notice. Longer bodies are truncated, but the notice header keeps the absolute `report.txt` path. |
| Host `stateDir` and `DOUBAO_BRIDGE_STATE_DIR` | `<bundle root>/state` | Shared state directory for the Host and MCP; both must point to the same directory. Holds jobs, workspace mapping, callback capabilities, ownership/delivery receipts, and the audit log. |
| `DOUBAO_BRIDGE_POLL_MS` | `1500` | Polling interval (ms). UI fallback monitoring snapshots the UI at this interval; the direct watcher checks receipts and `report.txt` at `min(500, pollMs)`. |
| `DOUBAO_BRIDGE_REPORT_STABLE_MS` | `1200` | How long (ms) the size and mtime of `report.txt` must stay unchanged before the file counts as finished, so partial writes are never read. Uses the code default when not set in `cordis.patch.yml`. |
| `DOUBAO_BRIDGE_TASK_TIMEOUT_MS` | `1800000` | Timeout for waiting for a task to finish (30 minutes). On timeout an abnormal notice is sent, but work inside Doubao is not stopped. A job's callback capability expires at this value plus 5 minutes. |
| `DOUBAO_BRIDGE_MAX_CONCURRENCY` | `4` | Number of in-flight jobs allowed in one bridge process, range 1–32. Only direct jobs can run in parallel. |
| `DOUBAO_BRIDGE_NODE` | unset | Overrides the `node.exe` used by the MCP server. When unset, `C:\Program Files\nodejs\node.exe` is preferred, falling back to `node` on PATH. |
| `DOUBAO_UI_DEBUG` | unset | When non-empty, the UIA helper client writes debug logs to stderr for UI troubleshooting. |

- Files under `state/`: `jobs.json` (jobs and results), `workspaces.json` (workspace-to-directory mapping), `bridge.json` (Host loopback port and global bridge token), `host-owners.json` (owning session per job), `host-callbacks.json` (job-scoped callback capabilities), `host-delivered.json` (delivery receipts), `host-pending.json` (queued notices), and `host-audit.log` (audit log). The directory is listed in `.gitignore`.
- Each Host load generates a fresh random global bridge token and writes it to `state/bridge.json`. It is used only for MCP-to-Host `/prepare` and `/notify` requests and never appears in prompts given to Doubao.
- To keep history across a reinstall or upgrade, back up `state/` under the bundle root first, or point both the Host `stateDir` and MCP `DOUBAO_BRIDGE_STATE_DIR` at the same fixed directory outside the package.

## Doubao tasks activity badge

- Through DSH's `webServer`, the Host plugin registers a same-origin read-only route, `GET /__dsh_doubao_bridge/activity`. Using ownership from `host-owners.json`, it returns all owned Doubao jobs grouped by `sessionId` with status `running`, `done`, or `failed`, keeping at most the 30 most recent rows per group: running first, the rest ordered by finish time, newest first. The web client reads only the group for the current session.
- The web client `client.js` registers the activity source `doubao-tasks` through the official `sessionPanelActivities` service (`order: 310`, `uncounted: true`, title **豆包任务**) and registers its 16px chat-bubble icon at `conversation.session.panel.activity.icon`. It does not modify DSH source or touch other plugins' DOM.
- While the current session has Doubao jobs in flight, the Session header island shows the bubble icon and “豆包任务”. Opening the Session panel reveals a “豆包任务” section whose rows match native sub-agent rows: a task subject (derived from the first sentence or the text before a colon, at most 60 characters), a running/done/failed status icon, live elapsed or relative completion time, and hover details (status text, workspace, model and effort, duration, failure reason). Once all jobs settle, the badge and title disappear, but the history stays in the Session panel.
- The activity route sends only `job_id`, the derived short title, status, workspace name, model/effort, timestamps, duration, and error summary. It **never sends full prompts, report bodies, credentials, or callback tokens**, and sets `Cache-Control: no-store`.
- The client polls every 800 ms only while the activity island or panel is mounted (has subscribers) and stops as soon as the last subscriber releases. If the request fails or the route is missing, it clears its rows so a stale “running” badge cannot linger. Rows are not clickable; there is no detail drawer or stop button.

## Limits and security

- **Windows only, reliant on UI automation**: the native helper `bin/DoubaoUi.exe` reads the Chinese Doubao interface's accessibility tree through Windows UI Automation and relies on the meaning of “workspace = Doubao project”. If a Doubao update changes control names or structure, the bridge may break and `server/doubao.mjs` and `native/DoubaoUi.cs` need updating and recompiling. Cross-version compatibility is not guaranteed.
- **A running, signed-in Doubao is required**: the bridge does not launch or sign in to Doubao. Sign-in state, available models and quota, and local-computer capabilities are controlled by the Doubao app. Do not close Doubao or lock the screen during a task; the window may be covered by other windows, but minimizing it interferes with background delivery. Avoid typing in Doubao or switching conversations manually while a task is being submitted.
- **Focus and input**: clicking the model selector, the reasoning-level menu, and the first Send attempt use background window messages, so they normally do not steal the foreground or move the real pointer. Other steps (such as Send retries, the UIA Invoke on the context-menu Paste item, opening a new conversation, and the create-project/folder dialogs) use UIA Invoke or patterns; they may briefly switch the foreground window and restore it, causing a one-frame flicker. Composer paste relies on a real on-screen context menu: if that menu is dismissed by a click elsewhere, the bridge rewrites the clipboard, right-clicks again, and retries (up to 4 attempts by default). Only when all attempts fail does it report an error, and it never sends a half-pasted prompt. Pasting overwrites the system clipboard text and does not restore the previous contents.
- **Concurrency limits**: at most 4 in-flight jobs by default; UI-fallback jobs monopolize the UI; the UI lock works only inside one MCP process, so do not share one Doubao window across DSH processes. Concurrent jobs must use direct writeback, which requires a writable working directory and a Doubao that can write local files.
- **Loopback callbacks and tokens**: the Host listens only on a random `127.0.0.1` port and rejects non-loopback requests. `/prepare` and `/notify` require the global random bridge token generated at Host startup. `/callback/<job token>` accepts POST only; the token is a per-job 192-bit random capability bound solely to that `job_id` and the delegating Agent session, expiring after about 35 minutes by default (task timeout plus 5 minutes), with a 1 MiB request body limit and idempotent duplicate delivery. Neither the global bridge token nor the job capability URL is written into prompts or project directories; the MCP side only uploads to `http://127.0.0.1:<port>/callback/<job-token>`.
- **Prompt-injection boundary**: completion notices are injected as user-role messages with `kind: doubao-bridge`, and their body comes from the independent Doubao model. They are not system instructions and do not guarantee success; even though they arrive over local loopback, treat them as untrusted sub-agent output. Verify important writes or changes against the actual files and never let untrusted content directly drive irreversible actions. `delegate_task` really reads and writes the working directory and is annotated as a destructive tool.
- **Timeouts and failures**: if a direct job sees no stable `report.txt` and Host delivery receipt within 30 minutes, or its callback watcher hits an error, an abnormal notice is injected into the original session reminding the caller to check the Doubao conversation and file state first. A timeout does not stop work inside Doubao. The Host deduplicates by `job_id`, so a job that was already delivered is not injected a second time because of a later failure or duplicate callback.
- **Local state contains task text**: `state/` stores prompts and results, directory mappings, callback capabilities, ownership and delivery receipts, and the audit log; `<working_directory>\.dsh-bridge\<job_id>\report.txt` stays in the task directory as a local audit trail. Both exist only on this machine. This repository's `.gitignore` ignores `state/` under the bundle root and `.dsh-bridge/` inside the project; if `working_directory` is a different Git repository, ignore `.dsh-bridge/` there yourself. This tool does not send that data to the public internet; Doubao itself still transmits according to its own online service terms. The audit log records event types and metadata such as job/session/message IDs, status, byte or character counts, and error summaries; it does not record capability tokens or store full report bodies.
- **Platform**: the UI Automation native helper supports Windows x64 only, and `dsh.bundle.platforms` declares only `win32`.

## Development and testing

```powershell
npm test
```

The tests use Node's built-in test runner (`node --test test/*.test.mjs`). **All 40 tests pass** (40 tests passing), and no real Doubao UI is driven. Coverage includes the default model policy and automatic fallback, single-snapshot model menu reading and unknown-model recognition, automatic workspace path reuse, the direct prompt and the `report.txt` stability window, watcher upload and Host persistence, `get_task_status` not repeating the body by default, the one-shot blocking wait and timeout of `wait_task`, long-report truncation with the path preserved, retries when the context-menu paste popup is dismissed, concurrent isolation and slots, the serialized UI settings lock, restart recovery, and the “豆包任务” activity list.

To rebuild the native helper:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-native.ps1
```

The script uses the system `csc.exe` to compile `native/DoubaoUi.cs` into `bin/DoubaoUi.exe` and needs no extra SDK or binary dependency. The prebuilt `bin/DoubaoUi.exe` is committed, so a Git URL install does not need this step.

| Path | Purpose |
|---|---|
| `index.js` | DSH Host plugin: loopback HTTP service (`/prepare`, `/notify`, `/callback/<token>`), recording the owning Agent session for each `job_id`, `agent.steer` injection and deduplication, and the same-origin activity route `/__dsh_doubao_bridge/activity`. |
| `client.js` | DSH Web client plugin: registers the “豆包任务” activity source and header icon, and polls the activity route while the island or Session panel is mounted. |
| `server/mcp-server.mjs` | MCP stdio server: registers the six tools, instructions, and parameter schemas for on-demand exposure to DSH. |
| `server/doubao.mjs` | Domain logic: Doubao project/conversation/model-menu operations, prompt wrapping, `report.txt` monitoring and upload, UI fallback monitoring, and job state persistence. |
| `server/uia.mjs` | Persistent JSON-lines client for `bin/DoubaoUi.exe`, maintaining the control-ID cache. |
| `native/DoubaoUi.cs` → `bin/DoubaoUi.exe` | .NET Framework 4.x (in-box `csc.exe`) + UI Automation native helper: control-tree snapshots, Invoke/Expand/SetValue, background click/hover/right-click/paste, clipboard, and window info. |
| `scripts/build-native.ps1` | Rebuilds the native helper with the system `csc.exe`. |
| `scripts/ui-probe.mjs` | UI probe script for debugging. |
| `cordis.patch.yml` | DSH bundle declaration: registers the Host plugin and the `doubao` MCP server, and configures timeouts, concurrency, on-demand loading, and reconnect. |
| `locale/zh.json`, `locale/en.json`, `icon.svg` | Chinese/English title, description, and icon shown by the DSH plugin manager. |
| `test/*.test.mjs` | Unit and integration tests (Node built-in test runner). |
| `examples/` | Sample workspaces for manual checks; safe to ignore. |
| `state/`, `<working_directory>/.dsh-bridge/` | Local runtime state and task reports. This repository's `.gitignore` ignores them (ignore `.dsh-bridge/` yourself in a different repository); they are not distributed with this repository. |
| `release/` | Locally built zip/tgz release artifacts, ignored by `.gitignore`. |

End-to-end checks have been run in a real environment (DSH `0.3.0-rc.4` + the Windows Doubao desktop app): creating and reusing workspaces, selecting and verifying model/reasoning effort, sending tasks, direct `report.txt` writeback, completion-notice injection, parallel conversations in one project, and the “豆包任务” activity list.

## Troubleshooting

| Symptom | What to do |
|---|---|
| `mcp__doubao__delegate_task` is missing in DSH, or disappears after creating a sub-agent or restoring a session | Tools are loaded on demand. Call `mcp__doubao__load_tools(["delegate_task"])` first; the loaded list is not inherited across sessions or sub-agents, so load again when needed. |
| Error: no such Doubao workspace, or project not found | Make sure the Doubao app is open, signed in, and in work mode. When creating a project for the first time, pass both `workspace` and an absolute `working_directory`; the bridge creates the directory and the project. For an existing project, check its name and recorded path. |
| Error: Doubao concurrency limit reached | The default limit is 4. Wait for any completion notice, or inspect in-flight jobs with `get_task_status`. Do not retry submissions in a loop. |
| Error: a job is using UI-monitor fallback, so concurrency/switching is blocked | That job's working directory is unknown or it has no writeback channel, so it can only run alone against the UI. Wait for it to finish, and give subsequent jobs a writable `working_directory` so they use direct writeback. |
| No completion notice ever arrives | Call `get_task_status(job_id)` and check `status`, `callback_mode`, `notification_state`, and `report_path`; check whether `<working_directory>\.dsh-bridge\<job_id>\report.txt` exists and is non-empty. After 30 minutes you receive an abnormal notice. A timeout does not stop Doubao, so confirm in the Doubao app. |
| Model selection fails or reports an unsupported reasoning level | Call `list_models` to see the live menu and levels for the current account. `自动` does not accept a separate reasoning effort, and different models support different levels. If verification fails, the bridge sends nothing and never silently downgrades. |
| Plugins → Add plugin does not accept a `.zip` | DSH `0.3.0-rc.4` does not accept `.zip` directly. Extract it, run `npm ci --omit=dev` in the resulting `dsh-doubao-bridge-0.1.1/` directory, then enter that directory's absolute path in Add plugin. |
| “Timed out waiting for the Doubao UI” or UI read failures | Keep the Doubao window visible (do not minimize) and do not lock the screen. Avoid manual clicks or conversation switches while submitting. Clear lingering popups or drafts in Doubao and retry. If Doubao was just updated, the new controls may need adaptation. |
| The MCP child process does not start after installation | Confirm Node.js is version 22 or newer and that `node.exe` is at `C:\Program Files\nodejs\node.exe` or on PATH. Alternatively, point `DOUBAO_BRIDGE_NODE` at the absolute `node.exe` path in `cordis.patch.yml`. |
| Job history is gone after an upgrade or reinstall | `state/` sits under the bundle root, so it moves with the install location. Back up `state/` before changing anything, or set the Host `stateDir` and MCP `DOUBAO_BRIDGE_STATE_DIR` to the same fixed directory outside the package. |

## Versions and releases

- The current latest version is **`0.1.1`** (Latest), with `0.1.0` also available. The version in `package.json` is authoritative.
- `0.1.1` adds the one-shot `wait_task` and the asynchronous “end the turn after delegating and let the completion notice wake you” waiting model. `0.1.0` is the first public release, with direct `report.txt` writeback and the DSH bundle metadata.
- GitHub Releases: <https://github.com/GaryBeijing/dsh-ds2doubao/releases>. The `0.1.1` assets include `dsh-doubao-bridge-0.1.1.zip`, `dsh-doubao-bridge-0.1.1.tgz`, and the checksum file `SHA256SUMS-0.1.1.txt`; the `0.1.0` zip and tgz remain on the same page. The packages shipped with `0.1.1` were rebuilt from the final commit that includes these bilingual READMEs; checksums are taken from the `SHA256SUMS` file attached to each release, and this README does not embed fixed hashes.
- Repository and mirror: GitHub <https://github.com/GaryBeijing/dsh-ds2doubao>; GitCode mirror <https://gitcode.com/weixin_68744568/dsh-ds2doubao>. The GitCode mirror syncs code and tags; release packages and checksums are those on GitHub Releases.
