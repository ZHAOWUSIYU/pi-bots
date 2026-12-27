import { randomUUID } from "node:crypto";
import { authorizeSchedule,updateAutonomy,scheduleInstruction } from "./autonomy.mjs";
import { goalInstruction } from "./goals.mjs";
import { changeTask, assignment } from "./tasks.mjs";

function field(v, limit = 4000) {
  if (typeof v !== "string" || !v.trim() || v.length > limit) throw Error("请填写完整内容，最多 " + limit + " 字");
  return v.trim();
}

export function scope(team, id, role) {
  if (!id) return;
  const p = team.projects.find(x => x.id === id);
  if (!p || !p.roles.includes(role)) throw Error("项目不存在或该成员不在项目中");
  return p;
}

export function instruction(team, task) {
  const p = scope(team, task.projectId, task.role);
  return [assignment(task), goalInstruction(team,task), scheduleInstruction(task), task.parentId && "上级任务 " + task.parentId,
    p && `项目 ${p.name} (${p.id})，成员 ${p.roles.join(", ")}。背景：${p.brief}。用 project_room 读取最新讨论。`].filter(Boolean).join("\n");
}

export function update(team, input, actor, roles, tasks) {
  const { action, id } = input;
  const projects = team.projects.filter(p => !actor || p.roles.includes(actor));
  if (action === "list") return { projects: projects.filter(p => !id || p.id === id) };
  if (action === "post") {
    const p = projects.find(x => x.id === id);
    if (!p) throw Error("未加入此项目");
    const target = input.target || "";
    if (target && (!p.roles.includes(target) || !roles.includes(target) || target === actor)) throw Error("请选择其他有效成员");
    const parent = p.messages.find(m => m.id === input.replyTo);
    if ((input.replyTo || actor) && !parent) throw Error("请回复现有讨论");
    const mid = randomUUID(), thread = parent?.thread || mid;
    if (actor && p.messages.filter(m => m.thread === thread && m.from !== "user").length >= 8)
      throw Error("此话题已达 8 次 Bot 回复上限，请等待用户开启新讨论");
    const message = { id: mid, thread, replyTo: parent?.id, at: Date.now(), from: actor || "user", text: field(input.text), target };
    const next = { ...p, messages: [...p.messages, message] };
    return { team: { ...team, projects: projectsFor(team, next) }, message,
      notice: target && `项目「${p.name}」讨论：${message.text}\n用 project_room list id=${id} 查看上下文，post id=${id} replyTo=${mid} 回复。讨论不授予执行权限。` };
  }
  if (actor) throw Error("仅用户可管理项目与自动任务");
  if (action?.startsWith("autonomy-")) return {team:updateAutonomy(team,input,actor,roles)};
  if (action === "project") {
    const selected = [...new Set(input.roles || [])];
    if (!selected.length || selected.some(r => !roles.includes(r))) throw Error("请选择有效成员");
    const project = { id: randomUUID(), name: field(input.name, 80), brief: field(input.brief), roles: selected, messages: [] };
    return { team: { ...team, projects: [project, ...projects] }, project };
  }
  if (action === "schedule") {
    const { role, goal, criteria } = changeTask([], { ...input, action: "create" }, null, roles);
    scope(team, input.projectId, role);
    const minutes = Number(input.minutes), limit = Number(input.limit), nextAt = Number(input.nextAt);
    if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 525600 ||
        !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(nextAt) || nextAt < 1)
      throw Error("请检查时间、间隔和执行次数");
    if (input.after && !tasks.some(t => t.id === input.after && t.status !== "done")) throw Error("请选择尚未验收的前置任务");
    const schedule = { id: randomUUID(), role, goal, criteria, projectId: input.projectId, after: input.after,
      minutes, nextAt, limit: minutes && !input.after ? limit : 1, runs: 0, paused: false };
    return { team: { ...team, schedules: [authorizeSchedule(team,schedule,input,actor), ...team.schedules] } };
  }
  const item = team.schedules.find(s => s.id === id);
  if (!item || !["pause", "enable", "delete"].includes(action)) throw Error("找不到自动任务");
  return { team: { ...team, schedules: team.schedules.flatMap(s => s !== item ? [s] :
    action === "delete" ? [] : [action==="enable" && !s.authorization ? authorizeSchedule(team,{...s,paused:false},input,actor) : {...s,paused:action==="pause"}]) } };
}

function projectsFor(team, project) {
  return team.projects.map(p => p.id === project.id ? project : p);
}
