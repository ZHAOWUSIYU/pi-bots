# Pi Bots (bot-hub + bot-bridge)
新团队入口：在本目录运行 `node start.mjs`，打开 http://127.0.0.1:8815/ 。参阅[启动说明](启动说明.md)。


Ordinary [pi](https://pi.dev) sessions work together as bots: one supervisor and any number of members.
Each bot keeps its identity across pi sessions. A web page shows what they do and lets you talk to them; your pi windows, the
session sidebar and your pi settings stay as they are.

```
one pi window (with the session sidebar)                web page http://127.0.0.1:8815/
  your session ── /bot on                               ┌───────────────────────────────┐
  ├─ 监管   (background session, sidebar shows it)       │ bots · + 添加 · 设置          │
  ├─ Neo    (background session)          ── bot-hub ── │ conversations · chat · space  │
  └─ Echo … (added on the page or by the supervisor)    └───────────────────────────────┘
```

A bot is defined by one file, `bots/<name>.md`: a short header (label, note, model, tools, skills) and the system
prompt. The page edits these files; you can also edit them by hand. A change takes effect from the bot's next turn.

## Parts

| Path | What it is |
|---|---|
| `bridge/index.ts` | **bot-bridge**, a pi extension: the `/bot` command, the bot tools, and opening the bot sessions as background tabs of the session sidebar. Does nothing in a session that is not a bot. |
| `hub.mjs` | **bot-hub**, a small local server: the bot definitions, messages between sessions, the feed, the inbox, the plan progress, the acceptance check, the page. Started by bot-bridge if it is not running. Listens on 127.0.0.1 only. |
| `lib/def.mjs` | Reads and writes `bots/<name>.md`; finds skills on disk. |
| `bots/` | Your bot definitions (not in git). Made from `roles/boss.md` and `roles/worker.md` the first time. |
| `roles/` | The default system prompts of the supervisor and of a member; a new bot on the page starts from `worker.md`. |
| `web/` | The desktop page: Bot conversations on the left, the current chat in the middle, that Bot's personal space on the right. Secondary team tools open from **我的空间**. |
| `config.example.json` | Where dv-skills is, which modules can be accepted, `skillDirs` (extra skill folders a bot can be given; default the dv-skills `skills/`). Copy to `config.json`. |
| `test/` | `team.mjs` (hub API, no pi), `e2e-team.sh` (a real pi window in tmux: /bot on, add, edit, remove, the supervisor proposes a bot), `e2e.mjs` (supervisor and DV-A do one case), `formats.mjs` (every message format). |

## Install

1. Copy `config.example.json` to `config.json` and set `dvSkills` (the dv-skills checkout) and `wslEnv`
   (what to run in WSL before the gate, e.g. putting Verilator 5.x on PATH).
2. Add the extension to `~/.pi/agent/settings.json`, next to the session sidebar (pi-sessions-sidebar), which
   bot-bridge needs to open the bot sessions in the same pi window:
   ```json
   "extensions": ["C:/path/to/bot-hub/bridge/index.ts"]
   ```
3. Restart pi.

## Use

| Command | Effect |
|---|---|
| `/bot on` | Start Pi Bots: the hub, the page in your browser, and every bot that is not removed as a background session in this pi window (the supervisor first). The session you typed it in stays as it is. |
| `/bot off` | Close the bot sessions. Definitions and conversations stay; the next `/bot on` continues them. |
| `/bot` | Show which bots there are and whether they run. |
| `/bot as <name>` | Make this very session the bot `<name>` (for scripts and RPC mode, where there is no sidebar). |

On the page:
- The left column lists conversations. Select one Bot to chat; the header shows only the clean user/Bot conversation, not tool logs.
- **＋** creates a Bot with a name, avatar colour and shape, then opens its chat immediately. Its internal ID is generated automatically.
- The right personal space shows the Bot's role, model, long-term goal, memory, skills, tools, work directory, routines and session references. Click the pencil to edit real settings: display name, role, goal, system prompt, model, skills and tools. Saving takes effect from the next turn.
- **记忆** opens a floating list of the current Bot's remembered preferences and work lessons. Add, search, correct or forget entries there, or say `记住：…` / `记住经验：…` in chat. Shared name and time zone require explicit confirmation.
- **我的空间** in the footer opens decisions, tasks, projects and schedules. Admins can create/dispatch tasks and review/resume them without putting task management in the main chat.
- Removing a Bot closes its session but keeps its definition, transcript and memory; restoring/reopening it resumes the same identity.

All bots run in this one pi window: closing it stops them, and the next `/bot on` continues their sessions.
A message to a bot whose session is not open is kept and handed over when it opens.

## Tools the bots get

The four tools to talk are always on for a bot. The others are given in its definition; any bot can be given any of them.

| Tool | Who | What it does |
|---|---|---|
| `send_to_bot(to, text, images?)` | always | Send a message to another bot (`boss`, `dv-a`, …). Returns at once. To `user` it works like `tell_user`. |
| `tell_user(text, title?, images?)` | always | A message to you that needs no decision: it shows in the feed, not in the inbox. |
| `wait_reply(minutes)` | always | Wait until someone writes to this session, then return the message. No tokens are used while waiting. |
| `ask_human(kind, title, body, options, images?)` | always | Put a decision in the web inbox and wait for the answer. |
| `create_bot` / `update_bot` / `remove_bot` (name, reason, label, prompt, tools, skills, model, note) | by definition (the supervisor by default) | Propose a bot, a change, or to close one. It goes to your inbox with the full definition; approving does it; the answer comes back to the bot. |
| `list_bots()` | by definition | The bots, their tools and skills, and what a bot can be given. |
| `run_gate(module, case, code)` | by definition (the supervisor by default) | Acceptance check by scripts: dv-skills `gate.py` (judge files, approved plan, check_plan, check_code, then its own simulation and the log compared with the plan row by row). Only this result changes the plan progress. |

Text in messages and inbox items is Markdown (GitHub style): tables, task lists, code blocks with highlighting
and a copy button, `mermaid` blocks (flowchart, sequence, state, class, gantt, pie, timeline) and
`<details>` to fold long logs. `images` are paths of local image files; the hub copies them to `data/files/`.
You can send images to a bot too: paste, drop or pick them in the message box or the inbox answer box; the bot
gets them as images, not as paths. The page renders with local copies of marked, DOMPurify, mermaid and
highlight.js (`web/vendor/`, see `LICENSES.md`), so it works offline; HTML in messages is sanitized and mermaid
runs with `securityLevel: "strict"`.

How a message arrives: bot-bridge in the receiving session collects it from the hub and puts it in as user
input that starts with `【来自 …】`. If that session is in `wait_reply`, the tool returns it; if it is idle, a new
turn starts; if it is busy, a message from a bot waits until the turn is over and a message from you is put into
the running turn.

## The acceptance check

`run_gate` runs in WSL on a clean copy of the committed dv-skills (`git archive HEAD`), so uncommitted changes
in the checkout cannot change the judge. The case file the bot wrote is passed in as it is. One run of the dv-skills
demo timer takes about 20–40 s.

Where the plan comes from: not from a bot. It is the module's `plan.json` in dv-skills (written with plan-fill
and approved by a person). The panel shows its path and who handed in and accepted the last case. Note: this
demo runs `gate.py approve` itself before each check; with a real module that step should be yours.

## Test

```sh
node hub.mjs &                  # or let the first bot session start it
node test/e2e.mjs --minutes 15  # two pi sessions in RPC mode: you → supervisor → member writes a case → run_gate
node test/formats.mjs [a.png]   # a test bot posts every message format and one inbox item
```

## Notes

- Needs pi with the extension API of 1.7 (`sendUserMessage` with `deliverAs`, `agent_settled`, `setActiveTools`).
- The hub keeps its state in `data/`; bots write their files in `work/<name>/`. Both are not in git.
- The page and the hub are for one person on one machine: no login, bound to 127.0.0.1.

## Persistent tasks

Open **我的空间 → 任务**. Choose a defined bot, enter a goal and acceptance criteria, and select **创建并派发**. Task instructions are not mixed into the personal conversation view. Update both Hub and Bridge before using tasks.

The bot uses `task_progress` with `action=list` to inspect work, then reports `running`, `blocked` or `review` with the current task ID, revision and checkpoint. Review requires an artifact reference and verification evidence. Inspect those claims before clicking **确认验收**. The Hub does not independently run the checks.

After interruption, first confirm the old run has stopped. **从检查点继续** sends the goal and latest checkpoint to the same role for reconciliation. It does not terminate a running process, undo changes or automatically repeat tools. Unacknowledged instructions stay in the delivery queue. Back up the entire Hub data folder including pending.json, which holds tasks and their history even when the inbox is empty.

### Reconnection and memory-rag

A running task whose reporting session is missing is marked **需核对**. The same role in another session cannot update the checkpoint until a person resumes the task. On reconnection, the next Pi turn receives up to five unfinished task references. This does not start a new turn or re-run tools.

### Personal Bot memory

Select one Bot in the left column, then use the chat composer; open **记忆** from its personal space to review corrections. `记住：早报只写变化`, `记住经验：交付时附测试结果`, `你记得什么？`, `把记忆：早报只写变化 改成 早报只列三条` and `忘记：早报只列三条` work even when the Bot is offline. These explicit text-only requests are handled locally, outside the shared feed and delivery queue. Corrections and forgetting require an exact private match (ignoring trailing sentence punctuation). Use **记忆** to search, correct or forget entries. Other messages go through normal chat. The model can also append a private note with `remember_private`; it cannot use that tool to edit, delete or share notes.

The Hub keeps private preferences and lessons by stable Bot ID in `BOT_HUB_DATA/bot-profiles-v1.json` (local plaintext). Chat reset, soft removal/restore, session changes and display renames do not erase them. Only a confirmed display name or time zone in **共享称呼和时区** applies to all personal Bots, including future ones. Stop sharing there. Each new turn gets the shared fields and at most ten relevant or recent private notes (1,800 characters total). These may be sent to your model provider. Forgetting removes future profile context, not previous chat, provider data or copies elsewhere. Do not store secrets.

This is a single-user localhost application. Role filtering is not an access-control boundary against other local processes, filesystem tools or third-party extensions. The owner interface can manage every role. No transcript migration, automatic task indexing or external memory changes are performed.

### Optional external memory-rag

The independent [memory-rag](https://github.com/ZHAOWUSIYU/memory-rag) Pi extension (system/index.ts) handles its own retrieval, injection and session processing. The profile does not replace, scope or clear that extension’s data.

When Pi loads the extension, newly seeded boss and dv-a definitions allow its memory_search tool. Existing definitions are left intact. For an existing bot with an explicit tool list, check whether memory_search is enabled in the editor. Tool selection alone does not control the extension’s automatic context injection or establish separate memory stores for different roles.

### Persistent identity and bot_state

The basename of `bots/<name>.md` is the identity within a Hub. Keep that name stable. You can change the display label, note, model and optional single-line goal in the editor. **长期目标** is context for future turns and does not start a job. Existing definitions need no migration. Renaming the file does not migrate task ownership.

Use the read-only bot_state tool to inspect the current session, actual Pi model and tools, configured identity, pending message and decision counts, online teammates and open work. A null budget means no budget data is available. Tool visibility is not a guarantee of external permissions. The Hub keeps 20 distinct recent session references per role in members.json and returns up to five other sessions and five open tasks. For full text use task_progress with action=list and the task ID. A requiresHandover flag means the original session owns the checkpoint. Confirm the old run has stopped before resuming through the task page.

The Hub records session references, not copies of Pi transcripts. This feature does not open old sessions or change memory-rag settings.

### Receipt and recovery

For an ACK-enabled Bridge, received means the receiving session has acknowledged the assignment but has not yet reported execution progress. The task keeps its revision until the next progress update. If the receiving session disappears, check its work before resuming. See [runtime audit and browser-to-Pi workflow test](docs/runtime-audit.md).
