// Real Pi RPC + real memory-rag, synthetic local embeddings and scripted chat responses.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createInterface } from "node:readline";

const repo = fileURLToPath(new URL("../", import.meta.url));
const source = process.env.MEMORY_RAG_SYSTEM;
assert.ok(source, "Set MEMORY_RAG_SYSTEM to the memory-rag system directory");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-bots-smoke-"));
const system = path.join(root, "system");
const requests = [];
const streamMetrics=process.argv.includes("--stream-metrics");
let workflow;
const server = http.createServer(async (req, res) => {
	let raw = "";
	for await (const part of req) raw += part;
	const body = JSON.parse(raw);
	if (req.url.endsWith("/embeddings")) {
		res.setHeader("Content-Type", "application/json");
		return res.end(JSON.stringify({ data: body.input.map((_, index) => ({ index, embedding: [1, 0] })) }));
	}
	requests.push(body);
	res.setHeader("Content-Type", "text/event-stream");
	const step = workflow?.(body);
	if (step?.pause) return; // keep Pi in flight until the crash test stops it
	const tool = step ? !!step.name : requests.length === 1;
	const delta = tool ? { tool_calls: [{ index: 0, id: "call_" + requests.length, type: "function", function: { name: step?.name || "bot_state", arguments: JSON.stringify(step?.args || {}) } }] } : { content: "AUDIT_COMPLETE" };
	const parts=streamMetrics&&!tool?[[{role:"assistant"},null],[{content:"AUDIT_"},null],[{content:"COMPLETE"},null],[{}, "stop"]]:[[{role:"assistant"},null],[delta,null],[{},tool?"tool_calls":"stop"]];
	for (const [i,[part, reason]] of parts.entries()) {
		if(streamMetrics&&!tool&&i===2)await delay(300);
		res.write("data: " + JSON.stringify({ id: "audit", model: "local", object: "chat.completion.chunk",
			choices: [{ index: 0, delta: part, finish_reason: reason }] }) + "\n\n");
	}
	res.end("data: [DONE]\n\n");
});
let pi, hub;
async function stop(child) {
	if (!child?.pid || child.exitCode !== null || child.signalCode) return;
	const done = once(child, "exit");
	child.kill("SIGKILL");
	await done;
}
const env = { PATH: process.env.PATH, HOME: root, PI_CODING_AGENT_DIR: root, PI_SKIP_VERSION_CHECK: "1", PI_BOTS_SCOPED_RAG:"boss",
	BOT_HUB_DATA: path.join(root, "data"), BOT_HUB_DEFS: path.join(root, "bots"), BOT_HUB_CONFIG: path.join(root, "hub.json") };
async function until(check, label) {
	for (let i = 0; i < 150; i++) {
		if (await check()) return;
		if (pi?.exitCode != null) throw new Error("Pi exited " + pi.exitCode);
		await delay(100);
	}
	throw new Error("timeout: " + label);
}
try {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
	fs.mkdirSync(system);
	for (const file of ["index.ts", "lib.mjs", "view.mjs", "memory.mjs", "store.mjs"])
		fs.copyFileSync(path.join(source, file), path.join(system, file));
	fs.writeFileSync(path.join(system, "config.json"), JSON.stringify({ embedding: { baseUrl, dimensions: 2 } }));
	fs.writeFileSync(env.BOT_HUB_CONFIG, '{"modules":{}}');
	fs.writeFileSync(path.join(root, "models.json"), JSON.stringify({ providers: {
		audit: { baseUrl, api: "openai-completions", apiKey: "fixture", models: [{ id: "local", name: "local" }] }
	} }));
	const index = spawn(process.execPath, ["--input-type=module", "-e",
		'import * as m from "./system/memory.mjs"; m.writeExperience("001",{title:"Test",updated:"2026-01-01",body:"RECALL_SENTINEL"}); await m.syncExperiences()'],
		{ cwd: root, env, stdio: "inherit" });
	assert.equal((await once(index, "exit"))[0], 0);
	let url;
	async function bootHub() {
		hub = spawn(process.execPath, [path.join(repo, "hub.mjs")], { env: { ...env, BOT_HUB_PORT: "0" }, stdio: ["ignore","pipe","inherit"] });
		url = String((await once(hub.stdout, "data"))[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
		env.BOT_HUB_PORT = new URL(url).port;
	}
	await bootHub();
	const api = async (route, body) => (await fetch(url + "api/" + route, body && { method: "POST", body: JSON.stringify(body) })).json();
	await api("bot/update", { name: "boss", goal: "GOAL_SENTINEL" });
	for (const role of ["boss", "dv-a"]) {
		const saved = await api("memory", { role, action: "add", kind: "memory", text: `PROFILE_SENTINEL_${role}` });
		assert.equal(saved.ok, true);
	}
	function bootPi(...args) {
		const worker=args.includes("--worker");args=args.filter(x=>x!=="--worker");
		const cli = process.env.PI_CLI_JS;
		pi = spawn(cli ? process.execPath : process.env.PI_BIN || "pi", [...(cli ? [cli] : []),"--mode","rpc","--model","audit/local","-ne","-e",path.join(repo,"bridge/index.ts"),...(!worker?["-e",path.join(system,"index.ts")]:[]), ...args],
			{ cwd: root, env });
		pi.stderr.pipe(process.stderr);
		createInterface({ input: pi.stdout }).on("line", line => {
			if (/errorMessage|extension_error|"success":false/.test(line)) console.error(line.slice(0, 400));
		});
	}
	bootPi();
	pi.stdin.write(JSON.stringify({ type: "prompt", message: "/bot as boss" }) + "\n");
	await until(async () => (await api("state")).bots.some(b => b.role === "boss" && b.alive), "hello");
	let streamAbort,metrics={};
	if(streamMetrics){
		streamAbort=new AbortController();
		const response=await fetch(url+"api/stream",{signal:streamAbort.signal});
		void (async()=>{let buf="";const decoder=new TextDecoder();
			try{for await(const chunk of response.body){buf+=decoder.decode(chunk,{stream:true});const events=buf.split("\n\n");buf=events.pop();
				for(const raw of events){const event=raw.match(/^event: (.+)$/m)?.[1],value=raw.match(/^data: (.+)$/m)?.[1];if(!value||!metrics.started)continue;
					const data=JSON.parse(value),dt=performance.now()-metrics.started;
					if(event==="bots"&&data.some(x=>x.role==="boss"&&x.state==="working"))metrics.working??=dt;
					if(event==="delta"&&data.role==="boss"&&!data.done&&data.text.includes("AUDIT_"))metrics.firstDelta??=dt;
					if(event==="feed"&&data.from==="boss"&&data.text==="AUDIT_COMPLETE")metrics.final??=dt;
				}
			}}catch{} })();
		metrics.started=performance.now();
	}
	await api("send", { to: "boss", text: "inspect the assigned goal" });
	if(streamMetrics)metrics.accepted=performance.now()-metrics.started;
	await until(async () => (await api("state")).feed.some(f => f.text === "AUDIT_COMPLETE"), "Pi reply");
	if(streamMetrics){
		await until(()=>metrics.final!=null&&metrics.firstDelta!=null,"separate delta and final SSE");
		assert(metrics.firstDelta<metrics.final);assert(metrics.final-metrics.firstDelta>=150);
		console.log("local scripted-provider latency ms:",JSON.stringify(Object.fromEntries(Object.entries(metrics).filter(([k])=>k!=="started").map(([k,v])=>[k,Math.round(v)]))));
		streamAbort.abort();
	}
	assert.equal(requests.length, 2);
	const first = JSON.stringify(requests[0].messages);
	assert.match(first, /GOAL_SENTINEL/);
	assert.match(first, /RECALL_SENTINEL/);
	assert.match(first, /PROFILE_SENTINEL_boss/);
	assert.doesNotMatch(first, /PROFILE_SENTINEL_dv-a/);
	assert.ok(requests[0].tools.some(t => t.function.name === "remember_private"));
	assert.ok(requests[0].tools.some(t => t.function.name === "memory_search"));
	const result = requests[1].messages.find(m => m.role === "tool");
	assert.equal(JSON.parse(result.content).identity.id, "boss");
	const spoolFile = path.join(env.BOT_HUB_DATA, "pending.json");
	const spool = () => JSON.parse(fs.readFileSync(spoolFile));
	await until(() => spool().entries.length === 0, "ACK");
	const state = await api("state");
	const { sessionFile, sid } = state.bots.find(b => b.role === "boss");
	const msg = state.feed.find(f => f.text === "inspect the assigned goal");
	assert.ok(msg.id && fs.existsSync(sessionFile));
	await stop(pi);
	await stop(hub);
	// Reproduce an ACK lost in transit by restoring only the server's unacknowledged copy.
	fs.writeFileSync(spoolFile, JSON.stringify({ ...spool(), entries: [{ role: "boss", msg }] }));
	await bootHub();
	bootPi("--session", sessionFile);
	await until(() => spool().entries.length === 0, "re-ACK after RPC restart");
	assert.ok((await api("state")).bots.some(b => b.alive && b.sid === sid));
	await api("send", { to: "boss", text: "second input after restart" });
	await until(() => requests.length >= 3, "fresh input after restart");
	const resumed = JSON.stringify(requests[2].messages);
	assert.match(resumed, /second input after restart/);
	assert.match(resumed, /PROFILE_SENTINEL_boss/);
	assert.doesNotMatch(resumed, /PROFILE_SENTINEL_dv-a/);
	assert.equal(resumed.split("inspect the assigned goal").length - 1, 1);
	console.log("ok: Pi RPC, memory-rag recall, goal, bot_state, ACK, session restart and deduplication");
	if (process.argv.includes("--workflow")) {
		await until(async () => (await api("state")).feed.some(f => f.text === "AUDIT_COMPLETE"), "second turn");
		await stop(pi);
		await stop(hub);
		pi = undefined;
		const { exercise } = await import("./workflow.mjs");
		await exercise({
			root, api, until, setScript: fn => { workflow = fn; },
			async restart() {
				await stop(pi);
				await stop(hub);
				pi = undefined;
				await bootHub();
				return url;
			},
			async worker() {
				bootPi("--worker");
				pi.stdin.write(JSON.stringify({ type: "prompt", message: "/bot as dv-a" }) + "\n");
				await until(async () => (await api("state")).bots.some(b => b.role === "dv-a" && b.alive), "worker");
			}
		});
	}
} finally {
	await stop(pi);
	await stop(hub);
	server.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 6 });
}
