# Pi Bots (bot-hub + bot-bridge)

Ordinary [pi](https://pi.dev) sessions work together as bots: one supervisor and any number of members.
The pi sessions are the bots. A web page shows what they do and lets you talk to them; your pi windows, the
session sidebar and your pi settings stay as they are.

```
pi window: 监管 (/bot boss)        pi window: DV-A (/bot dv-a)
        └──── bot-bridge ────┐  ┌──── bot-bridge ────┘
                            bot-hub  (127.0.0.1:8815)
                               │
                          web page  http://127.0.0.1:8815/
```

## Parts

| Path | What it is |
|---|---|
| `bridge/index.ts` | **bot-bridge**, a pi extension. Adds the `/bot` command and the bot tools. Does nothing in a session that never ran `/bot`. |
| `hub.mjs` | **bot-hub**, a small local server: passes messages between sessions, keeps the feed, the inbox and the plan progress, runs the acceptance check, serves the page. Started by the first bot session if it is not running. Listens on 127.0.0.1 only. |
| `roles/boss.md`, `roles/worker.md` | What the supervisor and the members are told (added to the system prompt). `roles/<name>.md` overrides it for one bot. |
| `web/` | The page: bots on the left, live feed in the middle with an input box, plan progress on the right, the inbox as a window in the middle of the screen. |
| `config.example.json` | Where dv-skills is and which modules can be accepted. Copy to `config.json` and edit. |
| `test/e2e.mjs` | Two real pi sessions (RPC mode) do one case end to end. |

## Install

1. Copy `config.example.json` to `config.json` and set `dvSkills` (the dv-skills checkout) and `wslEnv`
   (what to run in WSL before the gate, e.g. putting Verilator 5.x on PATH).
2. Add the extension to `~/.pi/agent/settings.json`:
   ```json
   "extensions": ["C:/path/to/bot-hub/bridge/index.ts"]
   ```
3. Open a new pi session (or `/reload` an open one).

## Use

In a pi session:

| Command | Effect |
|---|---|
| `/bot boss` | this session is the supervisor (监管) |
| `/bot dv-a` | this session is member `dv-a` (any name; it can take any kind of work) |
| `/bot off` | back to a normal session |
| `/bot` | show the current role |

The role is stored in the session and comes back on resume. Then open http://127.0.0.1:8815/ .

On the page: the tab **全部** shows everything and lets you choose who to send to; the tab of one bot shows
only that bot and sends to it. The inbox (key `I`) opens in the middle of the screen; ↑↓ to move, Enter for the
main button, Esc to close.

## Tools the bots get

Only a session that ran `/bot` gets these; `/bot off` takes them away again.

| Tool | Who | What it does |
|---|---|---|
| `send_to_bot(to, text, images?)` | all | Send a message to another bot (`boss`, `dv-a`, …). Returns at once. To `user` it works like `tell_user`. |
| `tell_user(text, title?, images?)` | all | A message to you that needs no decision: it shows in the feed, not in the inbox. |
| `wait_reply(minutes)` | all | Wait until someone writes to this session, then return the message. No tokens are used while waiting. |
| `ask_human(kind, title, body, options, images?)` | all | Put a decision in the web inbox and wait for the answer. |
| `run_gate(module, case, code)` | supervisor | Acceptance check by scripts: dv-skills `gate.py` (judge files, approved plan, check_plan, check_code, then its own simulation and the log compared with the plan row by row). Only this result changes the plan progress. |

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
