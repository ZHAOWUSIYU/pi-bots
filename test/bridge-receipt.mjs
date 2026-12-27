// Run the actual extension against the test Hub without loading a model or Pi.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

export async function testBridge(base, previous, spool) {
	const url = new URL("../bridge/index.ts", import.meta.url);
	const hooks = registerHooks({
		resolve(name, ctx, next) {
			if (name === "typebox") return { shortCircuit: true,
				url: "data:text/javascript,export const Type=new Proxy({}, {get(){return function(){}}})" };
			return next(name, ctx);
		},
		load(name, ctx, next) {
			if (name === url.href) return { shortCircuit: true, format: "module",
				source: stripTypeScriptTypes(fs.readFileSync(url, "utf8")) };
			return next(name, ctx);
		}
	});
	const old = process.env.BOT_HUB_PORT;
	const priorScope=process.env.PI_BOTS_SCOPED_RAG;process.env.PI_BOTS_SCOPED_RAG="boss";
	process.env.BOT_HUB_PORT = new URL(base).port;
	const { default: bridge } = await import(url.href);
	hooks.deregister();
	if (old === undefined) delete process.env.BOT_HUB_PORT;
	else process.env.BOT_HUB_PORT = old;

	let rejected = false, active = [];
	const tools = {}, handlers = {}, inputs = [], entries = [];
	const appendEntry = (customType, data) => entries.push({ type: "custom", customType, data });
	appendEntry("bot-bridge-role", { role: "boss" });
	appendEntry("bot-bridge-receipt-v1", { role: "boss", ids: [previous] });
	bridge({
		on(name, handler) { handlers[name] = handler; },
		registerCommand() {}, registerTool(tool) { tools[tool.name] = tool; }, appendEntry,
		getActiveTools: () => active, getAllTools: () => [{ name: "memory_search" }, { name: "bot_state" }, { name: "remember_private" }], setActiveTools(names) { active = names; },
		sendUserMessage(content) {
			if (!rejected) throw new Error("simulated rejection");
			inputs.push(JSON.stringify(content));
		}
	});
	try {
		await handlers.session_start({}, {
			model: { provider: "local", id: "mock" }, // pollLoop waits until Pi has a model
			sessionManager: { getSessionId: () => "restored", getSessionFile: () => "", getEntries: () => entries },
			ui: { notify(message) {
				assert.match(message, /simulated rejection/);
				rejected = true;
			} }, isIdle: () => true
		});
		const remaining = () => JSON.parse(fs.readFileSync(spool)).entries.length;
		for (let i = 0; i < 100 && (!rejected || remaining() > 1); i++) await sleep(20);
		assert.equal(rejected, true);
		assert.equal(remaining(), 1);
		assert.equal(entries.filter(e=>e.customType==="bot-bridge-receipt-v1").length, 1);
		// A new arrival triggers an immediate poll including the rejected item.
		await fetch(base + "send", { method: "POST", body: JSON.stringify({ to: "boss", text: "trigger" }) });
		for (let i = 0; i < 100 && remaining(); i++) await sleep(20);
		assert.equal(remaining(), 0);
		assert.equal(inputs.length, 1);
		assert.match(inputs[0], /new work/);
		assert.doesNotMatch(inputs[0], /already accepted/);
		assert.equal(entries.at(-1).data.ids.length, 2);
		assert.notEqual(entries.at(-1).data.ids[0], previous);
		assert.ok(active.includes("memory_search"));
		assert.ok(active.includes("remember_private"));
		const result = await tools.remember_private.execute("remember", { kind: "lesson", text: "PRIVATE_LESSON" });
		assert.equal(result.details.saved, true);
		const sections = { memory: "native RAG context" };
		await handlers.before_agent_start({ systemPromptOptions: { sections, skills: [] } }, {});
		assert.ok(active.includes("bot_state"));
		assert.match(sections["bot-role"], /Bot ID: boss/);
		assert.match(sections["bot-role"], /PRIVATE_LESSON/);
		const memory = data => fetch(base + 'memory', { method: 'POST', body: JSON.stringify({ role: 'boss', ...data }) }).then(r => r.json());
		const item = (await memory({ action: 'list' })).rows.find(r => r.text === 'PRIVATE_LESSON');
		assert.ok((await memory({ action: 'forget', id: item.id, version: item.version })).ok);
		await handlers.before_agent_start({ systemPromptOptions: { sections, skills: [] } }, {});
		assert.doesNotMatch(sections['bot-role'], /PRIVATE_LESSON/);
		const response = await tools.bot_state.execute("query", {}, null, null, { model: { provider: "local", id: "mock" } });
		const view = JSON.parse(response.content[0].text);
		assert.equal(view.identity.id, "boss");
		assert.equal(view.model, "local/mock");
		assert.equal(view.memorySearchAvailable, true);
		assert.equal(sections.memory, "native RAG context");
		assert.ok(active.includes("memory_search"));
		assert.equal(tools.memory_search, undefined);
		assert.equal(tools.task_progress.description.includes("action=recall"), false);
		console.log("ok: bridge re-acks saved receipt and retries rejected work");
	} finally {
		handlers.session_shutdown();
		if(priorScope===undefined)delete process.env.PI_BOTS_SCOPED_RAG;else process.env.PI_BOTS_SCOPED_RAG=priorScope;
	}
}
