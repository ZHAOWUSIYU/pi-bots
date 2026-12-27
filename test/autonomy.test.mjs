import assert from "node:assert/strict";
import test from "node:test";
import {autonomyFor,updateAutonomy,authorizeSchedule,admitSchedule,checkDelegation,checkManualTask,autonomyTaskGate,gateTool,reserveTool,markAutomationBlocked,publicAutomation,findAutomationTask,scheduleInstruction} from "../lib/autonomy.mjs";
const roles=["boss","neo","echo"],now=1760000000000;
const scope="project-1";
const baseTeam=()=>({projects:[{id:scope,roles:["boss","neo"]},{id:"other",roles:["echo"]}],schedules:[]});
const baseSchedule=(extra={})=>({id:"sched-1",role:"neo",goal:"检查项目当前状态",criteria:"提交证据和推荐行动",projectId:scope,minutes:10,limit:3,runs:0,nextAt:now,paused:false,...extra});
const policy=(team,role,level,extra={})=>updateAutonomy(team,{action:"autonomy-set",role,level,projects:[scope],...extra},null,roles);
function setup({team=baseTeam(),extra={},config={},grantAt=now-1000}={}){
  const schedule=authorizeSchedule(team,baseSchedule(extra),{autonomy:config},null,grantAt);
  team={...team,schedules:[schedule]};
  const opts={team,schedule,tasks:[],roles,now,runtimeReady:true};
  return {team,schedule,opts};
}
function dispatch(opts) {
  const v=admitSchedule(opts); assert.equal(v.ok,true,v.reason);
  const s=v.nextSchedule;
  const task={id:"task-1",role:s.role,goal:s.goal,criteria:s.criteria,status:"queued",revision:1,history:[],...v.taskFields};
  return {team:{...opts.team,schedules:[s]},task,schedule:s};
}
test("L0–L2: legacy manual behavior, configured level and delegation enforce actual scope",()=>{
  let team=baseTeam();
  assert.equal(autonomyFor(team,"neo").level,2);
  assert.doesNotThrow(()=>checkManualTask(team,{role:"neo",projectId:scope}));
  team=policy(team,"neo",0);
  assert.throws(()=>checkManualTask(team,{role:"neo",projectId:scope}),/不允许/);
  team=policy(team,"neo",1);
  assert.doesNotThrow(()=>checkManualTask(team,{role:"neo",projectId:scope}));
  assert.throws(()=>checkDelegation(team,{role:"neo",projectId:scope},"boss"),/委派/);
  team=policy(team,"neo",2);
  assert.doesNotThrow(()=>checkDelegation(team,{role:"neo",projectId:scope},"boss"));
  assert.throws(()=>checkDelegation(team,{role:"neo",projectId:scope},"echo"),/角色无权/);
  assert.throws(()=>checkDelegation(team,{role:"neo"},"boss"),/项目/);
  assert.throws(()=>updateAutonomy(team,{action:"autonomy-set",role:"neo",level:4,projects:[scope],responsibility:"own"}, "neo",roles),/仅用户/);
});
test("L3 owner grant does not mutate L2 role or authorize writes",()=>{
  const team=baseTeam();
  const s=authorizeSchedule(team,baseSchedule(),{},null,now-1000);
  assert.equal(s.authorization.level,3);
  assert.equal(s.authorization.impact,"read-only");
  assert.equal(autonomyFor(team,"neo").level,2);
  assert.throws(()=>authorizeSchedule(team,baseSchedule(),{autonomy:{impact:"write"}},null,now-1000),/只读/);
  assert.throws(()=>authorizeSchedule(team,baseSchedule(),{}, "neo",now-1000),/仅用户/);
  assert.throws(()=>authorizeSchedule(policy(team,"neo",2),baseSchedule(),{},null,now-1000),/权限/);
  const noGrant=admitSchedule({team,schedule:baseSchedule(),tasks:[],roles,now,runtimeReady:true});
  assert.equal(noGrant.ok,false);assert.match(noGrant.reason,/重新授权/);
});
test("L4 explicitly scoped continuous responsibility, cannot change duty and silently reuse authorization",()=>{
  let team=policy(baseTeam(),"neo",4,{responsibility:"Maintain project quality"});
  assert.throws(()=>authorizeSchedule(team,baseSchedule({projectId:null}),{autonomy:{level:4}},null,now-1000),/项目/);
  const s=authorizeSchedule(team,baseSchedule(),{autonomy:{level:4}},null,now-1000);
  assert.equal(s.authorization.responsibility,"Maintain project quality");
  team=policy(team,"neo",4,{responsibility:"new duty"});
  assert.match(admitSchedule({team,schedule:s,roles,tasks:[],now,runtimeReady:true}).reason,/职责已改变/);
});
test("due/inactive and event trigger after accepted scoped task, never duplicate a trigger",()=>{
  const {opts}=setup();
  assert.equal(admitSchedule({...opts,runtimeReady:false}).wait,true);
  assert.equal(admitSchedule({...opts,now:now-1}).wait,true);
  assert.equal(admitSchedule({...opts,tasks:[{role:"neo",status:"review"}]}).wait,true);
  const {task,schedule,team}=dispatch(opts);
  assert.match(scheduleInstruction(task),/只读自动任务/);
  assert.equal(admitSchedule({...opts,tasks:[JSON.parse(JSON.stringify(task))]}).ok,false);
  const restored=JSON.parse(JSON.stringify({team,schedule,tasks:[task]}));
  assert.equal(admitSchedule({...restored,roles,now:now+10*60000,runtimeReady:true}).wait,true);
  assert.equal(admitSchedule({...restored,tasks:[{...task,status:"done"}],roles,now:now+10*60000,runtimeReady:true}).ok,true);
  const ev=setup({extra:{after:"prev",limit:1}});
  assert.match(admitSchedule({...ev.opts,tasks:[{id:"prev",projectId:scope,status:"review"}]}).reason,/等待/);
  assert.equal(admitSchedule({...ev.opts,tasks:[{id:"prev",projectId:"other",status:"done"}]}).ok,false);
  const fired=dispatch({...ev.opts,tasks:[{id:"prev",projectId:scope,status:"done"}]});
  assert.match(admitSchedule({...ev.opts,tasks:[{id:"prev",projectId:scope,status:"done"},{...fired.task,status:"done"}]}).reason,/触发已存在/);
  assert.equal(admitSchedule({...ev.opts,schedule:{...ev.schedule,runs:1}}).ok,false);
});
test("scope changes, tamper, membership removal, pause and resume",()=>{
  const {opts}=setup();const {team,task,schedule}=dispatch(opts);
  assert.equal(autonomyTaskGate(task,team,{now}).ok,true);
  assert.equal(autonomyTaskGate({...task,role:"boss"},team,{now}).ok,false);
  assert.equal(autonomyTaskGate({...task,goal:"new goal"},team,{now}).ok,false);
  assert.equal(autonomyTaskGate(task,{...team,projects:[]},{now}).ok,false);
  assert.equal(admitSchedule({...opts,schedule:{...opts.schedule,goal:"new goal"}}).ok,false);
  let paused=updateAutonomy(team,{action:"autonomy-pause",role:"neo"},null,roles);
  assert.equal(autonomyTaskGate(task,paused,{now}).ok,false);
  paused=updateAutonomy(paused,{action:"autonomy-enable",role:"neo"},null,roles);
  assert.equal(autonomyTaskGate(task,paused,{now}).ok,true);
  assert.equal(autonomyTaskGate(task,{...team,schedules:[{...schedule,paused:true}]},{now}).ok,false);
  const blocked=markAutomationBlocked(task,"检查点暂停",now+100);
  assert.equal(blocked.status,"blocked");assert.equal(blocked.revision,2);
  assert.match(blocked.checkpoint,/检查点暂停/);
  assert.equal(autonomyTaskGate(blocked,team,{now:now+100}).ok,false);
  assert.equal(autonomyTaskGate(blocked,team,{now:now+100,resume:true}).ok,true);
  assert.equal(autonomyTaskGate(blocked,team,{now:task.automation.deadlineAt,resume:true}).ok,false);
});
test("actual automatic tool admission and remaining call budget, not estimated money",()=>{
  const {opts}=setup({config:{maxMinutes:2,maxToolCalls:2}});let {team,task}=dispatch(opts);
  task={...task,status:"running"};
  const args={role:"neo",now,roles};
  const gate=(tool,input={})=>gateTool(task,team,{...args,tool,input});
  assert.equal(gate("bash",{command:"echo hi"}).ok,false);
  assert.equal(gate("write").ok,false);
  assert.equal(gate("mcp_external").ok,false);
  assert.equal(gate("send_to_bot",{to:"boss"}).ok,false);
  assert.equal(gate("tell_user",{images:["secret.txt"]}).ok,false);
  assert.equal(gate("task_progress",{action:"delegate",id:task.id}).ok,false);
  assert.equal(gate("task_progress",{action:"list",id:"other-task"}).ok,false);
  assert.equal(gate("project_room",{action:"post",id:scope}).ok,false);
  assert.equal(gate("project_room",{action:"list",id:"other"}).ok,false);
  assert.equal(gate("project_room",{action:"list",id:scope}).ok,true);
  assert.throws(()=>checkDelegation(team,task,"boss"),/不能启动/);
  for(let i=0;i<2;i++) {
    const r=reserveTool(task,team,{...args,tool:"project_room",input:{action:"list",id:scope}}); assert.ok(r.ok);task=r.task;
  }
  assert.equal(task.revision,1);
  assert.equal(gate("tell_user",{text:"result"}).ok,false);
  assert.equal(publicAutomation(task,team,now).remainingToolCalls,0);
  assert.equal(publicAutomation(task,team,now).actualCost,null);
  assert.equal(gate("bot_state").ok,false); // role state may contain unrelated project records
  assert.equal(gate("task_progress",{action:"list",id:task.id}).statusOnly,true);
  assert.equal(findAutomationTask([task],"neo").id,task.id);
  assert.equal(findAutomationTask([{...task,status:"done"}],"neo"),null);
  assert.equal(markAutomationBlocked(task,"budget").status,"blocked");
});
