// The team API without pi: a hub on its own port with its own data and bots folders, a fake host and fake bots.
//   node test/team.mjs
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8816, H = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bothub-team-"));
const config = path.join(tmp, "config.json");
fs.mkdirSync(path.join(tmp, "skills", "code-rules"), { recursive: true });
fs.writeFileSync(path.join(tmp, "skills", "code-rules", "SKILL.md"), "# Test skill");
fs.writeFileSync(config, JSON.stringify({ dvSkills: tmp, modules: {} }));
const hub = spawn(process.execPath, [path.join(HERE, "..", "hub.mjs")], { env: { ...process.env, BOT_HUB_CONFIG: config, BOT_HUB_PORT: String(PORT), BOT_HUB_DATA: path.join(tmp, "data"), BOT_HUB_DEFS: path.join(tmp, "bots") }, stdio: ["ignore", "pipe", "pipe"] });
hub.stderr.on("data", d => process.stderr.write(d));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = p => fetch(H + p).then(r => r.json());
const post = (p, b) => fetch(H + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
for (let i = 0; i < 40; i++) { try { await get("/api/seq"); break; } catch { await sleep(150); } }
let ok = 0; const t = (name, f) => (async () => { await f(); ok++; console.log("ok  ", name); })();

try {
	await t("before /bot on: no host; the supervisor and DV-A are defined but not open", async () => {
		const st = await get("/api/state");
		assert.equal(st.host, false); assert.deepEqual(st.bots.map(b => b.role + ":" + b.alive), ["boss:false", "dv-a:false"]);
	});
	await t("host hello seeds the supervisor and DV-A and asks to open both, supervisor first", async () => {
		const r = await post("/api/host/hello", { sid: "HOST", catalog: { tools: [{ name: "read" }, { name: "bash" }, { name: "run_gate" }], skills: [{ name: "grilling" }], models: ["x/y"] } });
		assert.deepEqual(r.opened, ["boss", "dv-a"]);
		const p = await get("/api/host/poll?sid=HOST");
		assert.deepEqual(p.cmds.map(c => c.op + ":" + c.name), ["open:boss", "open:dv-a"]);
		assert.ok(fs.existsSync(path.join(tmp, "bots", "boss.md")));
		const st = await get("/api/state");
		assert.equal(st.host, true); assert.deepEqual(st.bots.map(b => b.role + ":" + b.label + ":" + b.opening), ["boss:监管:true", "dv-a:DV-A:true"]);
	});
	await t("a bot session says hello and gets its definition with placeholders filled", async () => {
		const r = await post("/api/hello", { sid: "S-BOSS", role: "boss", sessionFile: "C:/x/boss.jsonl", cwd: "C:/w" });
		assert.ok(r.def.prompt.includes("supervisor")); assert.ok(!r.def.prompt.includes("{label}"));
		assert.ok(r.def.tools.includes("run_gate"));
		const st = await get("/api/state");
		const b = st.bots.find(x => x.role === "boss"); assert.equal(b.alive, true); assert.equal(b.opening, false);
	});
	await t("catalog lists pi skills and the dv-skills ones (marked extra)", async () => {
		const c = await get("/api/catalog");
		assert.ok(c.skills.some(s => s.name === "grilling" && !s.extra));
		assert.ok(c.skills.some(s => s.name === "code-rules" && s.extra), "code-rules comes from the dv-skills checkout");
	});
	await t("the page adds a bot: definition written, host told to open it", async () => {
		const bad = await post("/api/bot/create", { name: "DV B", prompt: "x" }); assert.equal(bad.ok, false);
		const r = await post("/api/bot/create", { name: "dv-b", label: "DV-B", prompt: "You are {label}.", tools: ["read"], skills: ["code-rules"] });
		assert.equal(r.ok, true); assert.equal(r.opened, true);
		const p = await get("/api/host/poll?sid=HOST"); assert.deepEqual(p.cmds, [{ op: "open", name: "dv-b", sessionFile: "" }]);
		const again = await post("/api/bot/create", { name: "dv-b", prompt: "x" }); assert.equal(again.ok, false);
	});
	await t("a message to a bot whose session is not up yet is held and handed over at hello", async () => {
		const s = await post("/api/send", { from: "user", to: "dv-b", text: "先读一下计划" });
		assert.equal(s.held, true);
		const h = await post("/api/hello", { sid: "S-B", role: "dv-b", sessionFile: "C:/x/b.jsonl" });
		assert.equal(h.def.prompt, "You are DV-B.");
		assert.equal(h.def.skillFiles[0].name, "code-rules");
		const p = await get("/api/poll?sid=S-B&wait=100");
		assert.equal(p.messages[0].text, "先读一下计划");
	});
	await t("the page edits a bot: the session is told to read its definition again", async () => {
		const r = await post("/api/bot/update", { name: "dv-b", tools: ["read", "bash"] });
		assert.equal(r.ok, true);
		const p = await get("/api/poll?sid=S-B&wait=100");
		assert.deepEqual(p.messages.map(m => m.ctl?.op), ["def"]);
		const d = await get("/api/def/session?name=dv-b"); assert.deepEqual(d.def.tools, ["read", "bash"]); assert.equal(d.def.prompt, "You are DV-B.", "fields not given stay");
	});
	await t("the supervisor proposes a bot: inbox item; approving creates it and tells the supervisor", async () => {
		const r = await post("/api/bot/request", { sid: "S-BOSS", op: "create", reason: "要人看波形", def: { name: "wave", label: "波形", prompt: "You read waveforms.", tools: ["read"] } });
		assert.equal(r.ok, true);
		let st = await get("/api/state");
		const todo = st.todos.find(x => x.id === r.id); assert.equal(todo.kind, "添加 bot"); assert.ok(todo.body.includes("You read waveforms."));
		assert.ok(!fs.existsSync(path.join(tmp, "bots", "wave.md")), "nothing happens before you approve");
		await post("/api/answer", { id: r.id, choice: 0 });
		assert.ok(fs.existsSync(path.join(tmp, "bots", "wave.md")));
		const p = await get("/api/poll?sid=S-BOSS&wait=100");
		assert.ok(p.messages.some(m => /批准/.test(m.text) && /已添加 wave/.test(m.text)), JSON.stringify(p.messages));
		const hp = await get("/api/host/poll?sid=HOST"); assert.equal(hp.cmds[0].name, "wave");
	});
	await t("a proposal you turn down does nothing", async () => {
		const r = await post("/api/bot/request", { sid: "S-BOSS", op: "remove", reason: "不需要了", def: { name: "dv-b" } });
		await post("/api/answer", { id: r.id, choice: 1, note: "还要用" });
		const st = await get("/api/state"); assert.equal(st.bots.find(b => b.role === "dv-b").removed, false);
	});
	await t("remove: host told to close it, listed as removed; open brings it back with its old session", async () => {
		await post("/api/bot/remove", { name: "dv-b" });
		let hp = await get("/api/host/poll?sid=HOST"); assert.deepEqual(hp.cmds, [{ op: "close", name: "dv-b", sessionFile: "C:/x/b.jsonl" }]);
		let st = await get("/api/state"); assert.equal(st.bots.find(b => b.role === "dv-b").removed, true);
		await post("/api/bot/open", { name: "dv-b" });
		hp = await get("/api/host/poll?sid=HOST"); assert.deepEqual(hp.cmds, [{ op: "open", name: "dv-b", sessionFile: "C:/x/b.jsonl" }]);
		st = await get("/api/state"); assert.equal(st.bots.find(b => b.role === "dv-b").removed, false);
	});
	await t("next /bot on (new host) opens the members that are not removed, with their sessions", async () => {
		await post("/api/host/bye", { sid: "HOST" });
		await post("/api/bot/remove", { name: "wave" });
		await post("/api/bye", { sid: "S-BOSS" }); await post("/api/bye", { sid: "S-B" });
		const r = await post("/api/host/hello", { sid: "HOST2" });
		assert.deepEqual(r.opened, ["boss", "dv-a", "dv-b"]);
		const p = await get("/api/host/poll?sid=HOST2");
		assert.equal(p.cmds.find(c => c.name === "boss").sessionFile, "C:/x/boss.jsonl");
	});
	console.log(`\n${ok} passed`);
} catch (e) { console.error("FAIL", e); process.exitCode = 1; }
finally { hub.kill(); setTimeout(() => fs.rmSync(tmp, { recursive: true, force: true }), 300); }
