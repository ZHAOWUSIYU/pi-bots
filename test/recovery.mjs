import assert from "node:assert/strict";
import { recoveryFor } from "../lib/tasks.mjs";

const tasks = ["done", "blocked", "running", "review", "queued"].map((status, i) => ({
	id: String(i), role: "boss", status, revision: 1
}));
assert.deepEqual(recoveryFor(tasks, "boss").map(t => t.id), ["1", "2"]);
assert.deepEqual(recoveryFor(tasks, "worker"), []);
