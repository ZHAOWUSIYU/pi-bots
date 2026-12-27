import { botState, registerSession } from "./lib/state.mjs";
import { authorizeSchedule,admitSchedule,checkDelegation,checkManualTask,autonomyTaskGate,findAutomationTask,reserveTool,markAutomationBlocked,publicAutomation,autonomyFor } from "./lib/autonomy.mjs";
import { createGoal, editGoal, goalOf, goalTask, bindGoal, applyGoalProgress, pauseGoalTask, acceptGoal, publicGoal, supervisedGoals, goalToolGate } from "./lib/goals.mjs";
import { changeTask, recoveryFor } from "./lib/tasks.mjs";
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
import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scope, instruction, update } from "./lib/workspace.mjs";
import { openBotMemory, memoryRequest } from "./lib/bot-memory.mjs";
import { openScopedRag } from "./lib/scoped-rag.mjs";
import { openSuperGrowth } from "./lib/super-growth.mjs";
import { openTimeline } from "./lib/timeline.mjs";
import { NAME_RE, readDef, writeDef, listDefs, scanSkills } from "./lib/def.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BOT_HUB_PORT || 8815);
const DATA = process.env.BOT_HUB_DATA || path.join(HERE, "data");
const CFG_FILE = process.env.BOT_HUB_CONFIG || (fs.existsSync(path.join(HERE, "config.json")) ? path.join(HERE, "config.json") : path.join(HERE, "config.example.json"));
const CFG = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
const IDLE_EXIT_MS = 12 * 3600_000;
const DEFS = process.env.BOT_HUB_DEFS || path.join(HERE, "bots");
const DEFAULTS = path.join(HERE, "roles");   // what a new definition starts from
// skills a bot can be given besides the ones pi loads: config skillDirs (default: the skills of the dv-skills checkout)
const SKILL_DIRS = (CFG.skillDirs || (CFG.dvSkills ? [path.join(CFG.dvSkills, "skills")] : [])).map(d => path.resolve(d));
let extraSkills = []; let extraAt = 0;
function hubSkills() { if (Date.now() - extraAt > 30_000) { extraSkills = scanSkills(SKILL_DIRS); extraAt = Date.now(); } return extraSkills; }
fs.mkdirSync(DATA, { recursive: true });
const botMemory = openBotMemory(DATA);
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
let progress = {};
let members = {};                // bot name -> {sessionFile, removed, opening}
// progress: module -> {features:[{id,title,risk,rows:[..],st,ev}], cases:{}}
let seq = 0;
const sse = new Set();
let lastActivity = Date.now();

function load(name, dflt) { try { return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8")); } catch { return dflt; } }
function save(name, v) { fs.writeFileSync(path.join(DATA, name) + ".tmp", JSON.stringify(v)); fs.renameSync(path.join(DATA, name) + ".tmp", path.join(DATA, name)); }
feed = load("feed.json", []); todos = load("todos.json", []); progress = load("progress.json", {}); members = load("members.json", {});
// items from before titles were cleaned: give them a clean title once
for (const t of todos) if (/[#*`|]|\n/.test(t.title || "")) t.title = titleOf(t.title, 60);
const timeline = openTimeline(DATA, feed);
seq = Math.max(0, timeline.maxSeq(), ...feed.map(f => f.seq || 0), ...todos.map(t => t.seq || 0));
let dirty = false;
function persist() { dirty = true; }
setInterval(() => { if (!dirty) return; dirty = false; save("feed.json", feed.slice(-3000)); save("todos.json", todos); save("progress.json", progress); save("members.json", members); }, 1000).unref();

function now() { return Date.now(); }
function push(type, data) { const line = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of sse) r.write(line); }
function addFeed(item) {
	item.seq ??= ++seq; item.at = item.at || now();
	try {timeline.append(item);} catch(e){console.error("Timeline projection degraded:",e.message);}
	feed.push(item); if (feed.length > 4000) feed = feed.slice(-3000);
	persist(); push("feed", item); return item;
}
function botView(b) { return { runtimeModel: b.runtimeModel, waiting: !!b.waiting, activeTools: b.tools || null, sid: b.sid, role: b.role, module: b.module, name: b.name, state: b.state, detail: b.detail, task: b.task, alive: now() - b.lastSeen < 30_000, lastSeen: b.lastSeen, rounds: b.rounds || 0, sims: b.sims || 0, cwd: b.cwd }; }
// every defined bot, with the session it runs in if it does (the page lists these, not only the live ones)
function teamView() {
	const live = new Map(); for (const b of bots.values()) if (!live.has(b.role) || b.lastSeen > live.get(b.role).lastSeen) live.set(b.role, b);
	const activeByRole = new Map();
	for (const b of bots.values()) {
		if (now() - b.lastSeen >= 30_000) continue;
		if (!activeByRole.has(b.role)) activeByRole.set(b.role, []);
		activeByRole.get(b.role).push(b.sid);
	}
	const defs = listDefs(DEFS);
	const out = defs.map(d => { const b = live.get(d.name); const mem = members[d.name] || {}; return { ...(b ? botView(b) : { role: d.name, alive: false, state: "idle" }), cwd: b?.cwd || mem.sessions?.[0]?.cwd || "", sessionCount: mem.sessions?.length || (mem.sessionFile ? 1 : 0), lastMessage: timeline.last(d.name) ? { seq: timeline.last(d.name).seq, at: timeline.last(d.name).at, from: timeline.last(d.name).from, text: String(timeline.last(d.name).text || "").slice(0, 160), images: timeline.last(d.name).images?.length || 0 } : null, role: d.name, activeSids: activeByRole.get(d.name) || [], label: d.label || defaultLabel(d.name), color: d.color || "", shape: /^[0-4]$/.test(String(d.shape ?? "")) ? Number(d.shape) : null, note: d.note || "", goal: d.goal || "", model: d.model || "", tools: d.tools ?? null, skills: d.skills ?? null, removed: !!mem.removed, opening: !!mem.opening, sessionFile: mem.sessionFile || "", defined: true }; });
	for (const [role, b] of live) if (!defs.some(d => d.name === role)) out.push({ ...botView(b), label: defaultLabel(role), defined: false });
	return out;
}
function defaultLabel(role) { return role === "boss" ? "监管" : role === "user" ? "你" : String(role || "").toUpperCase(); }
function pushBots() { push("bots", teamView()); }
function roleLabel(b) { if (b.role === "boss" || b.role === "user") return defaultLabel(b.role); try { return readDef(DEFS, b.role)?.label || defaultLabel(b.role); } catch { return defaultLabel(b.role); } }

// ---------- the team: definitions, members, the pi window that hosts them ----------
// members.json: name -> {sessionFile, removed, opening}. The host is the pi session that ran /bot on;
// it opens and closes the bots' sessions (as background tabs in the same pi window).
let host = null;                 // {sid, lastSeen}
let catalog = null;              // what the host pi has: {tools:[{name,description}], skills:[{name,description}], models:["provider/id"]}
const hostQueue = [];            // commands for the host: {op:"open"|"close", name, sessionFile?}
const hostPollers = [];
function hostAlive() { return host && now() - host.lastSeen < 40_000; }
function hostCmd(cmd) {
	hostQueue.push(cmd);
	const ps = hostPollers.splice(0); for (const res of ps) { clearTimeout(res._t); json(res, 200, { cmds: hostQueue.splice(0) }); }
}
function seedDefs() {
	// first run: the supervisor, and DV-A from the old /bot dv-a, so nothing that worked is lost
	if (listDefs(DEFS).length) return;
	const seed = (name, file, extra) => { let prompt = ""; try { prompt = fs.readFileSync(path.join(DEFAULTS, file), "utf8"); } catch {} writeDef(DEFS, { name, ...extra, prompt }); };
	seed("boss", "boss.md", { label: "监管", note: "派活 · 验收", tools: ["read", "memory_search", "bash", "grep", "find", "ls", "run_gate", "create_bot", "update_bot", "remove_bot", "list_bots"] });
	seed("dv-a", "worker.md", { label: "DV-A", note: "写 case", tools: ["read", "memory_search", "bash", "edit", "write", "grep", "find", "ls"], skills: ["code-rules", "check-code"] });
}
function defError(d, isNew) {
	if (!NAME_RE.test(d.name || "")) return "名字只能用小写字母、数字和 -，字母开头，最多 24 个字符（例如 dv-b）";
	if (["user", "all", "on", "off"].includes(d.name)) return `${d.name} 不能当名字`;
	if (isNew && readDef(DEFS, d.name)) return `已经有 ${d.name} 了`;
	if (!String(d.prompt || "").trim()) return "系统提示词不能空";
	return "";
}
function cleanDef(b) {
	const list = v => v === undefined ? undefined : v === null ? null : (Array.isArray(v) ? v : String(v).split(",")).map(x => String(x).trim()).filter(Boolean);
	const shape = b.shape === undefined || b.shape === null ? undefined : (b.shape === "" ? "" : String(b.shape));
	return { name: String(b.name || "").trim().toLowerCase(), label: String(b.label || "").trim(), color: String(b.color || "").trim(), ...(shape === undefined ? {} : { shape: /^[0-4]$/.test(shape) ? shape : "" }), model: String(b.model || "").trim(), note: String(b.note || "").trim(), goal: String(b.goal || "").trim(), tools: list(b.tools), skills: list(b.skills), prompt: String(b.prompt || "") };
}
function openMember(name) {
	const m = members[name] ||= {}; m.removed = false; m.opening = true; persist();
	if (!hostAlive()) { m.opening = false; pushBots(); return { ok: false, error: "没有打开 Pi Bots 的 pi 窗口：先在 pi 里输入 /bot on" }; }
	hostCmd({ op: "open", name, sessionFile: m.sessionFile || "" }); pushBots();
	setTimeout(() => { if (m.opening) { m.opening = false; pushBots(); } }, 60_000).unref?.();
	return { ok: true };
}
function createBot(d, by) {
	const err = defError(d, true); if (err) return { ok: false, error: err };
	writeDef(DEFS, d); members[d.name] = { removed: false }; persist();
	addFeed({ kind: "note", text: `${by} 添加了 bot ${d.label || defaultLabel(d.name)}`, tags: [d.name] });
	const r = hostAlive()&&host.lazy?{ok:false,error:"已创建，发送第一条消息时唤醒 Pi 会话。"}:openMember(d.name); pushBots();
	return { ok: true, name: d.name, opened: r.ok, error: r.ok ? undefined : r.error };
}
function updateBot(d, by) {
	const old = readDef(DEFS, d.name); if (!old) return { ok: false, error: `没有 ${d.name}` };
	const merged = { ...old }; for (const k of ["label", "color", "shape", "model", "note", "goal", "tools", "skills", "prompt"]) if (d[k] !== undefined) merged[k] = d[k];
	const err = defError(merged, false); if (err) return { ok: false, error: err };
	writeDef(DEFS, merged);
	addFeed({ kind: "note", text: `${by} 改了 ${merged.label || defaultLabel(d.name)} 的定义（下一轮生效）`, tags: [d.name] });
	for (const b of bots.values()) if (b.role === d.name && b.lastSeen) deliverCtl(b.sid, { op: "def" });
	pushBots(); return { ok: true };
}
function removeBot(name, by) {
	if (!readDef(DEFS, name)) return { ok: false, error: `没有 ${name}` };
	const m = members[name] ||= {}; m.removed = true; m.opening = false; persist();
	if (hostAlive()) hostCmd({ op: "close", name, sessionFile: m.sessionFile || "" });
	addFeed({ kind: "note", text: `${by} 删除了 ${roleLabel({ role: name })}（定义和对话都留着，可以恢复）`, tags: [name] });
	pushBots(); return { ok: true };
}
// the definition as the bridge uses it: placeholders filled in
function defFor(role) {
	const d = readDef(DEFS, role); if (!d) return null;
	const label = d.label || defaultLabel(role);
	const fill = t => String(t || "").replaceAll("{role}", role).replaceAll("{name}", role).replaceAll("{label}", label).replaceAll("{module_note}", "").replaceAll("{module}", "").replaceAll("{hub}", HERE.split(path.sep).join("/")).replaceAll("{dvSkills}", CFG.dvSkills || "");
	const piSkills = new Set((catalog?.skills || []).filter(x => !x.extra).map(x => x.name));
	const generated=growth?.activeSkills(role)||[];
	const skillFiles = (d.skills || []).filter(n => !piSkills.has(n)).map(n => hubSkills().find(x => x.name === n)||generated.find(x=>x.name===n)).filter(Boolean);
	return { ...d, label, prompt: fill(d.prompt), skillFiles };
}
// a control message for a bot session (not shown to the model): e.g. its definition changed
function deliverCtl(sid, ctl) { deliver(sid, { seq: 0, ctl }); }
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
// v1 clients retain their messages until ack. A quiet poll retries outstanding deliveries.
const offered = new WeakSet();
// Record the receiving session in the same snapshot that removes the delivery.
function commitDelivery(sid, messages) {
	const ids = new Set(messages.map(m => m.id));
	const jobs = new Set(messages.map(m => m.taskId).filter(Boolean));
	const updates = [];
	const next = jobs.size ? tasks.map(t => {
		if (t.status !== "queued" || !jobs.has(t.id)) return t;
		const received = { ...t, status: "received", ownerSid: sid, updatedAt: now() };
		updates.push(received);
		return received;
	}) : tasks;
	const nextReceipts = new Map(receipts);
	for (const m of messages) if (m.clientRequestId && nextReceipts.has(m.clientRequestId)) {
		const r = nextReceipts.get(m.clientRequestId);
		nextReceipts.set(m.clientRequestId, { ...r, status: "received" });
	}
	snapshot(pending.filter(e => !ids.has(e.msg.id)), next, nextReceipts);
	for (const task of updates) push("task", task);
}
function takeInbox(sid) {
	const messages = inbox.get(sid) || [];
	if (bots.get(sid)?.ackV1) {
		const retained = messages.filter(m => !m.ctl);
		for (const m of retained) offered.add(m);
		inbox.set(sid, retained);
		return messages;
	}
	const work = messages.filter(m => !m.ctl);
	if (work.length) commitDelivery(sid, work);
	inbox.delete(sid);
	return messages;
}
function acknowledge(sid, ids) {
	const q = inbox.get(sid) || [];
	const accepted = new Set(q.filter(m => offered.has(m) && ids.has(m.id)).map(m => m.id));
	if (accepted.size) {
		commitDelivery(sid, q.filter(m => accepted.has(m.id)));
		inbox.set(sid, q.filter(m => !accepted.has(m.id)));
	}
	return accepted.size;
}
function deliver(sid, msg) {
	const q = inbox.get(sid) || []; q.push(msg); inbox.set(sid, q);
	const ps = pollers.get(sid);
	while (ps?.length) {
		const res = ps.shift(); clearTimeout(res._t);
		if (res.destroyed || res.writableEnded) continue;
		json(res, 200, { messages: takeInbox(sid) });
		break;
	}
	if (!ps?.length) pollers.delete(sid);
}
function endRequests(sid) {
	for (const res of pollers.get(sid) || []) {
		clearTimeout(res._t);
		json(res, 200, { messages: [], rehello: true });
	}
	pollers.delete(sid);
	for (const w of waiters.filter(w => w.sid === sid)) {
		waiters.splice(waiters.indexOf(w), 1);
		clearTimeout(w.timer);
		json(w.res, 200, { replies: [], interrupted: true });
	}
}
function withFiles(m) { return { ...m, images: (m.images || []).map(i => ({ ...i, file: path.join(FILES, path.basename(i.url)) })) }; }
// messages for a defined bot whose session is not up yet; handed over when it says hello
const held = new Map();          // role -> [message]
// Session ids change on restart. Rebuild routing by role, independently of feed retention.
const spool = "pending.json";
const saved = fs.existsSync(path.join(DATA, spool)) ? readJson(path.join(DATA, spool)) : { seq: 0, entries: [] };
let pending = saved.entries;
let tasks = saved.tasks ?? [];
let receipts = new Map(saved.receipts || []);
let team = saved.team ?? { projects: [], schedules: [] };
let growth = null, growthError = "未配置原 memory-rag 路径";
const memoryRoot=process.env.BOT_MEMORY_RAG_ROOT || CFG.memoryRagRoot;
const growthOwnerToken=process.env.BOT_GROWTH_OWNER_TOKEN||"";
const growthEnrollments=new Map(),growthPermits=new Map();
// Native standalone launcher is in the same trusted Hub process. Tickets are role-bound
// and never sent through public state or catalog.
export function enrollGrowthWorker(role){
	if(!NAME_RE.test(role)||!readDef(DEFS,role))throw Error("无效 Bot");
	const key=randomUUID()+randomUUID();growthEnrollments.set(role,key);return key;
}
function sameSecret(a,b){
	if(typeof a!=="string"||typeof b!=="string"||b.length<32)return false;
	const x=Buffer.from(a),y=Buffer.from(b);
	return x.length===y.length&&timingSafeEqual(x,y);
}
function growthOwnerAuthorized(req){
	const token=req.headers["x-pi-bots-owner-token"];
	if(growthOwnerToken.length<32||typeof token!=="string")return false;
	return sameSecret(token,growthOwnerToken);
}
if(memoryRoot) try {
	const rag=await openScopedRag({memoryRoot});
	growth=openSuperGrowth({dataDir:DATA,getTask:id=>tasks.find(t=>t.id===id),rag,
		hasRole:role=>!!readDef(DEFS,role)&&!members[role]?.removed,
		resolveSession:sid=>{const b=bots.get(sid);return b&&now()-b.lastSeen<30000?b.role:null;},
		hasProjectAccess:(role,id)=>!!team.projects.find(p=>p.id===id&&p.roles.includes(role))});
	growthError="";
} catch(e){growthError="原 memory-rag 不可用；请检查配置与经验目录";console.error("growth:",e.message);}
function reflectionSourceCheck(role,r,projectId){
	if(!growth||!r)return false;
	const valid=growth.reflectionSources(role,r.grantIds,projectId);
	return valid.ok&&JSON.stringify(valid.sources)===JSON.stringify(r.sources);
}
function goalRuntime(b){return !!(b&&sameSecret(b.growthEnrollment,growthEnrollments.get(b.role))&&b.growthSessionKey&&b.goalV1===1&&b.ackV1);}
function reflectionRuntime(b){
	return !!(b&&sameSecret(b.growthEnrollment,growthEnrollments.get(b.role))&&b.growthSessionKey&&b.reflectionV1===1);
}
function reflectionAccess(task,bot,{reserved=false}={}){
	const a=task?.automation;
	if(a?.impact!=="reflection-proposal"||task.role!==bot?.role||!reflectionRuntime(bot)||
		!task.ownerSid||task.ownerSid!==bot.sid||!reflectionSourceCheck(task.role,a.reflection,task.projectId))return {ok:false,reason:"反思授权、证据或接收会话不可用"};
	const checkTask=reserved?{...task,automation:{...a,usedToolCalls:Math.max(0,a.usedToolCalls-1)}}:task;
	return autonomyTaskGate(checkTask,team,{roles:availableRoles(),now:now()});
}
function reflectionInfo(role){
	const schedules=team.schedules.filter(s=>s.role===role&&s.reflection).slice(0,5).map(s=>{
		const previous=tasks.find(t=>t.scheduleId===s.id);
		const unchanged=previous?.status==="done"&&!previous.cancelledAt;
		return {id:s.id,nextAt:s.nextAt,minutes:s.minutes,limit:s.limit,runs:s.runs,paused:s.paused,grantCount:s.reflection.grantIds.length,
			state:s.paused?"已暂停":previous&&previous.status!=="done"?({queued:"已排队",received:"Pi 已接收",running:"反思中",review:"等待验收",blocked:"已阻塞"}[previous.status]||"等待处理"):s.runs>=s.limit?"已完成":!reflectionSourceCheck(role,s.reflection,s.projectId)?"经验授权已变更，待复核":unchanged?"来源未变，等待新授权":"等待受控运行",expiresAt:s.authorization?.expiresAt};
	});
	const recent=tasks.find(t=>t.role===role&&t.automation?.impact==="reflection-proposal");
	return {schedules,recent:recent?{id:recent.id,status:recent.cancelledAt?"cancelled":recent.status,updatedAt:recent.updatedAt,createdAt:recent.createdAt,checkpoint:recent.checkpoint||"",result:growth?.runResult(recent.id)}:null};
}
function growthSummary(role){
	if(!growth)return {enabled:false,reason:growthError,reflection:reflectionInfo(role)};
	const r=growth.owner({action:"list",role});
	if(!r.ok)return {enabled:false,reason:r.error};
	const c=r.candidates||[],skills=r.skills||[],grants=r.grants||[];
	const valid=grants.filter(g=>growth.reflectionSources(role,[g.id],g.projectId).ok);
	const themes=growth.owner({action:"listThemes",role}).themes||[];
	return {enabled:true,ownerMutation: growthOwnerToken.length>=32,grants:grants.length,candidates:c.length,validated:c.filter(x=>["validated","approved"].includes(x.status)).length,
		published:skills.filter(x=>x.activeVersion>0).length,updatedAt:Math.max(0,...c.map(x=>x.updatedAt||0))||null,
		themes:themes.length,reflection:reflectionInfo(role),
		experience:{verified:valid.length,needsReview:grants.length-valid.length,private:valid.filter(g=>!g.projectId).length,project:valid.filter(g=>g.projectId).length,
			themeCount:themes.length,freshThemes:themes.filter(t=>t.fresh).length,recentThemes:themes.slice().sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,3).map(t=>({title:t.fresh?t.title:"来源待复核的旧主题",updatedAt:t.updatedAt,fresh:t.fresh,sourceCount:t.sources.length})),
			updatedAt:Math.max(0,...grants.map(g=>g.grantedAt||0),...themes.map(t=>t.updatedAt||0))||null}};
}
seq = Math.max(seq, saved.seq);
function snapshot(entries, nextTasks = tasks, nextReceipts = receipts) {
	save(spool, { seq, entries, tasks: nextTasks, team, receipts: [...nextReceipts] });
	receipts = nextReceipts;
	tasks = nextTasks;
	pending = entries;
}
function availableRoles() {
	return teamView().filter(b => b.defined && !b.removed).map(b => b.role);
}
function tickSchedules() {
	for(const t of tasks) if(["queued","received","running"].includes(t.status)&&t.automation){
		const permit=t.automation?.reflection&&!reflectionSourceCheck(t.role,t.automation.reflection,t.projectId)?{ok:false,reason:"反思原经验或授权已变更"}:autonomyTaskGate(t,team,{roles:availableRoles(),now:now()});
		if(!permit.ok){
			const blocked=markAutomationBlocked(t,permit.reason,now());
			snapshot(pending,tasks.map(x=>x.id===t.id?blocked:x));
			push("task",blocked);
			for(const b of bots.values())if(b.role===t.role&&now()-b.lastSeen<30000)deliverCtl(b.sid,{op:"abort"});
		}
	}
	for (const s of team.schedules) {
		const live=findRole(s.role);
		if(s.reflection){
			if(!reflectionSourceCheck(s.role,s.reflection,s.projectId))continue;
			// Fixed explicit evidence set. Don't spend a second model turn on an already
			// accepted unchanged run; newly granted Dream evidence needs a new owner selection.
			if(tasks.some(t=>t.scheduleId===s.id&&t.status==="done"&&!t.cancelledAt))continue;
		}
		const runtimeReady=!!(live && now()-live.lastSeen<30000 && live.state==="idle" && live.ackV1 && live.autonomyV1===1 && live.runtimeModel && (!s.reflection||reflectionRuntime(live)) && !pending.some(e=>e.role===s.role));
		const permit=admitSchedule({team,schedule:s,tasks,roles:availableRoles(),now:now(),runtimeReady});
		if(!permit.ok){
			// Wake only an already owner-authorized due schedule. The schedule is not
			// dispatched until the newly started Pi reports actual model and guard.
			if(!runtimeReady&&hostAlive()&&host.lazy&&!members[s.role]?.opening&&(!live||now()-live.lastSeen>=30000)&&
				admitSchedule({team,schedule:s,tasks,roles:availableRoles(),now:now(),runtimeReady:true}).ok)openMember(s.role);
			continue;
		}
		const previous = team;
		const priorTasks = tasks;
		try {
			const task = changeTask([], { ...s, action: "create" }, null, availableRoles());
			Object.assign(task, permit.taskFields);
			const next = permit.nextSchedule;
			team = { ...team, schedules: team.schedules.map(x => x === s ? next : x) };
			const result = send("user", task.role, instruction(team, task), { taskId: task.id }, [], [task, ...tasks]);
			if (!result.ok) throw Error(result.error);
			push("task", task);
			push("team", team);
		} catch (err) {
			if (priorTasks === tasks) team = previous;
			s.paused = true;
			console.error("schedule", s.id, err.message);
			try { snapshot(pending); push("team", team); } catch (e) { console.error(e.message); }
		}
	}
}
function hold(role, msg) {
	offered.delete(msg);
	const q = held.get(role) || [];
	q.push(msg);
	held.set(role, q);
}
// Upgrade pre-ack snapshots once, before offering any migrated message.
if (pending.some(e => !e.msg.id)) {
	for (const { msg } of pending) msg.id ||= randomUUID();
	snapshot(pending);
}
for (const { role, msg, item } of pending) {
	if (item && !timeline.has(item.seq)) addFeed(item);
	hold(role, msg);
}

// An exiting session may still own unread work. Control messages belong to that session only.
function releaseInbox(bot) {
	endRequests(bot.sid);
	const q = inbox.get(bot.sid);
	if (!q) return;
	inbox.delete(bot.sid);
	for (const msg of q) if (!msg.ctl) hold(bot.role, msg);
	held.get(bot.role)?.sort((a, b) => a.seq - b.seq);
}

function routeHeld(bot) {
	if (!bot || now() - bot.lastSeen >= 30_000) return;
	const queued = held.get(bot.role);
	if (!queued?.length) return;
	held.delete(bot.role);
	for (const msg of queued) {if(msg.goalTaskId&&!goalRuntime(bot))hold(bot.role,msg);else deliver(bot.sid,msg);}
}

function send(from, to, text, extra = {}, images = [], nextTasks = tasks, request = null) {
	to = String(to || "").toLowerCase();
	const ongoing=findAutomationTask(tasks,to);
	if(ongoing&&extra.taskId!==ongoing.id)return {ok:false,error:"目标 Bot 有未结束的自动任务，请先验收或取消。"};
	const linked=goalTask(tasks,to);if(linked&&extra.taskId!==linked.id)return {ok:false,error:"目标 Bot 当前有未结束执行目标，请通过目标管理操作。"};
	const isGoal=nextTasks.some(t=>t.id===extra.taskId&&t.goalId);
	const candidate = isGoal?[...bots.values()].filter(b=>b.role===to&&goalRuntime(b)).sort((a,b)=>b.lastSeen-a.lastSeen)[0]:findRole(to);
	const target = candidate && now() - candidate.lastSeen < 30_000 ? candidate : null;
	const fromBot = from === "user" ? { role: "user" } : bots.get(from) || findRole(from) || { role: from };
	const defined = !target && NAME_RE.test(to) && readDef(DEFS, to);
	if ((!target && !defined) || members[to]?.removed) return { ok:false, error: `no bot named ${to}` };
	const item = { seq: ++seq, at: now(), kind: "msg", id: randomUUID(), from: fromBot.role, fromLabel: roleLabel(fromBot), to: target ? target.role : to, toLabel: target || defined ? roleLabel({ role: to }) : to, text, images: images.length ? images.map(({ file, ...v }) => v) : undefined, ...extra };
	const msg = { ...(request ? {clientRequestId:request.id} : {}), taskId: extra.taskId, ...(nextTasks.find(t=>t.id===extra.taskId)?.automation?{automationTaskId:extra.taskId}:{}), ...(nextTasks.find(t=>t.id===extra.taskId)?.goalId?{goalTaskId:extra.taskId,goalRunEpoch:nextTasks.find(t=>t.id===extra.taskId).plan.epoch}:{}), id: item.id, seq: item.seq, from: fromBot.role, fromLabel: roleLabel(fromBot), text,
		images: images.map(i => ({ file: i.file, mime: i.mime, name: i.name })) };
	const waiter = target && waiters.find(w => w.sid === target.sid && item.seq > w.since && !w.res.destroyed);
	const result = { ok:true, seq:item.seq, id:item.id, delivered:!!target && !waiter, held:!target, status:"accepted" };
	const nextReceipts = request ? new Map(receipts).set(request.id, { digest:request.digest, result, status:"accepted" }) : receipts;
	if (defined || (target && (!waiter || target.ackV1))) snapshot([...pending, { role: to, msg, ...(request ? {item} : {}) }], nextTasks, nextReceipts);
	else if (target && extra.taskId) {
		Object.assign(nextTasks[0], { ownerSid: target.sid, status: "received" });
		snapshot(pending, nextTasks, nextReceipts);
	} else if (request) snapshot(pending, nextTasks, nextReceipts);
	addFeed(item);
	if (!target && defined) {
		hold(to, msg);
		if (members[to]?.removed || !hostAlive()) addFeed({ kind: "note", text: `${roleLabel({ role: to })} 的会话没开着，消息先留着，它上线后会收到`, tags: [fromBot.role] });
		else if (!members[to]?.opening) openMember(to);
		return result;
	}
	if (!target) { addFeed({ kind: "note", text: `没有叫 ${to} 的 bot`, tags: [fromBot.role] }); return { ok: false, error: `no bot named ${to}` }; }
	if (!waiter) deliver(target.sid, msg);
	else if (target.ackV1) {
		// wait_reply has priority over a concurrent poll. Keep a retry copy.
		const q = inbox.get(target.sid) || [];
		q.push(msg);
		inbox.set(target.sid, q);
		offered.add(msg);
	}
	if (waiter) {
		waiters.splice(waiters.indexOf(waiter), 1);
		clearTimeout(waiter.timer);
		json(waiter.res, 200, { replies: [withFiles(item)] });
	}
	return result;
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
		if (!fs.existsSync(codeWin)) { const g = feed.find(f => f.gid === gid); if (g) { g.status = "fail"; g.rows = [{ name: "case 文件", r: "bad", detail: "找不到 " + codeWin }]; try{timeline.append(g);}catch(e){console.error("Timeline projection degraded:",e.message);} persist(); push("feedUpdate", g); } for (const id of caseRows) Object.assign(p.rows[id], before[id]); pushProgress(); return resolve({ ok: false, text: "case 文件不存在：" + codeWin }); }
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
			if (g) { g.rows = rows; g.status = pass ? "pass" : "fail"; g.secs = Math.round((now() - t0) / 1000); g.raw = text.slice(-6000); try{timeline.append(g);}catch(e){console.error("Timeline projection degraded:",e.message);} persist(); push("feedUpdate", g); }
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
		if (u.pathname === "/api/state") return json(res, 200, { personalMemory: 1, team, tasks, bots: teamView(), host: !!hostAlive(), feed: feed.slice(-600), previews:[...bots.values()].filter(b=>b.preview&&now()-b.lastSeen<30000).map(b=>b.preview), todos, progress: progressView(), modules: Object.keys(CFG.modules) });
		if (req.method === "GET" && ["/api/bot/timeline", "/api/bot/inspector"].includes(u.pathname)) {
			res.setHeader("cache-control", "no-store");
			const role = u.searchParams.get("role") || "";
			const def = NAME_RE.test(role) && readDef(DEFS, role);
			if (!def || members[role]?.removed) return json(res, 404, { ok:false, error:"Bot 不存在或已移除" });
			if (u.pathname.endsWith("/timeline")) {
				const mode = u.searchParams.get("mode") || "chat";
				if (!["chat","activity"].includes(mode)) return json(res, 400, { ok:false, error:"无效视图" });
				const before = u.searchParams.has("before") ? Number(u.searchParams.get("before")) : Infinity;
				if (before !== Infinity && (!Number.isSafeInteger(before) || before < 1)) return json(res, 400, { ok:false, error:"无效游标" });
				return json(res, 200, {ok:true,role,mode,...timeline.page(role, {before,limit:Number(u.searchParams.get("limit") || 60),mode})});
			}
			const section = u.searchParams.get("section") || "";
			if (!["","memory","lesson","role"].includes(section)) return json(res, 400, {ok:false,error:"无效分类"});
			const rows = botMemory.change(role, {action:"list"}).rows;
			const mine = rows.filter(r => r.scope === "private" && r.role === role);
			const member = members[role];
			return json(res, 200, {ok:true,role,
				counts:{memory:mine.filter(r=>r.kind==="memory").length, lesson:mine.filter(r=>r.kind==="lesson").length},
				updatedAt:{memory:mine.find(r=>r.kind==="memory")?.at || null,lesson:mine.find(r=>r.kind==="lesson")?.at || null},
				pendingMessages:pending.filter(e=>e.role===role).length,
				autonomy:autonomyFor(team,role), automation:publicAutomation(findAutomationTask(tasks,role),team,now()), growth:growthSummary(role), executionGoal:publicGoal(team,role,tasks), supervisedGoals:supervisedGoals(team,role,tasks), goalOwnerConfigured:growthOwnerToken.length>=32,
				sessions:(member?.sessions || []).slice(0,5).map(s=>({sid:s.sid,cwd:s.cwd,connectedAt:s.connectedAt})),
				...(section === "role" ? {prompt:def.prompt} : {}),
				...(section === "memory" || section === "lesson" ? {rows:mine.filter(r=>r.kind===section).slice(0,6)} : {})
			});
		}
		// Separate local owner UI from session operations. Never stream private profiles via SSE/state.
		if (u.pathname === "/api/memory" && req.method === "POST") {
			res.setHeader("cache-control", "no-store");
			const b = await body(req);
			if (!b || typeof b.role !== "string" || !NAME_RE.test(b.role) || !readDef(DEFS, b.role) || members[b.role]?.removed)
				return json(res, 400, { ok: false, error: "Bot 不存在或已移除" });
			const result = botMemory.change(b.role, b);
			if (result.ok && b.action !== "list") push("memoryChanged", { role: b.role });
			return json(res, 200, result);
		}
		if (u.pathname === "/api/bot/memory" && req.method === "POST") {
			res.setHeader("cache-control", "no-store");
			const b = await body(req);
			const bot = bots.get(b?.sid);
			if (!bot || (b.role !== undefined && bot.role !== b.role) || now() - bot.lastSeen >= 30_000 || !NAME_RE.test(bot.role) || !readDef(DEFS, bot.role) || members[bot.role]?.removed)
				return json(res, 403, { ok: false, error: "会话不可用" });
			if (b.action === "context") return json(res, 200, { ok: true, role: bot.role,
				...botMemory.context(bot.role, typeof b.prompt === "string" ? b.prompt : "") });
			const result = botMemory.change(bot.role, b, "bot");
			if (result.ok && b.action === "add") push("memoryChanged", { role: bot.role });
			return json(res, 200, result);
		}
		if (u.pathname === "/api/bot/state" && req.method === "POST") {
			const { sid,sessionKey } = await body(req);
			const bot = bots.get(sid);
			if (!bot || now() - bot.lastSeen >= 30_000) return json(res, 200, { ok: false, rehello: true });
			const def = NAME_RE.test(bot.role) && defFor(bot.role);
			if (!def) return json(res, 200, { ok: false, error: "Bot 定义不存在" });
			const goalAuth=goalRuntime(bot)&&sameSecret(sessionKey,bot.growthSessionKey);
			return json(res,200,{ok:true,...botState(bot,def,members[bot.role],teamView(),goalAuth?tasks:tasks.filter(t=>!t.goalId),pending,todos),executionGoal:goalAuth?publicGoal(team,bot.role,tasks,bot.sid):null,supervisedGoals:goalAuth?supervisedGoals(team,bot.role,tasks):[]});
		}
		if(u.pathname==="/api/goals"&&req.method==="POST"){
			res.setHeader("cache-control","no-store");
			if(!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"仅 Owner 可操作执行目标"});
			const input=await body(req);
			try{
				if(input.action==="create"||input.action==="edit"){
					const result=input.action==="create"?createGoal(team,tasks,input,availableRoles()):editGoal(team,input,availableRoles());
					const old=team;team=result.team;try{snapshot(pending);}catch(e){team=old;throw e;}push("team",team);push("goal",{role:result.goal.role});
					return json(res,200,{ok:true,goal:publicGoal(team,result.goal.role,tasks),duplicate:result.duplicate===true});
				}
				const goal=goalOf(team,input.id);
				if(!goal||goal.revision!==input.revision)throw Error("目标不存在或版本已变更");
				if(input.action==="start"){
					if(goal.taskId)return json(res,200,{ok:true,goal:publicGoal(team,goal.role,tasks),duplicate:true});
					if(tasks.some(t=>t.role===goal.role&&t.status!=="done"))throw Error("Bot 尚有未结束的任务");
					scope(team,goal.projectId,goal.role);
					if(goal.supervisor&&goal.projectId)scope(team,goal.projectId,goal.supervisor);
					let task=bindGoal(changeTask(tasks,{action:"create",role:goal.role,goal:goal.objective,criteria:goal.criteria.map(c=>c.id+" "+c.text).join("；")},null,availableRoles()),goal);
					checkManualTask(team,task);
					const before=team;team={...team,goals:team.goals.map(g=>g===goal?{...g,taskId:task.id,updatedAt:now()}:g)};
					try{const result=send("user",task.role,instruction(team,task),{taskId:task.id},[],[task,...tasks]);if(!result.ok)throw Error(result.error);}catch(e){if(!tasks.some(t=>t.id===task.id))team=before;throw e;}
					push("task",task);push("goal",{role:goal.role});return json(res,200,{ok:true,goal:publicGoal(team,goal.role,tasks)});
				}
				if(input.action==="accept"){
					scope(team,goal.projectId,goal.role);
					const result=acceptGoal(team,tasks,input),old=team;team=result.team;
					try{snapshot(pending,tasks.map(t=>t.id===result.task.id?result.task:t));}catch(e){team=old;throw e;}
					if(!result.duplicate){push("task",result.task);push("goal",{role:goal.role});}
					return json(res,200,{ok:true,goal:publicGoal(team,goal.role,tasks),duplicate:!!result.duplicate});
				}
				if(input.action==="pause"||input.action==="cancel"){
					const old=tasks.find(t=>t.id===goal.taskId);
					if(!old||old.revision!==input.taskRevision||input.confirm!==true||old.status==="done")throw Error("请核对当前任务版本并明确确认");
					const task=input.action==="pause"?pauseGoalTask(old):{...old,status:"done",cancelledAt:now(),revision:old.revision+1,updatedAt:now(),history:[...old.history,{status:"cancelled",at:now(),checkpoint:old.checkpoint}]};
					const cancelled=new Set(pending.filter(e=>e.msg.taskId===task.id).map(e=>e.msg.id));
					snapshot(pending.filter(e=>!cancelled.has(e.msg.id)),tasks.map(t=>t.id===task.id?task:t));
					for(const [sid,q] of inbox)inbox.set(sid,q.filter(m=>!cancelled.has(m.id)));
					for(const [role,q] of held)held.set(role,q.filter(m=>!cancelled.has(m.id)));
					for(const bot of bots.values())if(bot.role===task.role&&now()-bot.lastSeen<30000)deliverCtl(bot.sid,{op:"abort"});
					push("task",task);push("goal",{role:goal.role});return json(res,200,{ok:true,goal:publicGoal(team,goal.role,tasks)});
				}
				throw Error("未知目标操作");
			}catch(e){return json(res,400,{ok:false,error:e.message||"目标操作失败"});}
		}
		if(u.pathname==="/api/growth/reflect"&&req.method==="POST"){
			res.setHeader("cache-control","no-store");
			if(!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"仅 Owner 可授权反思"});
			if(!growth)return json(res,503,{ok:false,error:growthError});
			const input=await body(req);
			try{
				if(input.action==="eligible"){
					const role=input.role;
					if(!availableRoles().includes(role))throw Error("无效 Bot");
					const r=growth.owner({action:"list",role});
					const grants=(r.grants||[]).slice(-100).filter(g=>growth.reflectionSources(role,[g.id],g.projectId).ok).map(g=>({id:g.id,experienceId:g.experienceId,projectId:g.projectId,taskId:g.taskId,scope:g.scope}));
					return json(res,200,{ok:true,grants,...reflectionInfo(role)});
				}
				if(input.action==="pause"){
					const old=team.schedules.find(s=>s.id===input.id&&s.reflection&&s.role===input.role);
					if(!old||input.confirm!==true)throw Error("请选择反思计划并确认");
					const prior=team;team={...team,schedules:team.schedules.map(s=>s===old?{...s,paused:true}:s)};
					try{snapshot(pending);}catch(e){team=prior;throw e;}push("team",team);return json(res,200,{ok:true});
				}
				if(!["run","schedule"].includes(input.action)||input.confirm!==true||!availableRoles().includes(input.role))throw Error("请选择 Bot 和明确授权的经验");
				const role=input.role,projectId=input.projectId||null;
				if(!Array.isArray(input.grantIds)||input.grantIds.length<1||input.grantIds.length>8)throw Error("请明确选择 1–8 条原经验");
				const grantIds=[...input.grantIds].sort();
				const evidence=growth.reflectionSources(role,grantIds,projectId);
				if(!evidence.ok)throw Error(evidence.error);
				const at=now(),minutes=input.action==="run"?0:Number(input.minutes),limit=input.action==="run"?1:Number(input.limit||1),nextAt=input.action==="run"?at:Number(input.nextAt);
				const r={grantIds,sources:evidence.sources};
				if(team.schedules.some(s=>s.reflection&&s.role===role&&!s.paused&&(s.runs<s.limit||tasks.some(t=>t.scheduleId===s.id&&t.status!=="done"))&&JSON.stringify(s.reflection)===JSON.stringify(r)&&!tasks.some(t=>t.scheduleId===s.id&&t.status==="done"&&!t.cancelledAt)))throw Error("相同反思已在队列或计划中");
				const schedule=authorizeSchedule(team,{id:randomUUID(),role,projectId:projectId||undefined,goal:"整理已核证 Dream 经验中的可复用流程",criteria:"核对原经验、主题和既有 Skill；提交有来源的增量主题、最多一个候选或如实无变化",minutes,limit,nextAt,runs:0,paused:false,reflection:r},{autonomy:{level:3,impact:"reflection-proposal",maxToolCalls:Math.min(Number(input.maxToolCalls||20),32),maxMinutes:Math.min(Number(input.maxMinutes||5),15)}},null,at);
				const old=team;team={...team,schedules:[schedule,...team.schedules]};try{snapshot(pending);}catch(e){team=old;throw e;}
				push("team",team);tickSchedules();
				return json(res,200,{ok:true,scheduleId:schedule.id,...reflectionInfo(role)});
			}catch(e){return json(res,400,{ok:false,error:e.message||"反思配置失败"});}
		}
		if(u.pathname==="/api/growth/enroll"&&req.method==="POST"){
			res.setHeader("cache-control","no-store");
			if(!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"仅 Owner 可注册成长会话"});
			const {role}=await body(req);
			return json(res,200,{ok:true,role,key:enrollGrowthWorker(role)});
		}
		if (["/api/growth","/api/bot/growth"].includes(u.pathname) && req.method==="POST"){
			res.setHeader("cache-control","no-store");
			if(!growth)return json(res,503,{ok:false,error:growthError});
			if(u.pathname==="/api/growth"&&!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"Owner 成长操作需配置独立授权令牌"});
			const input=await body(req);
			if(u.pathname==="/api/bot/growth"){
				const b=bots.get(input.sid);
				if(!b||!sameSecret(input.sessionKey,b.growthSessionKey)||!sameSecret(b.growthEnrollment,growthEnrollments.get(b.role)))return json(res,403,{ok:false,error:"成长会话未授权"});
			}
			let result;
			if(u.pathname==="/api/growth"){
				result=growth.owner(input);
				const changedRole=result.candidate?.role||result.skill?.role||result.grant?.role;
				if(result.ok&&changedRole)push("growth",{role:changedRole});
			}
			else{
				const bot=bots.get(input.sid),task=findAutomationTask(tasks,bot.role);
				if(task||input.automationTaskId||input.permit){
					const auth=reflectionAccess(task,bot,{reserved:true});
					const permit=growthPermits.get(input.permit);growthPermits.delete(input.permit);
					const digest=createHash("sha256").update(JSON.stringify(input.request||{})).digest("hex");
					if(!auth.ok||input.automationTaskId!==task?.id||!permit||permit.taskId!==task.id||permit.sid!==bot.sid||permit.digest!==digest||permit.expiresAt<now())return json(res,403,{ok:false,error:auth.reason||"反思调用未授权或已使用"});
					const a=task.automation,run={taskId:task.id,projectId:task.projectId||null,grantIds:a.reflection.grantIds,reads:a.reflectionReads||[],artifacts:a.reflectionArtifacts||[]};
					result=growth.session(input.sid,input.request,run);
					if(result.ok&&input.request.action==="readExperience"){
						const updated={...task,automation:{...a,reflectionReads:[...new Set([...run.reads,input.request.grantId])]}};
						snapshot(pending,tasks.map(t=>t.id===task.id?updated:t));
					}else if(result.ok&&input.request.action==="artifact"){
						const read={skill:input.request.skill,version:result.artifact.version,hash:result.artifact.hash};
						const updated={...task,automation:{...a,reflectionArtifacts:[...run.artifacts.filter(x=>x.skill!==read.skill),read]}};
						snapshot(pending,tasks.map(t=>t.id===task.id?updated:t));
					}
					if(result.ok&&["upsertTheme","propose"].includes(input.request.action))push("growth",{role:bot.role});
				}else result=growth.session(input.sid,input.request);
			}
			return json(res,result.ok?200:400,result);
		}
		if (u.pathname === "/api/autonomy/guard" && req.method === "POST") {
			const input=await body(req),bot=bots.get(input.sid);
			if(!bot||now()-bot.lastSeen>=30000||!readDef(DEFS,bot.role)||members[bot.role]?.removed)return json(res,403,{ok:false,error:"会话不可用"});
			const task=findAutomationTask(tasks,bot.role);
			if(input.action==="status"){
				const a=publicAutomation(task,team,now());
				if(a?.impact==="reflection-proposal"&&(!reflectionRuntime(bot)||!reflectionSourceCheck(task.role,task.automation.reflection,task.projectId)))a.reason="反思原经验、授权或运行时不可用";
				const linked=goalTask(tasks,bot.role);
				return json(res,200,{ok:true,automation:a,goal:linked?{taskId:linked.id,epoch:linked.plan.epoch,status:linked.status}:null});
			}
			if(input.action!=="tool")return json(res,400,{ok:false,error:"无效操作"});
			if(input.automationTaskId&&task?.id!==input.automationTaskId)return json(res,403,{ok:false,reason:"原自动任务已结束"});
			const linked=goalTask(tasks,bot.role);
			if(input.goalTaskId||linked){
				if(!linked||!goalRuntime(bot)||!sameSecret(input.sessionKey,bot.growthSessionKey))return json(res,403,{ok:false,reason:"原目标任务已结束或会话未绑定"});
				const g=goalOf(team,linked.goalId);if(g?.projectId&&!team.projects.some(p=>p.id===g.projectId&&p.roles.includes(linked.role)))return json(res,403,{ok:false,reason:"目标项目权限已撤销"});
				const guard=goalToolGate(linked,g,bot,input);
				if(guard.task)snapshot(pending,tasks.map(t=>t.id===guard.task.id?guard.task:t));
				return json(res,200,{ok:guard.ok,reason:guard.reason});
			}
			if(task?.automation?.reflection&&input.tool==="super_growth"){
				const auth=reflectionAccess(task,bot);
				if(!auth.ok||input.automationTaskId!==task.id||!sameSecret(input.sessionKey,bot.growthSessionKey))return json(res,403,{ok:false,reason:auth.reason||"反思会话绑定无效"});
			}
			const guard=reserveTool(task,team,{role:bot.role,tool:input.tool,input:input.input,roles:availableRoles(),now:now()});
			if(guard.task)snapshot(pending,tasks.map(t=>t.id===guard.task.id?guard.task:t));
			let permit;
			if(guard.ok&&task?.automation?.reflection&&input.tool==="super_growth"){
				permit=randomUUID()+randomUUID();const at=now();
				for(const [k,v] of growthPermits)if(v.expiresAt<at)growthPermits.delete(k);
				growthPermits.set(permit,{taskId:task.id,sid:bot.sid,digest:createHash("sha256").update(JSON.stringify(input.input?.request||{})).digest("hex"),expiresAt:at+10000});
			}
			return json(res,200,{ok:guard.ok,reason:guard.reason,permit});
		}
		if (u.pathname === "/api/interrupt" && req.method === "POST") {
			const { sid } = await body(req);
			const bot = bots.get(sid);
			if (!bot || now() - bot.lastSeen >= 30000 || bot.state === "idle")
				return json(res, 409, { error: "会话已离线或空闲" });
			deliverCtl(sid, { op: "abort" });
			addFeed({ kind: "note", text: "已请求中断 " + roleLabel(bot) + " 当前执行，请核对已产生的结果。", tags: [bot.role] });
			return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/team" && req.method === "POST") {
			const input = await body(req);
			if(team.schedules.some(s=>s.id===input.id&&s.reflection)&&!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"反思计划需要 Owner 成长授权"});
			const bot = bots.get(input.sid);
			if (input.sid !== undefined && (!bot || now() - bot.lastSeen >= 30000)) return json(res, 400, { error: "请重连 Bot" });
			let result;
			try { result = update(team, input, bot?.role, availableRoles(), tasks); }
			catch (e) { return json(res, 400, { error: e.message }); }
			const { team: next, notice, ...data } = result;
			if (next) {
				const old = team;
				team = next;
				try { snapshot(pending); } catch (e) { team = old; throw e; }
				push("team", team);
				if (notice) send(bot?.sid || "user", data.message.target, notice);
			}
			return json(res, 200, { ok: true, ...data });
		}
		if (u.pathname === "/api/tasks" && req.method === "POST") {
			const input = await body(req);
			const bot = input.sid !== undefined ? bots.get(input.sid) : null;
			if (input.sid !== undefined && (!bot || now() - bot.lastSeen >= 30_000)) return json(res, 400, { error: "请重新连接 Bot" });
			const actor = bot ? bot.role : null;
			const linkedOld=tasks.find(t=>t.id===input.id&&t.goalId);
			if(linkedOld&&input.action!=="list"){
				const g=goalOf(team,linkedOld.goalId);
				if(g?.projectId&&!team.projects.some(p=>p.id===g.projectId&&p.roles.includes(linkedOld.role)))return json(res,403,{ok:false,error:"目标项目权限已撤销"});
				if(!actor&&!growthOwnerAuthorized(req))return json(res,403,{ok:false,error:"执行目标操作需要 Owner 成长授权令牌"});
				if(actor&&(!goalRuntime(bot)||!sameSecret(input.sessionKey,bot.growthSessionKey)||input.goalRunEpoch!==linkedOld.plan.epoch))return json(res,403,{ok:false,error:"目标执行会话或轮次未授权"});
				if(input.action==="resume"){
					const prior=bots.get(linkedOld.ownerSid);
					if(prior&&now()-prior.lastSeen<30000&&prior.state!=="idle")return json(res,409,{ok:false,error:"原执行仍在工作，请暂停后等待结束"});
				}
			}
			if(input.action==="cancel"){
				const old=tasks.find(t=>t.id===input.id);
				if(actor||!old?.automation||old.status==="done"||old.revision!==input.revision)return json(res,400,{ok:false,error:"仅 Owner 可取消当前自动任务"});
				const task={...old,status:"done",cancelledAt:now(),revision:old.revision+1,updatedAt:now(),history:[...old.history,{status:"cancelled",at:now(),checkpoint:old.checkpoint}]};
				const cancelled=new Set(pending.filter(e=>e.msg.taskId===task.id).map(e=>e.msg.id));
				snapshot(pending.filter(e=>!cancelled.has(e.msg.id)),tasks.map(t=>t.id===task.id?task:t));
				for(const [sid,q] of inbox)inbox.set(sid,q.filter(m=>!cancelled.has(m.id)));
				for(const [role,q] of held)held.set(role,q.filter(m=>!cancelled.has(m.id)));
				for(const b of bots.values())if(b.role===task.role&&now()-b.lastSeen<30000)deliverCtl(b.sid,{op:"abort"});
				push("task",task);return json(res,200,{ok:true,task});
			}
			if (input.action === "list") return json(res, 200, { ok: true,
				tasks: tasks.filter(t => (!t.goalId||!bot||(goalRuntime(bot)&&sameSecret(input.sessionKey,bot.growthSessionKey))) && (!bot || t.role === actor || (actor === "boss" && tasks.some(parent=>parent.id===t.parentId && parent.role===actor))) && (input.id ? t.id === input.id : t.status !== "done")) });
			const dispatch = ["create", "resume", "delegate"].includes(input.action);
			const roles = dispatch ? teamView().filter(b => b.defined && !b.removed).map(b => b.role) : [];
			let task;
			try {
				if (input.action === "delegate") {
					const parent = tasks.find(t => t.id === input.id);
					if(parent?.goalId)throw Error("此版目标执行仅限本 Bot，不能转派扩展权限");
					if (actor !== "boss" || parent?.role !== actor || parent.ownerSid !== bot.sid ||
						parent.status !== "running" || parent.revision !== input.revision || input.role === actor)
						throw Error("主管仅可拆分自己正在执行的最新任务");
					checkDelegation(team,parent,input.role);
					const children = tasks.filter(t => t.parentId === parent.id);
					if (children.length >= 8 || children.some(t => t.role === input.role && t.goal === input.goal?.trim()))
						throw Error("重复委派或已达到 8 个子任务上限");
					task = changeTask(tasks, { ...input, action: "create" }, null, roles);
					Object.assign(task, { parentId: parent.id, projectId: parent.projectId });
				} else task = changeTask(tasks, input, actor, roles);
				if(linkedOld)task=applyGoalProgress(linkedOld,task,input,goalOf(team,linkedOld.goalId),actor);
				if (input.action === "create") task.projectId = input.projectId || undefined;
				if (dispatch) {
					scope(team,task.projectId,task.role);
					if(task.automation) {
						if(task.automation.reflection&&!reflectionSourceCheck(task.role,task.automation.reflection,task.projectId))throw Error("反思授权已变更");
						const permit=autonomyTaskGate(task,team,{roles,resume:true});if(!permit.ok)throw Error(permit.reason);
					} else {if(findAutomationTask(tasks,task.role))throw Error("此 Bot 有未结束的自动任务，请先验收或取消");if(!task.goalId&&goalTask(tasks,task.role))throw Error("此 Bot 有未结束的执行目标");checkManualTask(team,task);}
				}
				if(bot&&task.automation?.reflection&&input.action==="review"){
					const actual=growth?.runResult(task.id)||{themes:[],candidates:[]};
					task.reflectionResult=actual;
				}
				if(bot&&task.automation&&["running","review"].includes(input.action)){
					const permit=autonomyTaskGate({...task,status:"running",automation:{...task.automation,usedToolCalls:Math.max(0,task.automation.usedToolCalls-1)}},team,{roles:availableRoles()});if(!permit.ok)throw Error(permit.reason);
				}
				if (["review", "accept"].includes(input.action) && tasks.some(t => t.parentId === task.id && !["review","done"].includes(t.status)))
					throw Error("仍有子任务未交付");
				if (input.action === "resume" && tasks.some(t => t.id === task.parentId && t.status === "done"))
					throw Error("主管任务已验收");
				if (dispatch && !roles.includes(task.role)) throw new Error("请先恢复该 Bot");
			} catch (e) { return json(res, 400, { error: e.message }); }
			// A progress report can race the HTTP ACK. Only its actual recipient
			// may consume the assignment, atomically with that first checkpoint.
			const delivery = bot && pending.find(e => e.msg.taskId === task.id);
			if (delivery && (!inbox.get(bot.sid)?.includes(delivery.msg) || !offered.has(delivery.msg)))
				return json(res, 409, { error: "指令未交给当前会话，请重新核对任务" });
			const next = [task, ...tasks.filter(t => t.id !== task.id)];
			if (dispatch) {
				if (pending.some(e => e.msg.taskId === task.id)) return json(res, 409, { error: "原指令尚未确认，请等待 Bot 接收" });
				const result = send(bot?.sid || "user", task.role, instruction(team, task), { taskId: task.id }, [], next);
				if (!result.ok) return json(res, 400, result);
			} else if (delivery) {
				snapshot(pending.filter(e => e !== delivery), next);
				inbox.set(bot.sid, inbox.get(bot.sid).filter(m => m !== delivery.msg));
			} else snapshot(pending, next);
			if (task.parentId && ["blocked","review"].includes(task.status))
				send(bot.sid, "boss", "子任务 " + task.id + " " + task.status + "：" + task.checkpoint + "。用 task_progress list 查询详情并检查上级任务 " + task.parentId + "，汇总后提交。");
			push("task", task);if(task.goalId)push("goal",{role:task.role});
			return json(res, 200, { ok: true, task });
		}
		// ---- the team ----
		if (u.pathname === "/api/def/session") return json(res, 200, { ok: true, def: defFor(String(u.searchParams.get("name") || "")) });
		if (u.pathname === "/api/def" && req.method === "GET") {
			const n = u.searchParams.get("name") || "";
			const d = readDef(DEFS, n);
			if (d) return json(res, 200, { ok: true, def: d });
			// a template for a new bot: the member role text
			let prompt = ""; try { prompt = fs.readFileSync(path.join(DEFAULTS, "worker.md"), "utf8"); } catch {}
			return json(res, 200, { ok: true, def: { name: n, prompt, tools: ["read", "bash", "edit", "write", "grep", "find", "ls"], skills: [] }, fresh: true });
		}
		if (u.pathname === "/api/catalog") {
			const c=catalog||{tools:[],skills:[],models:[]},role=u.searchParams.get("role")||"";
			const have=new Set(c.skills.map(x=>x.name));
			const extras=hubSkills().filter(x=>!have.has(x.name)).map(x=>({name:x.name,description:x.description,extra:true,from:x.dir}));
			for(const x of extras)have.add(x.name);
			const generated=(growth?.activeSkills(role)||[]).filter(x=>!have.has(x.name)).map(x=>({name:x.name,description:x.description,extra:true,from:"已审核的当前 Bot Skill · v"+x.version}));
			return json(res,200,{ok:true,...c,skills:[...c.skills,...extras,...generated]});
		}
		if (u.pathname === "/api/bot/create" && req.method === "POST") { const b = await body(req); return json(res, 200, createBot(cleanDef(b), "你")); }
		if (u.pathname === "/api/bot/update" && req.method === "POST") { const b = await body(req); const d = cleanDef(b); for (const k of Object.keys(d)) if (b[k] === undefined) delete d[k]; d.name = String(b.name || "").toLowerCase(); return json(res, 200, updateBot(d, "你")); }
		if (u.pathname === "/api/bot/remove" && req.method === "POST") { const b = await body(req); return json(res, 200, removeBot(String(b.name || ""), "你")); }
		if (u.pathname === "/api/bot/open" && req.method === "POST") { const b = await body(req); if (!readDef(DEFS, b.name)) return json(res, 200, { ok: false, error: "没有这个 bot" }); return json(res, 200, openMember(b.name)); }
		// a bot (the supervisor) asks to add, change or remove a bot: it goes to the inbox, you decide
		if (u.pathname === "/api/bot/request" && req.method === "POST") {
			const b = await body(req); const bot = bots.get(b.sid);
			const op = b.op; const d = cleanDef(b.def || {});
			const authority = readDef(DEFS, bot?.role);
			if (!bot || bot.role !== "boss" || now()-bot.lastSeen >= 30000 || members[bot.role]?.removed ||
				!["create","update","remove"].includes(op) || !authority?.tools?.includes(op+"_bot") ||
				(bot.tools && !bot.tools.some(t=>t.name===op+"_bot")))
				return json(res,403,{ok:false,error:"当前 Bot 没有申请配置变更的权限"});
			if(d.name===bot.role) return json(res,403,{ok:false,error:"主管不能自行变更或提升自己的权限"});
			delete d.goal; // long-term goals are edited by the person
			if (op === "create") { const err = defError(d, true); if (err) return json(res, 200, { ok: false, error: err }); }
			else if (!readDef(DEFS, d.name)) return json(res, 200, { ok: false, error: `没有 ${d.name}` });
			if (op === "update") for (const k of Object.keys(d)) if (b.def[k] === undefined) delete d[k];
			const who = bot ? roleLabel(bot) : "?";
			const title = op === "create" ? `添加 bot ${d.label || defaultLabel(d.name)}` : op === "update" ? `修改 ${roleLabel({ role: d.name })} 的定义` : `删除 ${roleLabel({ role: d.name })}`;
			const list = v => v === undefined ? "（不变）" : v.length ? v.map(x => "`" + x + "`").join(" ") : "（无）";
			const body2 = op === "remove" ? `**理由**：${b.reason || "（没写）"}\n\n删除只关掉它的会话，定义和对话都留着。` :
				`**理由**：${b.reason || "（没写）"}\n\n| 项 | 内容 |\n|---|---|\n| 名字 | \`${d.name}\`${d.label ? " · " + d.label : ""} |\n| 工具 | ${list(d.tools)} |\n| skills | ${list(d.skills)} |\n| 模型 | ${d.model === undefined ? "（不变）" : d.model || "（默认）"} |\n\n` +
				(d.prompt !== undefined ? `<details open><summary>系统提示词</summary>\n\n\`\`\`markdown\n${d.prompt.replace(/```/g, "ˋˋˋ")}\n\`\`\`\n</details>` : "");
			const t = { id: "t" + (++seq), seq, kind: op === "create" ? "添加 bot" : op === "update" ? "修改 bot" : "删除 bot", title, body: body2, images: [], from: bot?.role || "?", fromLabel: who, module: "", options: ["批准", "不同意"], at: now(), done: false, action: { op, def: d } };
			todos.push(t); persist(); push("todo", t);
			addFeed({ kind: "note", text: `${who} 交给你：${title}`, tags: [t.from] });
			return json(res, 200, { ok: true, id: t.id, seq: t.seq });
		}
		// the pi window that ran /bot on
		if (u.pathname === "/api/host/hello" && req.method === "POST") {
			const b = await body(req); const first = !hostAlive() || host.sid !== b.sid;
			host = { sid: b.sid, lastSeen: now(), lazy:b.lazy===true }; if (b.catalog) catalog = b.catalog;
			seedDefs();
			// bring back every member that is not removed (the supervisor first)
			const want = first ? listDefs(DEFS).filter(d => !members[d.name]?.removed && (!host.lazy||pending.some(e=>e.role===d.name))).sort((a, b2) => (a.name === "boss" ? -1 : b2.name === "boss" ? 1 : 0)) : [];
			for (const d of want) { const m = members[d.name] ||= {}; const live = findRole(d.name); if (live && now() - live.lastSeen < 30_000) continue; m.opening = true; hostQueue.push({ op: "open", name: d.name, sessionFile: m.sessionFile || "" }); }
			persist(); pushBots(); push("host", { alive: true });
			return json(res, 200, { ok: true, opened: want.map(d => d.name) });
		}
		if (u.pathname === "/api/host/catalog" && req.method === "POST") { const b = await body(req); if (host?.sid === b.sid && b.catalog) catalog = b.catalog; return json(res, 200, { ok: true }); }
		if (u.pathname === "/api/host/bye" && req.method === "POST") { const b = await body(req); if (host?.sid === b.sid) host = null; push("host", { alive: false }); pushBots(); return json(res, 200, { ok: true }); }
		if (u.pathname === "/api/host/poll") {
			const sid = u.searchParams.get("sid");
			if (!host || host.sid !== sid) return json(res, 200, { cmds: [], gone: true });
			host.lastSeen = now();
			if (hostQueue.length) return json(res, 200, { cmds: hostQueue.splice(0) });
			res._t = setTimeout(() => { const i = hostPollers.indexOf(res); if (i >= 0) hostPollers.splice(i, 1); json(res, 200, { cmds: [] }); }, 20_000);
			hostPollers.push(res); req.on("close", () => { clearTimeout(res._t); const i = hostPollers.indexOf(res); if (i >= 0) hostPollers.splice(i, 1); });
			return;
		}
		if (u.pathname === "/api/host/done" && req.method === "POST") {
			const b = await body(req); const m = members[b.name] ||= {};
			m.opening = false; if (b.sessionFile) m.sessionFile = b.sessionFile; persist();
			if (!b.ok) addFeed({ kind: "note", text: `${roleLabel({ role: b.name })} 的会话没开起来：${b.error || "未知原因"}`, tags: [b.name] });
			pushBots(); return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/hello" && req.method === "POST") {
			const b = await body(req);
			const old = bots.get(b.sid) || {};
			const fresh = { ...old, ...b, role: String(b.role || old.role || "").toLowerCase(), lastSeen: now(), state: old.state || "idle" };
			for (const other of bots.values()) {
				if (other.role === fresh.role && now() - other.lastSeen >= 30_000) releaseInbox(other);
			}
			if (old.growthSessionKey&&!sameSecret(b.growthSessionKey,old.growthSessionKey)) return json(res,403,{ok:false,error:"会话凭据不符"});
			if (old.role && old.role !== fresh.role) {
				fresh.waiting = false;
				releaseInbox(old);
				fresh.sessionFile = b.sessionFile;
				fresh.cwd = b.cwd;
			}
			fresh.ackV1 = b.ackV1 === true; fresh.autonomyV1=b.autonomyV1===1?1:0;fresh.reflectionV1=b.reflectionV1===1?1:0;fresh.goalV1=b.goalV1===1?1:0;
			fresh.growthEnrollment=sameSecret(b.growthEnrollment,growthEnrollments.get(fresh.role))?b.growthEnrollment:null;
			// Exposed SID is not a growth credential. Preserve the key on reconnect;
			// a session with only the SID cannot replace it.
			if(!old.growthSessionKey && typeof b.growthSessionKey==="string" && b.growthSessionKey.length>=32 && b.growthSessionKey.length<=128)fresh.growthSessionKey=b.growthSessionKey;
			else if(old.growthSessionKey)fresh.growthSessionKey=old.growthSessionKey;
			for (const msg of inbox.get(b.sid) || []) offered.delete(msg);
			bots.set(b.sid, fresh);
			if (NAME_RE.test(fresh.role) && typeof fresh.sid === "string" && fresh.sid) {
				if (!Object.hasOwn(members, fresh.role)) members[fresh.role] = {};
				registerSession(members[fresh.role], fresh);
				save("members.json", members);
			}
			routeHeld(fresh);
			if (old.role && old.role !== fresh.role) routeHeld(findRole(old.role));
			pushBots(); pushProgress();
			const lastNote = [...feed].reverse().find(f => f.kind === "note" && f.tags?.[0] === fresh.role && /上线|下线/.test(f.text));
			if ((!old.role || old.role !== fresh.role) && !(lastNote && /上线/.test(lastNote.text))) addFeed({ kind: "note", text: `${roleLabel(fresh)} 上线`, tags: [fresh.role] });
			return json(res, 200, { ok: true, recovery: recoveryFor(tasks, fresh.role), modules: Object.keys(CFG.modules), def: defFor(fresh.role) });
		}
		if (u.pathname === "/api/bye" && req.method === "POST") {
			const b = await body(req); const x = bots.get(b.sid);
			if (x) {
				releaseInbox(x);
				x.lastSeen = 0; x.state = "idle"; x.waiting = false; if(x.preview){push("delta",{...x.preview,done:true});x.preview=null;}
				routeHeld(findRole(x.role));
				addFeed({ kind: "note", text: `${roleLabel(x)} 下线`, tags: [x.role] });
				pushBots();
			}
			return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/event" && req.method === "POST") {
			const { sid, ev } = await body(req); const b = bots.get(sid);
			if (!b?.lastSeen) return json(res, 200, { ok: false, rehello: true });
			b.lastSeen = now();
			if (ev.type === "state") { b.state = ev.state; b.detail = ev.detail || ""; if (ev.task !== undefined) b.task = ev.task; pushBots(); }
			else if (ev.type === "tool") addFeed({ kind: "act", by: b.role, text: ev.text, err: !!ev.err, tags: [b.role] });
			else if(ev.type==="delta"){
				if(typeof ev.streamId==="string"&&!(b.endedStreams||[]).includes(ev.streamId)&&Number.isSafeInteger(ev.n)&&
					(b.preview?.streamId!==ev.streamId||ev.n>b.preview.n)){
					b.preview={role:b.role,sid:b.sid,streamId:ev.streamId,n:ev.n,text:String(ev.text||"").slice(0,6001)};
					push("delta",b.preview);
				}
			}
			else if (ev.type === "text") {
				if(ev.streamId){b.endedStreams=[...(b.endedStreams||[]),ev.streamId].slice(-20);if(b.preview?.streamId===ev.streamId)b.preview=null;push("delta",{role:b.role,sid:b.sid,streamId:ev.streamId,done:true});}
				if(ev.text)addFeed({ kind:"say",from:b.role,fromLabel:roleLabel(b),text:ev.text,tags:[b.role] });
			}
			else if (ev.type === "tools") { b.runtimeModel = ev.model; b.tools = ev.tools || []; pushBots(); }
			else if (ev.type === "user") addFeed({ kind: "msg", from: "user", fromLabel: "你", via: "pi", to: b.role, toLabel: roleLabel(b), text: ev.text });
			return json(res, 200, { ok: true });
		}
		if (u.pathname === "/api/ack" && req.method === "POST") {
			const { sid, ids } = await body(req);
			if (!bots.get(sid)?.ackV1 || !Array.isArray(ids)) return json(res, 400, { ok: false });
			return json(res, 200, { ok: true, removed: acknowledge(sid, new Set(ids)) });
		}
		if (u.pathname === "/api/poll") {
			const sid = u.searchParams.get("sid"); const b = bots.get(sid);
			if (!b?.lastSeen) return json(res, 200, { rehello: true, messages: [] });
			b.lastSeen = now();
			const q = inbox.get(sid) || [];
			if (q.some(m => !offered.has(m))) return json(res, 200, { messages: takeInbox(sid) });
			const wait = Math.min(25_000, Number(u.searchParams.get("wait") || 20_000));
			res._t = setTimeout(() => { const ps = pollers.get(sid) || []; pollers.set(sid, ps.filter(r => r !== res)); json(res, 200, { messages: b.ackV1 ? takeInbox(sid) : [] }); }, wait);
			const ps = pollers.get(sid) || []; ps.push(res); pollers.set(sid, ps);
			res.on("close", () => {
				clearTimeout(res._t);
				const list = pollers.get(sid);
				const i = list?.indexOf(res);
				if (i >= 0) list.splice(i, 1);
			});
			return;
		}
		if (u.pathname === "/api/send" && req.method === "POST") {
			const b = await body(req);
			let request = null;
			if (b.clientRequestId !== undefined) {
				if (typeof b.clientRequestId!=="string" || !/^[a-zA-Z0-9_-]{16,80}$/.test(b.clientRequestId) || (b.from && b.from !== "user") || typeof b.to !== "string")
					return json(res, 400, {ok:false,error:"无效的发送请求"});
				const digest = createHash("sha256").update(JSON.stringify([b.to,b.text||"",b.images||[],!!b.personalChat])).digest("hex");
				request = {id:b.clientRequestId,digest};
				const old = receipts.get(request.id);
				if (old) return json(res, old.digest === digest ? 200 : 409, old.digest === digest ?
					{...old.result,status:old.status,duplicate:true} : {ok:false,error:"请求标识已用于另一条消息"});
			}
			if (b.from === "user" && b.personalChat === true && !b.images?.length) {
				const memoryAction = memoryRequest(b.text);
				if (memoryAction) {
					if (typeof b.to !== "string" || !NAME_RE.test(b.to) || !readDef(DEFS, b.to) || members[b.to]?.removed)
						return json(res, 400, { ok: false, error: "Bot 不存在或已移除" });
					// Do not copy a personal memory command into the team feed, transcript or pending queue.
					const result = botMemory.chat(b.to,memoryAction,request);
					if (result.ok && memoryAction.action !== "list") push("memoryChanged", { role: b.to });
					return json(res, 200, { ...result, memory: true });
				}
			}
			if (request && findAutomationTask(tasks,b.to)) return json(res,409,{ok:false,error:"该 Bot 有未结束的自动任务；请先验收或取消，避免新消息被误执行"});
			if (request && (!NAME_RE.test(b.to) || !readDef(DEFS,b.to) || members[b.to]?.removed)) return json(res,400,{ok:false,error:"Bot 不存在或已移除"});
			if (request && botMemory.hasRequest(request.id)) return json(res,409,{ok:false,error:"请求标识已用于记忆操作"});
			let imgs = [];
			try { imgs = saveImages(b.images); } catch (e) { return json(res, 200, { ok: false, error: String(e.message) }); }
			return json(res, 200, send(b.from || "user", b.to, b.text || "", {}, imgs, tasks, request));
		}
		if (u.pathname === "/api/wait") {
			const sid = u.searchParams.get("sid"); const b = bots.get(sid);
			if (!b?.lastSeen) return json(res, 200, { replies: [], error: "unknown session" });
			const since = Number(u.searchParams.get("since") || 0);
			const timeout = Math.min(30 * 60_000, Number(u.searchParams.get("timeout") || 600_000));
			// A role can have several sessions. Only the addressed session owns a delivery.
			const got = b.ackV1
				? (inbox.get(sid) || []).filter(m => !m.ctl && m.seq > since)
				: feed.filter(f => f.kind === "msg" && f.to === b.role && f.seq > since).map(withFiles);
			if (got.length) {
				const ids = new Set(got.map(m => m.id));
				for (const m of inbox.get(sid) || []) if (m.id && ids.has(m.id)) offered.add(m);
				return json(res, 200, { replies: got });
			}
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
			let did = "";
			if (t.action && Number(b.choice) === 0) {
				const a = t.action, r0 = a.op === "create" ? createBot(a.def, "你批准后，" + t.fromLabel) : a.op === "update" ? updateBot(a.def, "你批准后，" + t.fromLabel) : removeBot(a.def.name, "你批准后，" + t.fromLabel);
				did = r0.ok ? (a.op === "create" ? `已添加 ${a.def.name}${r0.opened ? "，会话正在打开" : "（" + (r0.error || "会话没打开") + "）"}` : a.op === "update" ? `已修改 ${a.def.name}，它下一轮生效` : `已删除 ${a.def.name}`) : `没做成：${r0.error}`;
				t.result = did; persist(); push("todo", t);
			}
			const text = `【收件箱回复】${t.title}：${t.answer}${did ? "（" + did + "）" : ""}${t.note ? "。" + t.note : ""}`;
			const r = send("user", t.from, text, { todo: t.id }, imgs);
			return json(res, 200, { ok: true, sent: r });
		}
		if (u.pathname === "/api/reset" && req.method === "POST") { timeline.clear(); feed = []; todos = []; progress = {}; save("feed.json", feed); persist(); push("reload", {}); return json(res, 200, { ok: true }); }
		json(res, 404, { error: "not found" });
	} catch (e) { json(res, 500, { error: String(e?.message || e) }); }
});
server.on("error", e => { console.error(String(e)); process.exit(1); });
// sessions made bots before definitions existed (/bot boss, /bot dv-a) find theirs at once
seedDefs();
export const ready = new Promise(resolve => server.listen(PORT, "127.0.0.1", () => { console.log(`bot-hub http://127.0.0.1:${server.address().port}/`); resolve(server.address().port); }));
setInterval(() => {
	let changed = false;
	for (const b of bots.values()) { const alive = now() - b.lastSeen < 30_000; if (b._alive !== alive) { b._alive = alive; changed = true; } }
	if (changed) pushBots();
	tickSchedules();
	if (now() - lastActivity > IDLE_EXIT_MS && !sse.size && !team.schedules.some(s => !s.paused && s.runs < s.limit)) process.exit(0);
	for (const r of sse) r.write(": ping\n\n");
}, 10_000).unref();
