# Pi Bots 自主运行：最小接线说明

本模块只采用现成 Hub 的 team / schedules / tasks / pending.json / 任务验收和调度循环。没有新增后台服务、模型调用或虚构费用计量。默认手动任务仍是既有 L2；用户点击新增自动任务只为该条任务授权 L3（只读）。L4 必须另行将角色配置成 L4，并指定项目范围和明确长期职责。

## 1. Hub / workspace 入口

- 复制 lib/autonomy.mjs 和 test/autonomy.test.mjs。
- /api/team 的 workspace.update 原有 owner 检查后，支持 autonomy-set / autonomy-pause / autonomy-enable：在 owner-only 区域调用 updateAutonomy(team,input,actor,roles)，返回 {team: next}，原 snapshot 持久化。
- 构造现有 schedule 后，用 authorizeSchedule(team,schedule,input,actor) 返回有 authorization 的新 schedule，再存入 team。旧磁盘记录无 grant 时不自动运行；用户主动点击「启用」时可以在旧记录上调用 authorizeSchedule 重新获得只读授权并保持 runs。不要静默为遗留记录加授权。暂停/启用普通 schedule 仍保留原 grant。
- role policy 默认 L2，不自动发起计划。显式设定 L0 只问答；L1 手动执行；L2 可委派；L3 发现；L4 持续负责。调用 checkManualTask(team,task) 检查手动 create/resume，调用 checkDelegation(team,parent,input.role) 检查 delegate（再对目标 task 检查 manual scope）。L4 的长期职责从 owner 输入，不得把 Bot 自己的记忆/反思当权限。
- 自动任务的 owner resume 调用 autonomyTaskGate(oldTask,team,{roles,resume:true})；未到截止且授权未暂停、预算未尽才可从现有检查点续做；保留 task.automation 和 triggerId。耗尽、过期、取消授权需要 owner 明确重新安排任务，不能自动补发。owner accept 不受此 gate 阻碍。

## 2. 原 tickSchedules() 替换调度条件

保持原循环和异常回滚：
  const live = findRole(s.role);
  const runtimeReady = Boolean(live && now()-live.lastSeen<30000 &&
    live.state==="idle" && live.ackV1 && live.autonomyV1===1 &&
    live.runtimeModel && !pending.some(e=>e.role===s.role));
  const permit = admitSchedule({team,schedule:s,tasks,roles:availableRoles(),now:now(),runtimeReady});
  if (!permit.ok) continue;
  const task = changeTask([], {...s,action:"create"}, null, availableRoles());
  Object.assign(task,permit.taskFields);
  team = {...team,schedules:team.schedules.map(x=>x.id===s.id?permit.nextSchedule:x)};
  send("user",task.role,instruction(team,task),{taskId:task.id},[],[task,...tasks]);

仍按原代码检查 send 结果与 rollback；send() 同一次 snapshot 原子提交 pending 消息、任务和 schedule runs/lastTriggerId。仅在这一原子提交成功后 push 更新。不得先发消息再独立保存 trigger identity。预检失败时不花预算、不派发，没有 catch-up burst；非 wait 的错误可由 owner UI 显示原因而不是伪造状态。

在现成 task assignment/instruction 中附加 scheduleInstruction(task)。

## 3. 实际运行时限制（不是仅靠 prompt）

桥接 hello 要提交 autonomyV1: 1，Hub fresh.autonomyV1 只在已安装下文的实际拦截器时记录。未更新 bridge、离线、忙碌、没有实际 runtimeModel 均不能启动自动运行。不要以配置值、连接存在或 mock 代替真实模型。

增加轻量 Hub POST /api/autonomy/guard：sid 来自当前连接、验证最新心跳与 role，拒绝任意外部角色；不接受调用者自报角色。用 findAutomationTask(tasks,bot.role) 获取其开放的自动任务。
- status 请求返回 publicAutomation(task,team,now())（或 null）供 bridge 设定运行 deadline；
- tool 请求（实际 toolName 和 input）同步执行 reserveTool(task,team,{role:bot.role,tool,input,roles:availableRoles(),now:now()})；
  如返回新 task，用 snapshot(pending, tasks.map(t=>t.id===newTask.id?newTask:t)) 原子持久化，成功才 permit；错误或 Hub 不可达必须拒绝工具调用。
- tool gate 不覆盖原工具白名单，不赋予新的工具权限。
- 每次原任务状态更新和实际 start 前也检查授权。不能通过任务更新参数写入 automation metadata。机器人不能创建 schedule 或变更 policy。
- 现成 bridge tool_call 钩子改为 async；每次实际调用前问 Hub guard，失败返回 {block:true,reason:...}；成功再执行原日志。不得仅在 prompt 注入预算。限制角色的所有会话，防止恢复后换 SID 绕过。
- 自动任务不允许读取本地文件、shell、MCP、网络、附件、其他 Bot 委派或修改项目记录。只允许当前 task_progress、授权 project_room 的 list、无附件 tell_user；原 bot_state 会返回其他项目中的角色任务，因此自动执行中禁止该工具；当前任务状态从 task_progress 精确 id 中得到。自动任务不得通过用户身份启动下游执行。
- deadline：bridge 在 before_agent_start 到 Hub 读取真实 gate 状态；设置 timer 到 deadlineAt 调 ctx.abort()，结束清理。Hub 已有 tick 同时检查开放自动任务的 autonomyTaskGate；授权撤回/暂停/预算耗尽/到期，用 markAutomationBlocked 更新 task（版本和检查点保留）并对该 role 当前运行会话发送现有 abort 控制。不新建 daemon。模型调用发生在授权时间内；计费额度仍未知，不能声称账户余额/费用。
- 手动任务与自动任务不要混用一个 Bot 运行中的开放任务；自动任务只有全部归档后才继续下一触发。

## 4. 实际可验证范围

Node --test test/autonomy.test.mjs 已独立通过 6 组测试：L0-L2、owner scope、L3/L4、定时与验收事件、重启快照/重复 trigger、暂停恢复、实际调用上限和高影响工具拒绝。上述 Hub/bridge 接线和真实 Pi 模型仍需集成测试；此模块单测不等于生产端到端授权。原 Hub 是单用户 localhost 进程，不是多租户认证服务或 OS 沙箱；不要宣称可抵御已经持有 shell 或直接磁盘权限的恶意插件。本版本有意不承诺 autonomous code-writing/deployment，先把只读持续监测收敛到明确授权。
