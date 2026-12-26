import { botState, registerSession } from "../lib/state.mjs";
import assert from "node:assert/strict";
import { recoveryFor } from "../lib/tasks.mjs";

const tasks = ["done", "blocked", "running", "review", "queued"].map((status, i) => ({
	id: String(i), role: "boss", status, revision: 1
}));
assert.deepEqual(recoveryFor(tasks, "boss").map(t => t.id), ["1", "2"]);
assert.deepEqual(recoveryFor(tasks, "worker"), []);

const member = { sessionFile: "legacy.jsonl" };
for (let i = 0; i < 24; i++) registerSession(member, { sid: String(i), lastSeen: i });
assert.equal(member.sessionFile, "legacy.jsonl");
const bot = { role: "boss", sid: "20", lastSeen: 100, cwd: "/work", sessionFile: "current.jsonl" };
registerSession(member, bot);
assert.equal(member.sessionFile, "current.jsonl");
assert.equal(member.sessions.length, 20);
assert.equal(new Set(member.sessions.map(s => s.sid)).size, 20);
assert.equal(member.sessions[0].sid, bot.sid);
const jobs = tasks.map(t => ({ ...t, goal: "A".repeat(501), criteria: "tested" }));
const state = botState(bot, { label: "Atlas" }, member, [], jobs, [], []);
assert.equal(state.recentSessions.length, 5);
assert.ok(!state.recentSessions.some(s => s.sid === bot.sid));
assert.equal(state.tasks[0].goal.length, 500);
assert.equal(state.tasks[0].truncated, true);
assert.equal(state.openTaskCount, 4);
console.log("ok: recovery filter, bounded session history and task summaries");
