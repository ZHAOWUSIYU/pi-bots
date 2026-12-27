// Run with test/pi-runtime.mjs --workflow. Pi executes its own file and task tools.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

export async function exercise({ root, api, until, setScript, restart, worker }) {
	const { chromium } = createRequire(import.meta.url)("playwright");
	const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined });
	const page = await browser.newPage();
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on("pageerror", e => errors.push(e.message));
	const artifact = "report.txt", content = "PI_BOTS_VERIFIED\n";
	const file = path.join(root, artifact);
	const current = async () => (await api("state")).tasks[0];
	const reopen = async () => {
		await page.goto("about:blank");
		await page.goto(await restart());
		await page.locator("#spaceBtn").click();
		await page.locator('#teamTabs [data-tab="tasks"]').click();
		await page.locator("#taskForm").waitFor();
	};
	const calls = [];
	const script = steps => setScript(body => {
		const step = steps.shift();
		if (!step) return {};
		if (step.name) calls.push(step.name);
		if (step.check && !step.check(body.messages.at(-1))) {
			errors.push("unexpected tool response before " + step.name);
			return { pause: true };
		}
		return step;
	});
	try {
		await reopen(0);
		await page.selectOption("#taskRole", "dv-a");
		await page.fill("[name=goal]", "生成 report.txt，重启后检查已有文件");
		await page.fill("[name=criteria]", "正文为 PI_BOTS_VERIFIED，且只写入一次");
		await page.click("#createTask");
		await page.locator("#taskList small").filter({ hasText: "已派发" }).waitFor();
		const { id } = await current();
		const progress = (action, revision, checkpoint, extra = {}) => ({
			name: "task_progress", args: { action, id, revision, checkpoint, ...extra }
		});
		const has = word => m => m.role === "tool" && m.content.includes(word);
		script([
			{ name: "task_progress", args: { action: "list", id } },
			{ ...progress("running", 1, "开始生成报告"), check: has(id) },
			{ name: "write", args: { path: artifact, content }, check: has('"status":"running"') },
			{ pause: true }
		]);
		await worker();
		await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8") === content, "actual Pi write");
		const original = fs.statSync(file, { bigint: true }).mtimeNs;
		const owner = (await current()).ownerSid;
		assert.ok(owner);
		// Kill both processes after the file write and before the next checkpoint.
		await reopen(1);
		await page.locator("#taskList small").filter({ hasText: "需核对" }).waitFor();
		assert.equal((await current()).status, "running");
		script([
			{ name: "bot_state" },
			{ name: "read", args: { path: artifact }, check: has("开始生成报告") },
			{ ...progress("running", 3, "恢复后已读取原报告"), check: has(content.trim()) },
			{ ...progress("review", 4, "核对完成", { artifact, evidence: "read: PI_BOTS_VERIFIED" }), check: has('"revision":4') }
		]);
		await worker();
		assert.equal((await current()).ownerSid, owner);
		assert.deepEqual(calls, ["task_progress", "task_progress", "write"]);
		page.once("dialog", dialog => dialog.accept());
		await page.getByText("从检查点继续").click();
		await page.locator("#taskList small").filter({ hasText: "待验收" }).waitFor();
		assert.notEqual((await current()).ownerSid, owner);
		assert.equal(fs.readFileSync(file, "utf8"), content);
		assert.equal(fs.statSync(file, { bigint: true }).mtimeNs, original);
		assert.equal(calls.filter(n => n === "write").length, 1);
		await page.getByText("确认验收").click();
		await page.locator("#taskList small").filter({ hasText: "已验收" }).waitFor();
		await reopen(0);
		const done = await current();
		assert.equal(done.id, id);
		assert.equal(done.artifact, artifact);
		assert.equal(done.status, "done");
		assert.deepEqual(done.history.map(h => h.status), ["running", "queued", "running", "review", "done"]);
		assert.equal(fs.readFileSync(file, "utf8"), content);
		assert.deepEqual(errors, []);
		console.log("ok: browser dispatch, real Pi write, crash, new session, read without rewrite, browser approval and durable history");
	} catch (e) {
		console.error({ calls, errors, task: await current() });
		throw e;
	} finally {
		await browser.close();
	}
}
