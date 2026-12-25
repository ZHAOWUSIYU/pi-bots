// bot-hub: links pi sessions that run the bot-bridge extension with each other and with the web page.
//   node hub.mjs              listens on 127.0.0.1:8815 (BOT_HUB_PORT)
// The pi sessions do the work; the hub only carries messages, keeps what the page shows, and runs the gate.
//   POST /api/hello            a session says who it is            {sid, role, module, name, pid, sessionFile, cwd}
//   POST /api/event            a session reports what happened     {sid, ev}
//   GET  /api/poll?sid=&wait=  a session collects messages for it (long poll)
//   POST /api/send             someone sends a message             {from, to, text}
//   GET  /api/wait?sid=&since=&timeout=  wait for a message addressed to the role of sid (for wait_reply)
//   POST /api/gate             run the gate on a case              {sid, module, case, code}
//   POST /api/ask              a bot asks the person               {sid, kind, title, body}
//   POST /api/answer           the person answers                  {id, choice, note}
//   GET  /api/state, /api/stream (SSE), /  the page
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BOT_HUB_PORT || 8815);
const DATA = process.env.BOT_HUB_DATA || path.join(HERE, "data");
const CFG_FILE = fs.existsSync(path.join(HERE, "config.json")) ? path.join(HERE, "config.json") : path.join(HERE, "config.example.json");
const CFG = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
const IDLE_EXIT_MS = 12 * 3600_000;
fs.mkdirSync(DATA, { recursive: true });
const FILES = path.join(DATA, "files");
fs.mkdirSync(FILES, { recursive: true });
const IMG_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/svg+xml": ".svg" };
const IMG_MIME = Object.fromEntries(Object.entries(IMG_EXT).map(([m, e]) => [e, m]));
// an image is kept as a file; messages carry {id, name, mime, url, file}
function saveImage(img) {
	let data, mime = img.mime || "image/png", name = img.name || "";
	if (img.path) {
		const f = img.path.replace(/^file:\/\/\/?/, "");
		data = fs.readFileSync(f); name = name || path.basename(f);
		mime = IMG_MIME[path.extname(f).toLowerCase()] || mime;
	} else if (img.data) {
		const m = String(img.data).match(/^data:([^;]+);base64,(.*)$/s);
		if (m) { mime = m[1]; data = Buffer.from(m[2], "base64"); } else data = Buffer.from(String(img.data), "base64");
	} else throw new Error("image needs path or data");
	if (!IMG_EXT[mime]) throw new Error("not an image type: " + mime);
	if (data.length > 15 * 1024 * 1024) throw new Error("image larger than 15 MB");
	const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
	const file = path.join(FILES, id + IMG_EXT[mime]);
	fs.writeFileSync(file, data);
	return { id, name: name || id + IMG_EXT[mime], mime, url: `/files/${id}${IMG_EXT[mime]}`, file, size: data.length };
}
function saveImages(list) { return (list || []).slice(0, 12).map(saveImage); }
// a short, clean title from a markdown text: first heading or first sentence, markup removed
function titleOf(text, max = 40) {
	const lines = String(text || "").replace(/```[\s\S]*?```/g, " ").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
	const h = lines.find(l => /^#{1,6}\s/.test(l));
	let t = (h || lines.find(l => !/^\|/.test(l) && !/^[-*_]{3,}$/.test(l)) || "").replace(/^#{1,6}\s+/, "").replace(/^[-*>]\s+/, "");
	t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`~]/g, "").replace(/<[^>]+>/g, "").trim();
	if (!h) t = t.split(/(?<=[。！？!?])/)[0];
	return t.length > max ? t.slice(0, max) + "…" : t || "（无标题）";
}

// ---------- state ----------
const bots = new Map();          // sid -> {sid, role, module, name, pid, state, detail, task, lastSeen, sessionFile, cwd}
const inbox = new Map();         // sid -> [message]  (messages waiting to be delivered into that session)
const pollers = new Map();       // sid -> [res]
const waiters = [];              // {sid, role, since, res, timer}
let feed = [];                   // what the page shows, newest last
let todos = [];                  // what the person is asked
let progress = {};               // module -> {features:[{id,title,risk,rows:[..],st,ev}], cases:{}}
let seq = 0;
const sse = new Set();
let lastActivity = Date.now();

function load(name, dflt) { try { return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8")); } catch { return dflt; } }
function save(name, v) { fs.writeFileSync(path.join(DATA, name) + ".tmp", JSON.stringify(v)); fs.renameSync(path.join(DATA, name) + ".tmp", path.join(DATA, name)); }
feed = load("feed.json", []); todos = load("todos.json", []); progress = load("progress.json", {});
// items from before titles were cleaned: give them a clean title once
for (const t of todos) if (/[#*`|]|\n/.test(t.title || "")) t.title = titleOf(t.title, 60);
seq = Math.max(0, ...feed.map(f => f.seq || 0), ...todos.map(t => t.seq || 0));
let dirty = false;
function persist() { dirty = true; }
setInterval(() => { if (!dirty) return; dirty = false; save("feed.json", feed.slice(-3000)); save("todos.json", todos); save("progress.json", progress); }, 1000).unref();

function now() { return Date.now(); }
function push(type, data) { const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of sse) r.write(line); }
function addFeed(item) {
	item.seq = ++seq; item.at = item.at || now();
	feed.push(item); if (feed.length > 4000) feed = feed.slice(-3000);
	persist(); push("feed", item); return item;
}
function botView(b) { return { sid: b.sid, role: b.role, module: b.module, name: b.name, state: b.state, detail: b.detail, task: b.task, alive: now() - b.lastSeen < 30_000, lastSeen: b.lastSeen, rounds: b.rounds || 0, sims: b.sims || 0, cwd: b.cwd }; }
function pushBots() { push("bots", [...bots.values()].map(botView)); }
function roleLabel(b) { return b.role === "boss" ? "监管" : b.role === "user" ? "你" : (b.role || "").toUpperCase(); }
function findRole(role) {
	const r = String(role || "").toLowerCase();
	let best = null;
	for (const b of bots.values()) if (b.role === r && (!best || b.lastSeen > best.lastSeen)) best = b;
	return best;
}

// ---------- plan progress (the "计划进度" column) ----------
function readJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }
function loadModule(mod) {
	const m = CFG.modules[mod]; if (!m) return null;
	const dir = path.join(CFG.dvSkills, m.dir);
	const plan = readJson(path.join(dir, "plan.json")), feats = readJson(path.join(dir, "features.json"));
	const old = progress[mod] || { features: [], rows: {} };
	const rows = {};
	for (const c of plan.cases) for (const r of c.rows) rows[r.id] = old.rows?.[r.id] || { case: c.name, features: r.features, st: "none" };
	const features = feats.features.filter(f => f.status === "已确认" || f.status === "已纠正").map(f => ({ id: f.id, title: f.title, risk: f.risk }));
	progress[mod] = { features, rows, cases: plan.cases.map(c => ({ name: c.name, rows: c.rows.map(r => r.id) })), notPlanned: Array.isArray(plan.not_planned) ? plan.not_planned.map(n => n.feature || n.id) : Object.keys(plan.not_planned || {}),
		planFile: path.join(m.dir, "plan.json").split(path.sep).join("/"), lastBy: old.lastBy || "", acceptedBy: old.acceptedBy || "", lastAt: old.lastAt || 0, lastOk: old.lastOk };
	persist(); return progress[mod];
}
function featureState(mod) {
	const p = progress[mod]; if (!p) return [];
	return p.features.map(f => {
		const rs = Object.entries(p.rows).filter(([, r]) => (r.features || []).includes(f.id));
		let st = "none", ev = rs.length ? `${rs.length} 行计划，还没验收` : (p.notPlanned.includes(f.id) ? "计划里写明不验证" : "没有计划行");
		if (rs.length && rs.every(([, r]) => r.st === "ok")) { st = "ok"; ev = `${rs.map(([id]) => id).join(" ")} 验收通过`; }
		else if (rs.some(([, r]) => r.st === "bad")) { st = "bad"; ev = rs.filter(([, r]) => r.st === "bad").map(([id, r]) => `${id} ${r.why || "失败"}`).join("；"); }
		else if (rs.some(([, r]) => r.st === "run")) { st = "run"; ev = "验收中"; }
		return { ...f, st, ev };
	});
}
function progressView() { const out = {}; for (const m of Object.keys(CFG.modules)) { if (!progress[m]?.features?.length || !progress[m].planFile) try { loadModule(m); } catch (e) { console.error("module", m, e.message); continue; } const p = progress[m]; out[m] = { features: featureState(m), planFile: p.planFile, lastBy: p.lastBy || "", acceptedBy: p.acceptedBy || "", lastAt: p.lastAt || 0, lastOk: p.lastOk }; } return out; }
function pushProgress() { push("progress", progressView()); }

// ---------- delivery ----------
function deliver(sid, msg) {
	const q = inbox.get(sid) || []; q.push(msg); inbox.set(sid, q);
	const ps = pollers.get(sid) || []; pollers.delete(sid);
	for (const res of ps) { clearTimeout(res._t); json(res, 200, { messages: inbox.get(sid) }); }
	if (ps.length) inbox.set(sid, []);
}
function wakeWaiters(toRole, msg) {
	for (let i = waiters.length - 1; i >= 0; i--) {
		const w = waiters[i];
		const b = bots.get(w.sid);
		if (b && b.role === toRole && msg.seq > w.since) { clearTimeout(w.timer); waiters.splice(i, 1); json(w.res, 200, { replies: [withFiles(msg)] }); }
	}
}
function withFiles(m) { return { ...m, images: (m.images || []).map(i => ({ ...i, file: path.join(FILES, path.basename(i.url)) })) }; }
function send(from, to, text, extra = {}, images = []) {
	const target = findRole(to);
	const fromBot = from === "user" ? { role: "user" } : bots.get(from) || findRole(from) || { role: from };
	const item = addFeed({ kind: "msg", from: fromBot.role, fromLabel: roleLabel(fromBot), to: target ? target.role : to, toLabel: target ? roleLabel(target) : to, text, images: images.length ? images.map(({ file, ...v }) => v) : undefined, ...extra });
	if (!target) { addFeed({ kind: "note", text: `找不到 ${to}（它要先在 pi 里 /bot ${to}）`, tags: [fromBot.role] }); return { ok: false, error: `no session has role ${to}` }; }
	if (!target.waiting) deliver(target.sid, { seq: item.seq, from: fromBot.role, fromLabel: roleLabel(fromBot), text, images: images.map(i => ({ file: i.file, mime: i.mime, name: i.name })) });
	wakeWaiters(target.role, item);
	return { ok: true, seq: item.seq, delivered: !target.waiting };
}

// ---------- gate ----------
function runGate(sid, mod, caseName, code) {
	return new Promise(resolve => {
		const m = CFG.modules[mod];
		if (!m) return resolve({ ok: false, text: `config.json 里没有模块 ${mod}` });
		const b = bots.get(sid);
		const author = String(code || "").split("\\").join("/").match(/\/work\/([^/]+)\//)?.[1];   // work/<bot>/… is where a bot writes
		const owner = author ? findRole(author) : null;
		if (owner) owner.sims = (owner.sims || 0) + 1;
		const p = loadModule(mod);
		p.lastBy = owner?.role || ""; p.acceptedBy = b?.role || ""; p.lastAt = now();
		const caseRows = p.cases.find(c => c.name === caseName)?.rows || [];
		const before = Object.fromEntries(caseRows.map(id => [id, { st: p.rows[id].st, why: p.rows[id].why }]));
		for (const id of caseRows) p.rows[id].st = "run";
		pushProgress(); pushBots();
		const gid = ++seq;
		addFeed({ kind: "gate", gid, title: `门禁 · ${caseName}`, by: b?.role, tags: [b?.role, owner?.role].filter(Boolean), rows: [], status: "run" });
		// the judge is a clean copy of the committed dv-skills (HEAD), so nothing in a working tree can change it
		const codeWin = path.resolve(code || path.join(CFG.dvSkills, m.code.replace("{case}", caseName)));
		if (!fs.existsSync(codeWin)) { const g = feed.find(f => f.gid === gid); if (g) { g.status = "fail"; g.rows = [{ name: "case 文件", r: "bad", detail: "找不到 " + codeWin }]; push("feedUpdate", g); } for (const id of caseRows) Object.assign(p.rows[id], before[id]); pushProgress(); return resolve({ ok: false, text: "case 文件不存在：" + codeWin }); }
		const wsl = s => s.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, "/");
		const J = "/tmp/bot-hub/judge", rel = wsl(codeWin);
		const out = `/tmp/bot-hub/${mod}/${caseName}`;
		const run = `python3 skills/dv-shared/run_case.py ${m.dir} ${rel} --case ${caseName} --out ${out}`;
		const lock = `/tmp/bot-hub/${mod}.lock`;
		const script = [CFG.wslEnv, `rm -rf ${J} && mkdir -p ${J}`, `git -C ${wsl(CFG.dvSkills)} -c core.autocrlf=false archive HEAD | tar -x -C ${J}`, `cd ${J}`,
			`python3 tools/gate.py approve ${m.dir}/plan.json --lock ${lock} >/dev/null`,
			`python3 tools/gate.py check --plan ${m.dir}/plan.json --module ${m.dir} --code ${rel} --case ${caseName} --lock ${lock} --run '${run}'`].join(" && ");
		const t0 = now();
		const child = spawn("wsl.exe", ["-e", "bash", "-lc", script], { windowsHide: true });
		let text = "";
		child.stdout.on("data", d => { text += d; });
		child.stderr.on("data", d => { text += d; });
		const kill = setTimeout(() => child.kill(), 15 * 60_000);
		child.on("close", code => {
			clearTimeout(kill);
			const pass = code === 0 && /GATE PASS/.test(text);
			const rows = [];
			for (const line of text.split(/\r?\n/)) {
				let mm;
				if ((mm = line.match(/^-- (\w+): (.*)$/))) rows.push({ name: mm[1], r: /PASS|exit code 0/.test(mm[2]) ? "ok" : /not started/.test(mm[2]) ? "skip" : "bad", detail: mm[2] });
				else if ((mm = line.match(/^\s+(\w+\d+)\s+(PASS|FAIL|MISMATCH|NOT RUN|NOT TESTED)\s*(.*)$/))) {
					rows.push({ name: `check_log ${mm[1]}`, r: mm[2] === "PASS" ? "ok" : "bad", detail: mm[2] === "PASS" ? mm[3] : mm[2] });
					if (p.rows[mm[1]]) { p.rows[mm[1]].st = mm[2] === "PASS" ? "ok" : "bad"; p.rows[mm[1]].why = mm[2] === "PASS" ? "" : mm[2]; }
				} else if ((mm = line.match(/^GATE (judge|plan|work directory): (.*)$/))) rows.push({ name: mm[1], r: "bad", detail: mm[2] });
			}
			// rows check_log did not report keep what they had: a run stopped by an earlier check proves nothing about them
			for (const id of caseRows) if (p.rows[id].st === "run") Object.assign(p.rows[id], pass ? { st: "ok", why: "" } : before[id]);
			p.lastOk = pass;
			persist();
			const g = feed.find(f => f.gid === gid);
			if (g) { g.rows = rows; g.status = pass ? "pass" : "fail"; g.secs = Math.round((now() - t0) / 1000); g.raw = text.slice(-6000); persist(); push("feedUpdate", g); }
			pushProgress(); pushBots();
			resolve({ ok: pass, secs: Math.round((now() - t0) / 1000), text: text.slice(-6000) });
		});
	});
}

// ---------- http ----------
function json(res, code, v) { if (res.writableEnded) return; res.writeHead(code, { "content-type": "application/json; charset=utf-8" }); res.end(JSON.stringify(v)); }
function body(req) { return new Promise(r => { let s = ""; req.on("data", d => s += d); req.on("end", () => { try { r(s ? JSON.parse(s) : {}); } catch { r({}); } }); }); }
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const server = http.createServer(async (req, res) => {
	lastActivity = now();
	const u = new URL(req.url, "http://x");
	const origin = req.headers.origin;
	if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return json(res, 403, { error: "origin" });
	try {
		if (req.method === "GET" && (u.pathname === "/" || u.pathname.startsWith("/web/"))) {
			const f = path.join(HERE, "web", u.pathname === "/" ? "index.html" : u.pathname.slice(5));
			if (!f.startsWith(path.join(HERE, "web"))) return json(res, 404, {});
			res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
			return res.end(fs.readFileSync(f));
		}
		if (req.method === "GET" && u.pathname.startsWith("/files/")) {
			const f = path.join(FILES, path.basename(u.pathname));
			if (!fs.existsSync(f)) return json(res, 404, {});
			res.writeHead(200, { "content-type": IMG_MIME[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "max-age=86400", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
			return res.end(fs.readFileSync(f));
		}
		if (u.pathname === "/api/stream") {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
			res.write(`event: hello\ndata: {}\n\n`); sse.add(res); req.on("close", () => sse.delete(res)); return;
		}
		if (u.pathname === "/api/state") return json(res, 200, { bots: [...bots.values()].map(botView), feed: feed.slice(-600), todos, progress: progressView(), modules: Object.keys(CFG.modules) });
		if (u.pathname === "/api/hello" && req.method === "POST") {
			const b = await body(req);
			const old = bots.get(b.sid) || {};
			const fresh = { ...old, ...b, role: String(b.role || old.role || "").toLowerCase(), lastSeen: now(), state: old.state || "idle" };
			bots.set(b.sid, fresh); pushBots(); pushProgress();
			const lastNote = [...feed].reverse().find(f => f.kind === "note" && f.tags?.[0] === fresh.role && /上线|下线/.test(f.text));
			if ((!old.role || old.role !== fresh.role) && !(lastNote && /上线/.test(lastNote.text))) addFeed({ kind: "note", text: `${roleLabel(fresh)} 上线`, tags: [fresh.role] });
			return json(res, 200, { ok: true, modules: Object.keys(CFG.modules) });
		}
		if (u.pathname === "/api/bye" && req.method === "POST") {
			const b = await body(req); const x = bots.get(b.sid);
			if (x) { x.lastSeen = 0; x.state = "idle"; x.waiting = false; addFeed({ kind: "note", text: `${roleLabel(x)} 下线`, tags: [x.role] }); pushBots(); }
			return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/event" && req.method === "POST") {
			const { sid, ev } = await body(req); const b = bots.get(sid);
			if (!b) return json(res, 200, { ok: false, rehello: true });
			b.lastSeen = now();
			if (ev.type === "state") { b.state = ev.state; b.detail = ev.detail || ""; if (ev.task !== undefined) b.task = ev.task; pushBots(); }
			else if (ev.type === "tool") addFeed({ kind: "act", by: b.role, text: ev.text, err: !!ev.err, tags: [b.role] });
			else if (ev.type === "text") addFeed({ kind: "say", from: b.role, fromLabel: roleLabel(b), text: ev.text, tags: [b.role] });
			else if (ev.type === "user") addFeed({ kind: "msg", from: "user", fromLabel: "你", via: "pi", to: b.role, toLabel: roleLabel(b), text: ev.text });
			return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/poll") {
			const sid = u.searchParams.get("sid"); const b = bots.get(sid);
			if (!b) return json(res, 200, { rehello: true, messages: [] });
			b.lastSeen = now();
			const q = inbox.get(sid) || [];
			if (q.length) { inbox.set(sid, []); return json(res, 200, { messages: q }); }
			const wait = Math.min(25_000, Number(u.searchParams.get("wait") || 20_000));
			res._t = setTimeout(() => { const ps = pollers.get(sid) || []; pollers.set(sid, ps.filter(r => r !== res)); json(res, 200, { messages: [] }); }, wait);
			const ps = pollers.get(sid) || []; ps.push(res); pollers.set(sid, ps);
			req.on("close", () => clearTimeout(res._t));
			return;
		}
		if (u.pathname === "/api/send" && req.method === "POST") {
			const b = await body(req);
			let imgs = [];
			try { imgs = saveImages(b.images); } catch (e) { return json(res, 200, { ok: false, error: String(e.message) }); }
			return json(res, 200, send(b.from || "user", b.to, b.text || "", {}, imgs));
		}
		if (u.pathname === "/api/wait") {
			const sid = u.searchParams.get("sid"); const b = bots.get(sid);
			if (!b) return json(res, 200, { replies: [], error: "unknown session" });
			const since = Number(u.searchParams.get("since") || 0);
			const timeout = Math.min(30 * 60_000, Number(u.searchParams.get("timeout") || 600_000));
			const got = feed.filter(f => f.kind === "msg" && f.to === b.role && f.seq > since).map(withFiles);
			if (got.length) return json(res, 200, { replies: got });
			b.waiting = true; pushBots();
			const w = { sid, since, res, timer: setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); b.waiting = false; json(res, 200, { replies: [], timeout: true }); }, timeout) };
			const done = () => { b.waiting = false; pushBots(); };
			res.on("finish", done); res.on("close", () => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); clearTimeout(w.timer); } done(); });
			waiters.push(w); return;
		}
		if (u.pathname === "/api/seq") return json(res, 200, { seq });
		if (u.pathname === "/api/gate" && req.method === "POST") {
			const b = await body(req);
			req.setTimeout(0); res.setTimeout(0);
			return json(res, 200, await runGate(b.sid, b.module, b.case, b.code));
		}
		if (u.pathname === "/api/tell" && req.method === "POST") {
			const b = await body(req); const bot = bots.get(b.sid);
			let imgs = [];
			try { imgs = saveImages(b.images); } catch (e) { return json(res, 200, { ok: false, error: String(e.message) }); }
			const it = addFeed({ kind: "msg", from: bot?.role || "?", fromLabel: bot ? roleLabel(bot) : "?", to: "user", toLabel: "你", title: b.title || titleOf(b.text), autoTitle: !b.title, text: b.text || "", images: imgs.length ? imgs.map(({ file, ...v }) => v) : undefined, tags: [bot?.role] });
			return json(res, 200, { ok: true, seq: it.seq });
		}
		if (u.pathname === "/api/ask" && req.method === "POST") {
			const b = await body(req); const bot = bots.get(b.sid);
			let imgs = [];
			try { imgs = saveImages(b.images); } catch (e) { return json(res, 200, { ok: false, error: String(e.message) }); }
			const t = { id: "t" + (++seq), seq, kind: b.kind || "问题", title: titleOf(b.title || b.body, 60), body: b.body || "", images: imgs.map(({ file, ...v }) => v), from: bot?.role || "?", fromLabel: bot ? roleLabel(bot) : "?", module: b.module || bot?.module || "", options: b.options?.length ? b.options : ["同意", "不同意"], at: now(), done: false };
			todos.push(t); persist(); push("todo", t);
			addFeed({ kind: "note", text: `${t.fromLabel} 交给你：${t.title}`, tags: [t.from] });
			return json(res, 200, { ok: true, id: t.id, seq: t.seq });
		}
		if (u.pathname === "/api/answer" && req.method === "POST") {
			const b = await body(req); const t = todos.find(x => x.id === b.id);
			if (!t || t.done) return json(res, 200, { ok: false });
			let imgs = [];
			try { imgs = saveImages(b.images); } catch (e) { return json(res, 200, { ok: false, error: String(e.message) }); }
			t.done = true; t.choice = b.choice; t.answer = t.options[b.choice] ?? String(b.choice); t.note = b.note || ""; t.answerImages = imgs.map(({ file, ...v }) => v); t.answeredAt = now(); persist(); push("todo", t);
			const text = `【收件箱回复】${t.title}：${t.answer}${t.note ? "。" + t.note : ""}`;
			const r = send("user", t.from, text, { todo: t.id }, imgs);
			return json(res, 200, { ok: true, sent: r });
		}
		if (u.pathname === "/api/reset" && req.method === "POST") { feed = []; todos = []; progress = {}; persist(); push("reload", {}); return json(res, 200, { ok: true }); }
		json(res, 404, { error: "not found" });
	} catch (e) { json(res, 500, { error: String(e?.message || e) }); }
});
server.on("error", e => { console.error(String(e)); process.exit(1); });
server.listen(PORT, "127.0.0.1", () => console.log(`bot-hub http://127.0.0.1:${PORT}/`));
setInterval(() => {
	let changed = false;
	for (const b of bots.values()) { const alive = now() - b.lastSeen < 30_000; if (b._alive !== alive) { b._alive = alive; changed = true; } }
	if (changed) pushBots();
	if (now() - lastActivity > IDLE_EXIT_MS && !sse.size) process.exit(0);
	for (const r of sse) r.write(": ping\n\n");
}, 10_000).unref();
