import { randomUUID } from "node:crypto";

const clean = value => typeof value === "string" ? value.trim() : "";
const required = (value, label) => {
	const text = clean(value);
	if (!text || text.length > 4000) throw new Error(label + "须为 1–4000 字符");
	return text;
};

export function changeTask(tasks, input, actor, roles) {
	const { action, id, revision } = input;
	const at = Date.now();
	if (action === "create" && actor === null) {
		if (!roles.includes(input.role)) throw new Error("请选择有效的 Bot");
		return { id: randomUUID(), role: input.role, goal: required(input.goal, "目标"),
			criteria: required(input.criteria, "验收标准"), status: "queued", revision: 1,
			createdAt: at, updatedAt: at, history: [] };
	}
	const old = tasks.find(t => t.id === id);
	if (!old || (actor !== null && old.role !== actor)) throw new Error("任务不存在或不属于当前角色");
	if (old.revision !== revision) throw new Error("任务已更新，请重新读取");
	if (old.status === "done") throw new Error("任务已验收");
	const task = { ...old, revision: revision + 1, updatedAt: at };
	if (actor === null) {
		if (action === "accept" && old.status === "review") task.status = "done";
		else if (action === "resume") { task.status = "queued"; delete task.ownerSid; }
		else throw new Error("当前状态不支持此操作");
	} else {
		if (old.status === "review" || !["running", "blocked", "review"].includes(action))
			throw new Error("任务状态不允许该操作");
		if (old.ownerSid && old.ownerSid !== input.sid) throw new Error("原会话未移交，请从任务页恢复");
		task.ownerSid = input.sid;
		task.status = action;
		task.checkpoint = required(input.checkpoint, "进度或阻塞原因");
		if (action === "review") {
			task.artifact = required(input.artifact, "交付物");
			task.evidence = required(input.evidence, "验证记录");
		}
	}
	const { status, checkpoint, artifact, evidence } = task;
	task.history = [...old.history, { at, status, checkpoint, artifact, evidence }];
	return task;
}

export function assignment(task) {
	return [
		"任务 " + task.id + "，版本 " + task.revision,
		"目标：" + task.goal, "验收标准：" + task.criteria,
		task.checkpoint && "上次检查点：" + task.checkpoint,
		"先用 task_progress 查询最新记录，核对版本与已有产物，再提交 running 检查点后执行。版本冲突时停止。",
		"不要重复已执行的外部操作。结果不确定时报告 blocked。完成后用 review 提交交付物和验证记录。"
	].filter(Boolean).join("\n");
}

export function recoveryFor(tasks, role) {
	return tasks.filter(t => t.role === role && ["received", "running", "blocked"].includes(t.status))
		.slice(0, 5).map(({ id, status, revision }) => ({ id, status, revision }));
}
