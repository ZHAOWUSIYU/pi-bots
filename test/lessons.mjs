import assert from "node:assert/strict";
import { recall, recoveryFor } from "../lib/tasks.mjs";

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
