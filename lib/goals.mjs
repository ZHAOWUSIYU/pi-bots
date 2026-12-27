// One structured, role-scoped execution goal linked to the existing durable task.
// Goal definition is frozen while dispatched; task progress is the single run truth.
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const text=(v,label,max=2000)=>{if(typeof v!=="string"||!v.trim()||v.length>max)throw Error(label+"不能为空或过长");return v.trim();};
const list=(v,label,n)=>{if(!Array.isArray(v)||v.length<1||v.length>n)throw Error(label+"须为 1–"+n+" 项");return v.map(x=>text(x,label,800));};
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const terminal=t=>t?.status==="done";
export const goalOf=(team,id)=>team.goals?.find(g=>g.id===id)||null;
export function currentGoal(team,role,tasks){
  const owned=(team.goals||[]).filter(g=>g.role===role);
  return owned.find(g=>!terminal(tasks.find(t=>t.id===g.taskId)))||owned[0]||null;
}
export function goalTask(tasks,role){return tasks.find(t=>t.role===role&&t.goalId&&t.status!=="done")||null;}
function cleanPaths(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>8)throw Error("最多授权8个相对文件路径");
  const paths=value.map(v=>{
    const s=text(v,"文件路径",240);
    if(s.includes("\\")||s.startsWith("/")||s.includes(":")||s.split("/").some(x=>!x||x==="."||x==="..")||/[\u0000-\u001f]/.test(s))throw Error("只允许 Bot 工作目录内明确的相对文件路径");
    return s;
  });
  return [...new Set(paths)];
}
function definition(input,roles,team){
  if(!roles.includes(input.role))throw Error("请选择有效 Bot");
  const projectId=input.projectId||null,supervisor=input.supervisor||null;
  if(projectId&&!team.projects?.some(p=>p.id===projectId&&p.roles.includes(input.role)))throw Error("目标项目未授权给此 Bot");
  if(supervisor&&(supervisor!=="boss"||input.role==="boss"||!roles.includes("boss")||(projectId&&!team.projects?.some(p=>p.id===projectId&&p.roles.includes("boss")))))throw Error("无效主管或项目范围");
  return {role:input.role,projectId,supervisor,objective:text(input.objective,"目标",2000),constraints:list(input.constraints,"约束",8),
    criteria:list(input.criteria,"验收标准",8).map((text,i)=>({id:"c"+(i+1),text})),
    steps:list(input.steps,"计划步骤",12).map((text,i)=>({id:"s"+(i+1),text})),writePaths:cleanPaths(input.writePaths)};
}
export function createGoal(team,tasks,input,roles,at=Date.now()){
  if(typeof input.clientRequestId!=="string"||!/^[a-zA-Z0-9_-]{16,80}$/.test(input.clientRequestId))throw Error("需要稳定的目标创建请求标识");
  const d=definition(input,roles,team),hash=digest(d);
  const prior=(team.goals||[]).find(g=>g.clientRequestId===input.clientRequestId);
  if(prior){if(prior.requestHash!==hash)throw Error("请求标识已用于另一目标");return {team,goal:prior,duplicate:true};}
  if((team.goals||[]).some(g=>g.role===d.role&&!terminal(tasks.find(t=>t.id===g.taskId))))throw Error("此 Bot 已有一个未结束目标");
  const goal={...d,id:randomUUID(),revision:1,createdAt:at,updatedAt:at,clientRequestId:input.clientRequestId,requestHash:hash};
  return {team:{...team,goals:[goal,...(team.goals||[])]},goal};
}
export function editGoal(team,input,roles,at=Date.now()){
  const old=goalOf(team,input.id);
  if(!old||old.revision!==input.revision||old.taskId||old.role!==input.role)throw Error("目标已派发或版本变更，不能修改原约束/验收标准");
  const goal={...old,...definition(input,roles,team),revision:old.revision+1,updatedAt:at};
  return {team:{...team,goals:team.goals.map(g=>g.id===goal.id?goal:g)},goal};
}
export function bindGoal(task,goal){
  if(task.role!==goal.role)throw Error("任务与目标角色不符");
  return {...task,projectId:goal.projectId||undefined,goalId:goal.id,goalRevision:goal.revision,plan:{epoch:1,steps:goal.steps.map(s=>({id:s.id,status:"pending"})),attempts:[],reconcile:null}};
}
export function goalInstruction(team,task){
  if(!task.goalId)return "";
  const g=goalOf(team,task.goalId);if(!g||g.revision!==task.goalRevision)throw Error("任务目标版本不符");
  return ["持久执行目标 "+g.id+" v"+g.revision+": "+g.objective,
    "约束："+g.constraints.join("；"),
    "验收标准："+g.criteria.map(c=>c.id+" "+c.text).join("；"),
    "有序计划："+g.steps.map(s=>s.id+" "+s.text).join("；"),
    "仅可使用允许的本工作区文件路径："+(g.writePaths.join("、")||"无写权限"),
    "当前计划状态："+JSON.stringify(task.plan),
    "先 task_progress list 查询此任务最新 revision。逐步 action=running,stepId,stepStatus=running 再执行；通过 action=running,stepId,stepStatus=reported,evidence 提交每步实际证据。必要时从已有产物读证据，禁止未核对就重复修改。若恢复需核对，提交 action=running,stepId,stepStatus=reconciled,outcome=existing/not-done/unknown,evidence，只有已证实存在的结果可直接标为报告完成；尚未执行需 Owner 授权重试，未知保持阻塞。所有步骤报告后才 review，等待 Owner 逐项验收。目标不授予额外工具权限。"].join("\n");
}
export function applyGoalProgress(old,task,input,goal,actor){
  if(!old?.goalId)return task;
  if(!goal||goal.id!==old.goalId||goal.revision!==old.goalRevision||old.role!==goal.role)throw Error("目标定义不存在或已变更");
  const plan=structuredClone(old.plan),step=plan.steps.find(s=>s.status!=="reported");
  if(actor===null){
    if(input.action==="accept")throw Error("请通过目标逐项验收");
    if(input.action==="resume"){
      plan.epoch=(plan.epoch||1)+1;
      if(input.confirmStopped!==true)throw Error("必须确认原执行已经停止");
      if(step?.status==="running"||plan.attempts.some(a=>a.stepId===step?.id)){
        if(plan.reconcile?.outcome==="not-done"&&input.confirmRetry===true){
          plan.attempts=plan.attempts.map(a=>a.stepId===step.id?{...a,releasedAt:Date.now()}:a);
          plan.reconcile=null;step.status="pending";
        }else plan.reconcile={stepId:step.id,outcome:"unknown",checkpoint:old.checkpoint||"",at:Date.now()};
      }
      task.plan=plan;
    }
    return task;
  }
  if(input.action==="running"){
    if(!step||input.stepId!==step.id)throw Error("只能更新当前有序步骤");
    if(plan.reconcile){
      if(input.stepStatus!=="reconciled"||!["existing","not-done","unknown"].includes(input.outcome))throw Error("必须先核对上次执行，不能盲目重试");
      const evidence=text(input.evidence,"核对证据",2000);
      plan.reconcile={stepId:step.id,outcome:input.outcome,evidence,at:Date.now()};
      if(input.outcome==="existing"){step.status="reported";step.evidence=evidence;step.checkpoint=task.checkpoint;step.reportedAt=Date.now();plan.reconcile=null;}
      else {task.status="blocked";task.checkpoint=task.checkpoint+"；需 Owner 确认后继续";}
    }else if(input.stepStatus==="running"){
      if(step.status==="pending")step.status="running";
      step.checkpoint=task.checkpoint;
    }else if(input.stepStatus==="reported"){
      if(step.status!=="running")throw Error("必须先开始当前步骤");
      step.status="reported";step.checkpoint=task.checkpoint;step.evidence=text(input.evidence,"步骤证据",2000);step.reportedAt=Date.now();
    }else throw Error("需要明确步骤状态");
    task.history.at(-1).status=task.status;task.history.at(-1).checkpoint=task.checkpoint;
  }
  if(input.action==="review"&&(plan.reconcile||plan.steps.some(s=>s.status!=="reported"||!s.evidence)))throw Error("所有步骤必须有报告证据，且不存在不确定执行");
  task.plan=plan;return task;
}
export function pauseGoalTask(task,at=Date.now()){
  if(!task.goalId||!["queued","received","running","blocked"].includes(task.status))throw Error("当前目标不可暂停");
  const checkpoint="Owner 已暂停；原检查点："+(task.checkpoint||"暂无");
  return {...task,status:"blocked",revision:task.revision+1,updatedAt:at,checkpoint,history:[...task.history,{at,status:"blocked",checkpoint}]};
}
export function acceptGoal(team,tasks,input,at=Date.now()){
  const g=goalOf(team,input.id),t=tasks.find(t=>t.id===g?.taskId);
  if(g?.acceptance){
    const exact=input.confirm===true&&Array.isArray(input.criteriaResults)&&input.criteriaResults.length===g.acceptance.criteria.length&&g.acceptance.criteria.every(c=>input.criteriaResults.filter(r=>r.id===c.id&&r.pass===true&&typeof r.evidence==="string"&&r.evidence.trim()===c.evidence).length===1);
    if(exact&&g.revision===input.revision&&g.acceptance.taskRevisionBefore===input.taskRevision)return {team,task:t,goal:g,duplicate:true};
    throw Error("目标已验收，不能替换验收记录");
  }
  if(!g||g.revision!==input.revision||!t||t.goalRevision!==g.revision||t.status!=="review"||t.revision!==input.taskRevision||t.cancelledAt||
     t.plan.reconcile||t.plan.steps.some(s=>s.status!=="reported"||!s.evidence)||!t.artifact||!t.evidence)throw Error("目标尚未满足待验收条件或版本已改变");
  if(input.confirm!==true||!Array.isArray(input.criteriaResults)||input.criteriaResults.length!==g.criteria.length)throw Error("必须逐项明确验收");
  const criteria=g.criteria.map(c=>{
    const hits=input.criteriaResults.filter(r=>r.id===c.id);
    if(hits.length!==1||hits[0].pass!==true)throw Error("有未通过或缺失的验收项");
    return {id:c.id,pass:true,evidence:text(hits[0].evidence,"验收证据",2000)};
  });
  const task={...t,status:"done",revision:t.revision+1,updatedAt:at,history:[...t.history,{at,status:"done",checkpoint:t.checkpoint,artifact:t.artifact,evidence:t.evidence}]};
  const goal={...g,updatedAt:at,acceptance:{at,goalRevision:g.revision,taskId:t.id,taskRevisionBefore:t.revision,taskRevision:task.revision,criteria,artifact:t.artifact,evidence:t.evidence,by:"owner"}};
  return {team:{...team,goals:team.goals.map(x=>x===g?goal:x)},task,goal};
}
export function publicGoal(team,role,tasks,sid){
  const g=currentGoal(team,role,tasks);if(!g)return null;
  const t=tasks.find(t=>t.id===g.taskId);
  return {id:g.id,role,projectId:g.projectId,supervisor:g.supervisor,revision:g.revision,objective:g.objective,constraints:g.constraints,criteria:g.criteria,steps:g.steps,writePaths:g.writePaths,
    status:g.acceptance?"completed":t?.cancelledAt?"cancelled":t?.status||"draft",taskId:t?.id||null,taskRevision:t?.revision||null,
    plan:t?.plan||null,checkpoint:t?.checkpoint||null,artifact:t?.artifact||null,evidence:t?.evidence||null,
    requiresHandover:!!(sid&&t?.ownerSid&&t.ownerSid!==sid),acceptance:g.acceptance||null};
}
function safeWorkspace(cwd,requested){
  if(!cwd||typeof requested!=="string"||!requested||requested.startsWith("~"))throw Error("缺少工作目录或路径");
  const base=fs.realpathSync(cwd),target=path.resolve(base,requested),rel=path.relative(base,target);
  if(!rel||rel.startsWith(".."+path.sep)||rel===".."||path.isAbsolute(rel))throw Error("路径不在当前 Bot 工作目录内");
  let cur=base;
  for(const part of rel.split(path.sep)){
    cur=path.join(cur,part);
    let st;try{st=fs.lstatSync(cur);}catch(e){if(e.code==="ENOENT")break;throw e;}
    if(st.isSymbolicLink()||(!st.isDirectory()&&(!st.isFile()||st.nlink>1)))throw Error("目标路径不是独立普通文件");
  }
  return rel.split(path.sep).join("/");
}
export function goalToolGate(task,goal,bot,input){
  if(!task)return {ok:true};
  const fail=reason=>({ok:false,reason});
  if(!goal||goal.revision!==task.goalRevision||goal.role!==bot.role)return fail("目标版本或角色不符");
  const tool=input.tool,p=input.input||{};
  if(input.goalTaskId!==task.id||input.goalRunEpoch!==task.plan.epoch)return fail("目标任务或执行轮次未绑定");
  if(["bot_state","tell_user"].includes(tool))return tool==="tell_user"&&p.images?.length?fail("目标报告不能附带任意文件"):{ok:true};
  if(tool==="task_progress")return p.id===task.id&&["list","running","blocked","review"].includes(p.action)?{ok:true}:fail("只能操作当前目标任务");
  if(!task.ownerSid||task.ownerSid!==bot.sid||input.goalTaskId!==task.id)return fail("需要已接收的目标执行会话");
  if(["read","find","grep","ls"].includes(tool)){
    // File reads are confined; default cwd for ls/find/grep is allowed.
    try{if(p.path&&p.path!==".")safeWorkspace(bot.cwd,p.path);return {ok:true};}catch(e){return fail(e.message);}
  }
  if(!["write","edit"].includes(tool))return fail("当前目标只支持明确的本地文件步骤，其他工具未授权");
  const step=task.plan.steps.find(s=>s.status!=="reported");
  if(task.status!=="running"||task.plan.reconcile||step?.status!=="running")return fail("必须先开始当前步骤或核对不确定的上次执行");
  let rel;try{rel=safeWorkspace(bot.cwd,p.path);}catch(e){return fail(e.message);}
  if(!goal.writePaths.includes(rel))return fail("文件不在 Owner 明确允许的修改路径");
  if(task.plan.attempts.some(a=>a.stepId===step.id&&a.path===rel&&!a.releasedAt))return fail("已记录该步骤的修改尝试；请读取核对，不要重复");
  const next={...task,plan:{...task.plan,attempts:[...task.plan.attempts,{stepId:step.id,path:rel,tool,at:Date.now()}]}};
  return {ok:true,task:next};
}

export function supervisedGoals(team,role,tasks){
  if(role!=="boss")return [];
  const allowed=(team.goals||[]).filter(g=>g.supervisor===role&&(!g.projectId||team.projects?.some(p=>p.id===g.projectId&&p.roles.includes(role)&&p.roles.includes(g.role))));
  return allowed.slice(0,10).map(g=>{
    const t=tasks.find(t=>t.id===g.taskId);
    const shorten=x=>typeof x==="string"?x.replace(/(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{12,}|AKIA[A-Z0-9]{16}|(?:password|passwd|api[_ -]?key|access[_ -]?token|密码|密钥|令牌)\s*[:=：]\s*\S+)/giu,"[已隐去敏感字段]").slice(0,500):null;
    return {id:g.id,role:g.role,projectId:g.projectId,revision:g.revision,objective:shorten(g.objective),
      status:g.acceptance?"completed":t?.cancelledAt?"cancelled":t?.status||"draft",taskId:t?.id||null,taskRevision:t?.revision||null,
      completedSteps:t?.plan?.steps.filter(s=>s.status==="reported").length||0,totalSteps:g.steps.length,
      currentStepId:t?.plan?.steps.find(s=>s.status!=="reported")?.id||null,checkpoint:shorten(t?.checkpoint),
      blocker:t?.status==="blocked"?shorten(t.checkpoint):null,needsHandover:!!t?.plan?.reconcile,
      artifact:shorten(t?.artifact),evidence:shorten(t?.evidence),accepted:!!g.acceptance};
  });
}
