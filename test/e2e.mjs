// End-to-end test: two real pi sessions (RPC mode, with sessions saved like normal) run bot-bridge.
// One is the supervisor, one is DV-A (made bots with /bot as, since RPC mode has no sidebar to open them). A message from "the person" goes to the supervisor; we watch the hub.
//   node test/e2e.mjs [--model provider/id] [--minutes 15]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const H = "http://127.0.0.1:" + (process.env.BOT_HUB_PORT || 8815);
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const MODEL = arg("--model", "");
const MINUTES = Number(arg("--minutes", 15));
// its own folder and session store, so the test sessions do not show in your sidebar
const CWD = path.join(HERE, "e2e-run");
const SESSIONS = path.join(CWD, "sessions");
fs.mkdirSync(CWD, { recursive: true });
const post = (p, b) => fetch(H + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const env = { ...process.env }; delete env.PI_SESSION_FILE; delete env.PI_SESSION_ID; delete env.PI_CODING_AGENT;

function startPi(name) {
	const args = ["--mode", "rpc", "--name", name, "--session-dir", SESSIONS];  // bot-bridge comes from settings.json like in a normal pi session
	if (MODEL) args.push("--model", MODEL);
	const p = spawn(process.platform === "win32" ? "pi.cmd" : "pi", args, { cwd: CWD, env, shell: process.platform === "win32", stdio: ["pipe", "pipe", "pipe"] });
	let buf = "";
	const listeners = [];
	p.stdout.on("data", d => {
		buf += d; let i;
		while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1); if (!line) continue; let j; try { j = JSON.parse(line); } catch { continue; } listeners.forEach(f => f(j)); }
	});
	p.stderr.on("data", d => fs.appendFileSync(path.join(HERE, `${name}.stderr.log`), d));
	const send = o => p.stdin.write(JSON.stringify(o) + "\n");
	listeners.push(j => fs.appendFileSync(path.join(HERE, `${name}.events.jsonl`), JSON.stringify(j).slice(0, 2000) + "\n"));
	return { p, send, on: f => listeners.push(f), name };
}

for (const f of fs.readdirSync(HERE)) if (/\.(stderr\.log|events\.jsonl)$/.test(f)) fs.rmSync(path.join(HERE, f));
const boss = startPi("监管"), dva = startPi("DV-A tmr");
await new Promise(r => setTimeout(r, 6000));
boss.send({ id: "b1", type: "prompt", message: "/bot as boss" });
dva.send({ id: "a1", type: "prompt", message: "/bot as dv-a" });
let st;
for (let i = 0; i < 40; i++) {
	await new Promise(r => setTimeout(r, 500));
	st = await fetch(H + "/api/state").then(r => r.json());
	if (st.bots.filter(b => b.alive).length >= 2) break;
}
console.log("bots:", st.bots.map(b => `${b.role}/${b.module || ""} alive=${b.alive}`).join(", "));
if (st.bots.filter(b => b.alive).length < 2) { console.log("FAIL: bots did not register"); process.exit(1); }

const startSeq = (await fetch(H + "/api/seq").then(r => r.json())).seq;
await post("/api/send", { from: "user", to: "boss", text: "让 DV-A 按计划写 tmr 的 tmr_demo_test 这个 case（写到它自己的工作目录），写好后你用 run_gate 验收，告诉我结果。" });

const t0 = Date.now(); let last = startSeq, gateDone = null, answered = new Set();
while (Date.now() - t0 < MINUTES * 60_000) {
	await new Promise(r => setTimeout(r, 3000));
	st = await fetch(H + "/api/state").then(r => r.json());
	for (const f of st.feed.filter(f => f.seq > last)) {
		last = f.seq;
		const who = f.fromLabel || f.by || "";
		const line = f.kind === "gate" ? `[gate] ${f.title} ${f.status}` : `[${f.kind}] ${who}${f.toLabel ? " → " + f.toLabel : ""}: ${String(f.text || "").replace(/\s+/g, " ").slice(0, 160)}`;
		console.log(((Date.now() - t0) / 1000).toFixed(0).padStart(4) + "s " + line);
	}
	for (const t of st.todos.filter(t => !t.done && !answered.has(t.id))) {
		answered.add(t.id); console.log("      inbox:", t.kind, t.title, "→ answering", t.options[0]);
		await post("/api/answer", { id: t.id, choice: 0, note: "" });
	}
	const g = st.feed.filter(f => f.kind === "gate" && f.status !== "run").pop();
	if (g && !gateDone) gateDone = g;
	const bossIdle = st.bots.find(b => b.role === "boss")?.state === "idle" && !st.bots.find(b => b.role === "boss")?.waiting;
	if (gateDone && gateDone.status === "pass" && bossIdle && Date.now() - gateDone.at > 8000) break;
}
console.log("\nprogress:", st.progress.tmr.features.map(f => f.id + ":" + f.st).join(" "));
console.log("gates:", st.feed.filter(f => f.kind === "gate").map(f => f.status).join(" "));
console.log("bots:", st.bots.map(b => `${b.role} state=${b.state} sims=${b.sims || 0}`).join(", "));
boss.p.stdin.end(); dva.p.stdin.end();
setTimeout(() => process.exit(0), 3000);
