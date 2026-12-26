import assert from "node:assert/strict";
import { changeTask, recall, recoveryFor } from "../lib/tasks.mjs";

const tasks = Array.from({ length: 8 }, (_, i) => ({
	id: String(i), updatedAt: i, role: "boss", status: "done",
	goal: "Build 版本", criteria: "验证依赖", lesson: "经验 " + Math.floor(i / 2)
}));
tasks[0].lesson = "构建工具 dependency";
tasks[1].status = "blocked";
tasks[2].role = "worker";
tasks[7].status = "running";
assert.deepEqual(recall(tasks, "boss", "ＢＵＩＬＤ 构建工具").map(m => m.id), ["0", "6", "5"]);
assert.deepEqual(recall(tasks, "boss", "依赖", "6").map(m => m.id), ["5", "3", "0"]);
assert.deepEqual(recall(tasks, "boss", " "), []);
assert.deepEqual(recall(tasks, "boss", "无匹配"), []);
assert.deepEqual(recoveryFor(tasks, "boss").map(t => t.id), ["1", "7"]);
console.log("ok: mixed language, normalization, ranking, deduplication and recovery filter");

const draft = { action: "review", id: "test", revision: 1, sid: "a", checkpoint: "完成",
	artifact: "report", evidence: "PASS", proposedLesson: "核对版本" };
const queued = { id: draft.id, role: "boss", status: "queued", history: [], revision: 1 };
const review = changeTask([queued], draft, "boss");
for (const action of ["accept", "resume"]) {
	const next = changeTask([review], { id: draft.id, revision: 2, action }, null);
	assert.equal(next.proposedLesson, undefined);
	assert.equal(next.lesson, undefined);
	assert.deepEqual(recall([next], "boss", "版本"), []);
}
assert.equal(changeTask([queued], { ...draft, proposedLesson: "" }, "boss").proposedLesson, undefined);
console.log("ok: skipped and superseded drafts never enter memory");
