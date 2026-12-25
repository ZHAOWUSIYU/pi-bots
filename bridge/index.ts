// bot-bridge: turns an ordinary pi session into a bot that bot-hub and the web page can see and talk to.
//   /bot boss            this session is the supervisor
//   /bot dv-a            this session is the worker bot "dv-a" (any name; it can take any kind of work)
//   /bot off             stop being a bot      /bot  shows the current role
// An optional second word is a note shown under the name, e.g. /bot dv-a 验证.
// Nothing changes for a session that never runs /bot. The role is stored in the session, so it comes back on resume.
// Messages from other bots or from the web page arrive as user input with a 【来自 …】 prefix.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.BOT_HUB_PORT || 8815);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HUB_DIR = path.dirname(HERE);
const ENTRY = "bot-bridge-role";
const TOOLS = ["send_to_bot", "tell_user", "wait_reply", "ask_human", "run_gate"];

type Img = { file: string; mime: string; name?: string };
type Msg = { seq: number; from: string; fromLabel: string; text: string; images?: Img[] };

// what the page can show: say it once in each tool that talks to the person
const FORMAT = "text is Markdown: headings, **bold**, lists, task lists (- [ ] / - [x]), tables, links, quotes, ```code``` blocks with a language (systemverilog, python, tcl, json, bash, diff …), ```mermaid``` diagrams (flowchart, sequenceDiagram, stateDiagram, classDiagram, gantt, pie, timeline), <details><summary>…</summary>…</details> to fold long parts; no LaTeX math. images: list of local image file paths (png, jpg, gif, webp, svg), e.g. a waveform screenshot; refer to them in the text if useful.";

function imagesIn(msgs: Msg[]): any[] {
	const out: any[] = [];
	for (const m of msgs) for (const i of m.images || []) {
		try { out.push({ type: "image", data: fs.readFileSync(i.file).toString("base64"), mimeType: i.mime }); } catch {}
	}
	return out.slice(0, 8);
}
function asText(msgs: Msg[]): string {
	return msgs.map((m) => `【来自 ${m.fromLabel}】${m.text}${m.images?.length ? `\n（附 ${m.images.length} 张图：${m.images.map((i) => i.file).join("，")}）` : ""}`).join("\n\n");
}
// a message for the session: plain text, or text plus the images the person pasted
function asContent(msgs: Msg[]): any {
	const imgs = imagesIn(msgs);
	return imgs.length ? [{ type: "text", text: asText(msgs) }, ...imgs] : asText(msgs);
}

function call(method: string, p: string, body?: unknown, timeoutMs = 5000, signal?: AbortSignal): Promise<any> {
	return new Promise((resolve) => {
		const data = body === undefined ? undefined : JSON.stringify(body);
		const req = http.request({ host: "127.0.0.1", port: PORT, path: p, method, timeout: timeoutMs,
			headers: data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {} }, (res) => {
			let s = ""; res.setEncoding("utf8"); res.on("data", (d) => (s += d));
			res.on("end", () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
		});
		const abort = () => req.destroy();
		signal?.addEventListener("abort", abort, { once: true });
		req.on("timeout", () => req.destroy());
		req.on("error", () => resolve(null));
		req.on("close", () => signal?.removeEventListener("abort", abort));
		if (data) req.write(data);
		req.end();
	});
}

async function ensureHub(): Promise<boolean> {
	if (await call("GET", "/api/seq", undefined, 1500)) return true;
	const node = /node(\.exe)?$/i.test(process.execPath) ? process.execPath : "node";
	const child = spawn(node, [path.join(HUB_DIR, "hub.mjs")], { detached: true, stdio: "ignore", windowsHide: true, cwd: HUB_DIR });
	child.unref();
	for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 250)); if (await call("GET", "/api/seq", undefined, 1000)) return true; }
	return false;
}

function short(v: unknown, n = 160): string { const s = typeof v === "string" ? v : JSON.stringify(v ?? ""); return s.length > n ? s.slice(0, n) + "…" : s; }
function tail(p: unknown): string { const s = String(p || "").split("\\").join("/"); const parts = s.split("/").filter(Boolean); return parts.length > 2 ? "…/" + parts.slice(-2).join("/") : s; }
function toolText(name: string, args: any): string {
	if (!args) return name;
	if (name === "bash") return `bash  ${short(String(args.command || "").replace(/\s+/g, " "), 160)}`;
	if (["read", "write", "edit"].includes(name)) return `${name}  ${tail(args.path || args.file_path)}`;
	if (name === "wait_reply") return "等回复";
	if (name === "run_gate") return `验收  ${args.module} · ${args.case}`;
	if (name === "ask_human") return `交给你  ${short(args.title, 80)}`;
	if (name === "tell_user") return `发给你  ${short(args.title || String(args.text || "").split("\n")[0], 60)}`;
	if (name === "grep" || name === "find" || name === "ls") return `${name}  ${short(args.pattern || args.path || "", 80)}`;
	return `${name}  ${short(args, 100)}`;
}
function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) return content.filter((c: any) => c?.type === "text").map((c: any) => c.text).join("\n");
	return "";
}
function dvSkills(): string {
	try { return JSON.parse(fs.readFileSync(path.join(HUB_DIR, "config.json"), "utf8")).dvSkills || ""; } catch { return ""; }
}
function readRole(role: string): string {
	const own = path.join(HUB_DIR, "roles", role + ".md");
	const f = fs.existsSync(own) ? own : path.join(HUB_DIR, "roles", (role === "boss" ? "boss" : "worker") + ".md");
	try { return fs.readFileSync(f, "utf8"); } catch { return ""; }
}

export default function (pi: ExtensionAPI) {
	let role = "", module = "";
	let sid = "";
	let ctxRef: ExtensionContext | undefined;
	let polling = false, stopped = true;
	let seen = new Set<number>();
	let maxSeen = 0;
	let pending: Msg[] = [];
	let heartbeat: ReturnType<typeof setInterval> | undefined;
	let busy = false;

	const on = () => !!role && !stopped;
	const report = (ev: Record<string, unknown>) => { if (on()) void call("POST", "/api/event", { sid, ev }, 3000); };
	const label = () => (role === "boss" ? "监管" : role.toUpperCase());
	function note(seq: number) { seen.add(seq); if (seq > maxSeen) maxSeen = seq; }

	async function hello(ctx: ExtensionContext) {
		const r = await call("POST", "/api/hello", { sid, role, module, name: ctx.sessionManager.getSessionName?.() || "", pid: process.pid,
			sessionFile: ctx.sessionManager.getSessionFile(), cwd: ctx.cwd });
		return !!r?.ok;
	}

	function inject(msgs: Msg[]) {
		const ctx = ctxRef; if (!ctx || !msgs.length) return;
		const text = asContent(msgs);
		msgs.forEach((m) => note(m.seq));
		try {
			if (ctx.isIdle()) pi.sendUserMessage(text);
			else pi.sendUserMessage(text, { deliverAs: "followUp" });
		} catch (e) { ctx.ui.notify(`bot-bridge：消息没能送进会话：${(e as Error).message}`, "error"); }
	}

	async function pollLoop() {
		if (polling) return; polling = true;
		while (on()) {
			const r = await call("GET", `/api/poll?sid=${encodeURIComponent(sid)}&wait=20000`, undefined, 26000);
			if (!on()) break;
			if (!r) { await ensureHub(); if (ctxRef) await hello(ctxRef); await new Promise((x) => setTimeout(x, 1000)); continue; }
			if (r.rehello && ctxRef) { await hello(ctxRef); continue; }
			const fresh: Msg[] = (r.messages || []).filter((m: Msg) => !seen.has(m.seq));
			if (!fresh.length) continue;
			const fromUser = fresh.filter((m) => m.from === "user");
			if (busy) {
				// the person may steer a running bot; messages from bots wait until this run is over (or for wait_reply)
				if (fromUser.length && ctxRef) { fromUser.forEach((m) => note(m.seq)); try { pi.sendUserMessage(asContent(fromUser), { deliverAs: "steer" }); } catch {} }
				pending.push(...fresh.filter((m) => m.from !== "user"));
			} else inject(fresh);
		}
		polling = false;
	}

	async function start(ctx: ExtensionContext) {
		ctxRef = ctx; sid = ctx.sessionManager.getSessionId(); stopped = false;
		pi.setActiveTools([...new Set([...pi.getActiveTools(), ...TOOLS.filter((t) => t !== "run_gate" || role === "boss")])]);
		if (!(await ensureHub())) { ctx.ui.notify("bot-bridge：bot-hub 起不来（端口 " + PORT + "）", "error"); return; }
		const s = await call("GET", "/api/seq"); if (s && !maxSeen) maxSeen = s.seq; // older messages are history, not news
		await hello(ctx);
		if (heartbeat) clearInterval(heartbeat);
		heartbeat = setInterval(() => { if (on()) report({ type: "state", state: busy ? "working" : "idle" }); }, 15_000); heartbeat.unref?.();
		void pollLoop();
		ctx.ui.setStatus?.("bot-bridge", `bot: ${label()} · http://127.0.0.1:${PORT}/`);
	}
	function stop(ctx?: ExtensionContext) {
		if (role && sid) void call("POST", "/api/bye", { sid });
		stopped = true; if (heartbeat) clearInterval(heartbeat); heartbeat = undefined;
		pi.setActiveTools(pi.getActiveTools().filter((t) => !TOOLS.includes(t)));
		ctx?.ui.setStatus?.("bot-bridge", undefined as any);
	}

	// ---------- the role ----------
	pi.registerCommand("bot", {
		description: "把这个会话变成 bot：/bot boss、/bot dv-a、/bot off",
		handler: async (args, ctx) => {
			const a = (args || "").trim().split(/\s+/).filter(Boolean);
			if (!a.length) { ctx.ui.notify(role ? `这个会话是 ${label()}，网页 http://127.0.0.1:${PORT}/` : "这个会话不是 bot。用 /bot boss 或 /bot dv-a", "info"); return; }
			if (a[0] === "off") { stop(ctx); role = ""; module = ""; pi.appendEntry(ENTRY, { role: "", module: "" }); ctx.ui.notify("已退出 bot 模式", "info"); return; }
			role = a[0].toLowerCase(); module = a.slice(1).join(" ");
			pi.appendEntry(ENTRY, { role, module });
			if (!ctx.sessionManager.getSessionName?.()) pi.setSessionName(label());
			await start(ctx);
			ctx.ui.notify(`这个会话现在是 ${label()}。网页：http://127.0.0.1:${PORT}/`, "info");
		},
	});

	pi.on("session_start", async (_e, ctx) => {
		ctxRef = ctx;
		let r: any;
		for (const en of ctx.sessionManager.getEntries() as any[]) if (en.type === "custom" && en.customType === ENTRY) r = en.data;
		if (r?.role) { role = r.role; module = r.module || ""; await start(ctx); }
		else pi.setActiveTools(pi.getActiveTools().filter((t) => !TOOLS.includes(t)));
	});
	pi.on("session_shutdown", () => stop());

	pi.on("before_agent_start", (event) => {
		if (!on()) { delete event.systemPromptOptions.sections["bot-role"]; return; }
		const text = readRole(role).replaceAll("{role}", role).replaceAll("{label}", label()).replaceAll("{module_note}", module ? `, ${module}` : "").replaceAll("{module}", module).replaceAll("{hub}", HUB_DIR.split(path.sep).join("/")).replaceAll("{dvSkills}", dvSkills());
		event.systemPromptOptions.sections["bot-role"] = text;
	});

	// ---------- what the page shows ----------
	pi.on("input", (event) => {
		if (on() && event.source === "interactive" && !event.text.startsWith("/")) report({ type: "user", text: short(event.text, 4000) });
	});
	pi.on("agent_start", () => { busy = true; report({ type: "state", state: "working", detail: "" }); });
	pi.on("tool_execution_start", (e: any) => report({ type: "state", state: "tool", detail: e.toolName }));
	pi.on("tool_call", (e: any) => { if (on() && !["send_to_bot", "progress"].includes(e.toolName)) report({ type: "tool", text: toolText(e.toolName, e.input) }); });
	pi.on("tool_execution_end", (e: any) => { if (e.isError) report({ type: "tool", text: `${e.toolName} 出错：${short(textOf(e.result?.content), 200)}`, err: true }); report({ type: "state", state: "working" }); });
	pi.on("message_end", (e: any) => {
		if (!on() || e.message?.role !== "assistant") return;
		const t = textOf(e.message.content).trim();
		if (t) report({ type: "text", text: short(t, 6000) });
	});
	pi.on("agent_settled", () => {
		busy = false;
		report({ type: "state", state: "idle", detail: "" });
		const left = pending.filter((m) => !seen.has(m.seq)); pending = [];
		if (left.length) setTimeout(() => inject(left), 50);
	});

	// ---------- tools ----------
	pi.registerTool({
		name: "send_to_bot", label: "发给别的 bot", defaultActive: false,
		description: "Send a message to another bot session. to: 'boss' or a bot name like 'dv-a'. It arrives in that session as user input. Returns at once; use wait_reply to wait for the answer. To write to the person use tell_user (a message) or ask_human (a decision). images: optional list of local image file paths.",
		promptSnippet: "send a message to another bot (boss, dv-a, …)",
		parameters: Type.Object({ to: Type.String(), text: Type.String(), images: Type.Optional(Type.Array(Type.String())) }),
		async execute(_id, p: any) {
			if (!on()) return { content: [{ type: "text", text: "这个会话不是 bot（先 /bot）" }], details: {} };
			if (p.to === "user") return tellUser({ text: p.text, images: p.images });
			const r = await call("POST", "/api/send", { from: sid, to: p.to, text: p.text, images: (p.images || []).map((f: string) => ({ path: f })) }, 15000);
			if (r?.seq) note(r.seq);
			return { content: [{ type: "text", text: r?.ok ? `已发给 ${p.to}` : `没发出去：${r?.error || "bot-hub 没有响应"}` }], details: {} };
		},
	});

	async function tellUser(p: any) {
		const r = await call("POST", "/api/tell", { sid, title: p.title, text: p.text, images: (p.images || []).map((f: string) => ({ path: f })) }, 15000);
		return { content: [{ type: "text", text: r?.ok ? "已发给用户（显示在网页动态里）" : `没发出去：${r?.error || "bot-hub 没有响应"}` }], details: {} };
	}
	pi.registerTool({
		name: "tell_user", label: "告诉用户", defaultActive: false,
		description: "Show the person a message on the web page (a report, a result, a diagram, a screenshot). It does not wait and needs no answer; for a decision use ask_human. title: optional short title (else taken from the first heading or sentence). " + FORMAT,
		promptSnippet: "show the person a rich message on the web page (markdown, tables, code, mermaid, images)",
		parameters: Type.Object({ text: Type.String(), title: Type.Optional(Type.String()), images: Type.Optional(Type.Array(Type.String())) }),
		async execute(_id, p: any) {
			if (!on()) return { content: [{ type: "text", text: "这个会话不是 bot（先 /bot）" }], details: {} };
			return tellUser(p);
		},
	});

	async function waitFor(signal: AbortSignal | undefined, minutes: number): Promise<Msg[] | null> {
		const local = pending.filter((m) => !seen.has(m.seq)); pending = [];
		if (local.length) { local.forEach((m) => note(m.seq)); return local; }
		report({ type: "state", state: "waiting", detail: "等回复" });
		const r = await call("GET", `/api/wait?sid=${encodeURIComponent(sid)}&since=${maxSeen}&timeout=${Math.round(minutes * 60_000)}`, undefined, minutes * 60_000 + 10_000, signal);
		report({ type: "state", state: "working" });
		if (!r) return null;
		const got: Msg[] = (r.replies || []).filter((m: any) => !seen.has(m.seq)).map((m: any) => ({ seq: m.seq, from: m.from, fromLabel: m.fromLabel, text: m.text, images: m.images }));
		got.forEach((m) => note(m.seq));
		return got;
	}

	pi.registerTool({
		name: "wait_reply", label: "等回复", defaultActive: false,
		description: "Wait until another bot or the person sends this session a message, then return it. Use after send_to_bot when the next step depends on the answer. minutes: how long to wait (default 30).",
		promptSnippet: "wait for a reply from another bot or the user",
		parameters: Type.Object({ minutes: Type.Optional(Type.Number()) }),
		async execute(_id, p: any, signal) {
			const got = await waitFor(signal, Math.max(1, Math.min(120, p.minutes ?? 30)));
			if (got === null) return { content: [{ type: "text", text: signal?.aborted ? "等待被中断" : "bot-hub 没有响应" }], details: {} };
			if (!got.length) return { content: [{ type: "text", text: "等到超时，还没有人回复。可以继续等，或先做别的。" }], details: {} };
			return { content: [{ type: "text", text: asText(got) }, ...imagesIn(got)], details: {} };
		},
	});

	pi.registerTool({
		name: "ask_human", label: "问人", defaultActive: false,
		description: "Put a decision in the person's inbox on the web page and wait for the answer. kind: e.g. 批准计划, 疑似设计 bug, 环境问题, 问题. title: a short plain title (no markdown). body: everything the person needs to decide (why you ask, the evidence, what you propose); options: the buttons, first is the main one. For a message that needs no decision use tell_user. body " + FORMAT,
		promptSnippet: "ask the person to decide something (shows in the web inbox) and wait for the answer",
		parameters: Type.Object({ kind: Type.String(), title: Type.String(), body: Type.String(), options: Type.Optional(Type.Array(Type.String())), images: Type.Optional(Type.Array(Type.String())), module: Type.Optional(Type.String()) }),
		async execute(_id, p: any, signal) {
			const r = await call("POST", "/api/ask", { sid, kind: p.kind, title: p.title, body: p.body, options: p.options, images: (p.images || []).map((f: string) => ({ path: f })), module: p.module || module }, 15000);
			if (r && !r.ok && r.error) return { content: [{ type: "text", text: `没放进收件箱：${r.error}` }], details: {} };
			if (!r?.ok) return { content: [{ type: "text", text: "bot-hub 没有响应" }], details: {} };
			const got = await waitFor(signal, 120);
			if (!got?.length) return { content: [{ type: "text", text: `已放进收件箱（${r.id}），还没有回答。之后可以用 wait_reply 再等。` }], details: {} };
			return { content: [{ type: "text", text: asText(got) }, ...imagesIn(got)], details: {} };
		},
	});

	pi.registerTool({
		name: "run_gate", label: "验收", defaultActive: false,
		description: "Acceptance check of a DV bot's case, done by scripts, not by you: gate.py checks the judge files, that the plan is the approved one, check_plan, check_code, then runs the simulation itself and compares the log with the plan row by row. Only this result counts. module: e.g. tmr. case: the case name. code: path of the case file the DV bot wrote.",
		promptSnippet: "acceptance check of a case by the gate scripts (the only result that counts)",
		parameters: Type.Object({ module: Type.String(), case: Type.String(), code: Type.String() }),
		async execute(_id, p: any, signal) {
			if (role !== "boss") return { content: [{ type: "text", text: "只有监管能验收" }], details: {} };
			const r = await call("POST", "/api/gate", { sid, module: p.module, case: p.case, code: p.code }, 20 * 60_000, signal);
			if (!r) return { content: [{ type: "text", text: "bot-hub 没有响应" }], details: {} };
			return { content: [{ type: "text", text: `${r.ok ? "GATE PASS" : "GATE FAIL"}（${r.secs ?? "?"} 秒）\n${r.text}` }], details: {} };
		},
	});
}
