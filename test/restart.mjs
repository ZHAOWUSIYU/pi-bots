import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-restart-"));
const config = path.join(root, "config.json");
fs.writeFileSync(config, JSON.stringify({ modules: {} }));
let hub, base;
async function stop() {
	if (!hub || hub.exitCode !== null || hub.signalCode) return;
	const exited = once(hub, "exit");
	hub.kill("SIGKILL");
	await exited;
}
async function restart() {
	await stop();
	hub = spawn(process.execPath, [fileURLToPath(new URL("../hub.mjs", import.meta.url))], {
		env: { ...process.env, BOT_HUB_PORT: "0", BOT_HUB_CONFIG: config,
			BOT_HUB_DATA: path.join(root, "data"), BOT_HUB_DEFS: path.join(root, "bots") },
		stdio: ["ignore", "pipe", "inherit"]
	});
	const [line] = await once(hub.stdout, "data", { signal: AbortSignal.timeout(5000) });
	base = String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)[0] + "api/";
}
async function api(route, data) {
	const res = await fetch(base + route, { signal: AbortSignal.timeout(3000),
		...(data && { method: "POST", body: JSON.stringify(data) }) });
	assert.equal(res.status, 200);
	return res.json();
}
const hello = (sid, role = "boss") => api("hello", { sid, role });
const poll = sid => api("poll?wait=50&sid=" + sid).then(r => r.messages.map(m => m.text));
const send = text => api("send", { to: "boss", text });
try {
	await restart();
	const first = await send("offline");
	assert.equal(first.held, true);
	await restart();
	await hello("a");
	const next = await send("online");
	assert.ok(next.seq > first.seq);
	await restart();
	await hello("other", "dv-a");
	assert.deepEqual(await poll("other"), []);
	await hello("b");
	assert.deepEqual(await poll("b"), ["offline", "online"]);
	await restart();
	await hello("c");
	assert.deepEqual(await poll("c"), []);
	const waiting = api("poll?wait=1500&sid=c");
	await api("seq");
	await send("live");
	assert.equal((await waiting).messages[0].text, "live");
	await send("before bye");
	await api("bye", { sid: "c" });
	assert.equal((await send("after bye")).held, true);
	await hello("d");
	assert.deepEqual(await poll("d"), ["before bye", "after bye"]);
	await restart();
	await hello("e");
	assert.deepEqual(await poll("e"), []);
	await api("bye", { sid: "e" });
	const connect = (sid, role = "boss") => api("hello", { sid, role, ackV1: true });
	const ack = (sid, ...ids) => api("ack", { sid, ids }).then(r => r.removed);
	await connect("f");
	await send("retry");
	const [{ id }] = (await api("poll?sid=f")).messages;
	assert.ok(id);
	assert.deepEqual(await poll("f"), ["retry"]);
	await restart(); // response lost before ack
	await connect("g");
	await connect("h", "dv-a");
	assert.equal((await api("poll?sid=g")).messages[0].id, id);
	assert.equal(await ack("h", id), 0);
	await send("second");
	assert.equal(await ack("g", id), 1);
	assert.equal(await ack("g", id), 0);
	const [second] = (await api("poll?sid=g")).messages;
	assert.equal(second.text, "second");
	assert.equal(await ack("g", second.id), 1);
	const reply = api("wait?sid=g&since=" + second.seq + "&timeout=1000");
	await send("answer");
	const [answer] = (await reply).replies;
	assert.ok(answer.id);
	assert.equal(await ack("g", answer.id), 1);
	await restart();
	await connect("i");
	assert.deepEqual(await poll("i"), []);
	await send("already accepted");
	const prior = (await api("poll?sid=i")).messages[0];
	await restart();
	await send("new work");
	const { testBridge } = await import("./bridge-receipt.mjs");
	await testBridge(base, prior.id, path.join(root, "data", "pending.json"));
	await restart();
	const task = data => api("tasks", data).then(r => r.task);
	const rejected = async (data, code = 400) => {
		const res = await fetch(base + "tasks", { method: "POST", body: JSON.stringify(data) });
		assert.equal(res.status, code);
	};
	const created = await task({ action: "create", role: "boss", goal: "构建", criteria: "测试通过" });
	const idTask = created.id;
	const initial = { id: idTask, revision: 1 };
	await rejected({ ...initial, action: "resume" }, 409);
	await restart();
	await connect("worker");
	await connect("other", "dv-a");
	const [job] = (await api("poll?sid=worker")).messages;
	assert.equal(job.taskId, idTask);
	await ack("worker", job.id);
	const start = { ...initial, action: "running", checkpoint: "已构建", sid: "worker" };
	await rejected({ ...start, sid: "other" });
	assert.equal((await task(start)).revision, 2);
	await rejected(start);
	await connect("parallel");
	const boss = (await api("state")).bots.find(b => b.role === "boss");
	assert.deepEqual(boss.activeSids.sort(), ["parallel", "worker"]);
	await rejected({ ...start, sid: "parallel", revision: 2 });
	await restart();
	const [restored] = (await api("state")).tasks;
	assert.equal(restored.checkpoint, "已构建");
	const reconnected = await connect("new");
	assert.deepEqual(reconnected.recovery, [{ id: idTask, revision: 2, status: "running" }]);
	await rejected({ ...start, sid: "new", revision: 2 });
	assert.deepEqual(await poll("new"), []);
	await task({ id: idTask, revision: 2, action: "resume" });
	const [resume] = (await api("poll?sid=new")).messages;
	assert.match(resume.text, /已构建/);
	await ack("new", resume.id);
	const review = { id: idTask, sid: "new", revision: 3, action: "review", checkpoint: "已测试" };
	await rejected(review);
	await task({ ...review, artifact: "build.zip", evidence: "11 passed" });
	const accept = { id: idTask, revision: 4, action: "accept" };
	await rejected({ ...accept, sid: "new" });
	await rejected({ ...accept, lesson: "x".repeat(501) });
	const lesson = "构建前先核对依赖版本";
	await task({ ...accept, lesson });
	await restart();
	const [done] = (await api("state")).tasks;
	assert.equal(done.status, "done");
	assert.equal(done.history.length, 4);
	assert.equal(done.artifact, "build.zip");
	await rejected({ id: idTask, revision: 5, action: "resume" });
	assert.deepEqual((await connect("owner")).recovery, []);
	await connect("outsider", "dv-a");
	const lookup = async sid => (await api("tasks", { sid, action: "recall", query: "依赖版本" })).memories;
	assert.deepEqual(await lookup("outsider"), []);
	assert.equal((await lookup("owner"))[0].lesson, lesson);
	const related = await task({ action: "create", role: "boss", goal: "构建新版", criteria: "验证" });
	const inspect = () => api("tasks", { action: "list", sid: "owner", id: related.id });
	assert.equal((await inspect()).memories[0].id, done.id);
	const forget = { action: "forget", id: done.id, revision: done.revision };
	await rejected({ ...forget, sid: "owner" });
	await task(forget);
	assert.deepEqual((await inspect()).memories, []);
	await restart();
	await connect("owner");
	assert.deepEqual(await lookup("owner"), []);
	assert.equal((await api("state")).tasks.find(t => t.id === done.id).status, "done");
	console.log("ok: reconnect hints, owner handover, approved lessons, role isolation and deletion");
	console.log("ok: durable task dispatch, ownership, stale updates, explicit resume and review");
	console.log("ok: crash recovery, ordering, role isolation, reconnect and no replay after polling");
} finally {
	await stop();
	fs.rmSync(root, { recursive: true, force: true });
}
