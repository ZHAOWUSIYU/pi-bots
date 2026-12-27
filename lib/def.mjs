// A bot definition is one Markdown file, bots/<name>.md: a small header, then the system prompt.
//
//   ---
//   label: DV-A
//   color: #3a9e8f
//   model: github-copilot/claude-sonnet-5.5     (empty: the model pi starts with)
//   tools: read, bash, edit, write, grep, find, ls   (missing: what pi has on by default)
//   skills: code-rules, plan-fill                     (missing: all skills pi loaded)
//   note: 写 case
//   ---
//   You are bot {label} …
//
// The tools that make a session a bot (send_to_bot, tell_user, wait_reply, ask_human) are always on.
import fs from "node:fs";
import path from "node:path";

export const NAME_RE = /^[a-z][a-z0-9-]{0,23}$/;
export const COMM_TOOLS = ["bot_state", "task_progress", "project_room", "send_to_bot", "tell_user", "wait_reply", "ask_human"];
const LIST_KEYS = new Set(["tools", "skills"]);
const KEYS = ["label", "color", "shape", "model", "note", "goal", "tools", "skills"];

export function parseDef(text, name) {
	const def = { name, prompt: "" };
	let s = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
	const m = s.match(/^---\n([\s\S]*?)\n---\n?/);
	if (m) {
		for (const line of m[1].split("\n")) {
			const kv = line.match(/^\s*([a-zA-Z]+)\s*:\s*(.*?)\s*$/);
			if (!kv) continue;
			const k = kv[1].toLowerCase(); let v = kv[2];
			if (LIST_KEYS.has(k)) def[k] = v.replace(/^\[|\]$/g, "").split(",").map(x => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
			else def[k] = v.replace(/^["']|["']$/g, "");
		}
		s = s.slice(m[0].length);
	}
	def.prompt = s.trim();
	return def;
}

export function formatDef(def) {
	const head = [];
	for (const k of KEYS) {
		const v = def[k];
		if (v === undefined || v === null) continue;
		if (LIST_KEYS.has(k)) head.push(`${k}: ${(v || []).join(", ")}`);
		else if (String(v).trim()) head.push(`${k}: ${String(v).replace(/\n/g, " ").trim()}`);
	}
	return `---\n${head.join("\n")}\n---\n${String(def.prompt || "").trim()}\n`;
}

export function readDef(dir, name) {
	if (typeof name !== "string" || !NAME_RE.test(name)) return null;
	const f = path.join(dir, name + ".md");
	if (!fs.existsSync(f)) return null;
	return parseDef(fs.readFileSync(f, "utf8"), name);
}
export function writeDef(dir, def) {
	if (typeof def?.name !== "string" || !NAME_RE.test(def.name)) throw Error("Invalid Bot ID");
	fs.mkdirSync(dir, { recursive: true });
	const f = path.join(dir, def.name + ".md");
	fs.writeFileSync(f + ".tmp", formatDef(def));
	fs.renameSync(f + ".tmp", f);
}
export function listDefs(dir) {
	if (!fs.existsSync(dir)) return [];
	return fs.readdirSync(dir).filter(f => f.endsWith(".md") && NAME_RE.test(f.slice(0, -3))).map(f => readDef(dir, f.slice(0, -3))).filter(Boolean);
}

// skills on disk: every SKILL.md up to three levels below each directory
export function scanSkills(dirs) {
	const out = new Map();
	const visit = (d, depth) => {
		let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
		if (ents.some(e => e.isFile() && e.name === "SKILL.md")) {
			const file = path.join(d, "SKILL.md");
			const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
			const fm = text.match(/^---\n([\s\S]*?)\n---/);
			const get = k => { const mm = fm?.[1].match(new RegExp(`^${k}:\\s*(.*)$`, "m")); return mm ? mm[1].trim().replace(/^["']|["']$/g, "") : ""; };
			const name = get("name") || path.basename(d);
			if (!out.has(name)) out.set(name, { name, description: get("description"), location: file.split(path.sep).join("/"), dir: path.dirname(path.dirname(file)).split(path.sep).join("/") });
			return;
		}
		if (depth <= 0) return;
		for (const e of ents) if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules") visit(path.join(d, e.name), depth - 1);
	};
	for (const d of dirs) visit(d, 3);
	return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
