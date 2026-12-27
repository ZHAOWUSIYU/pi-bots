import assert from "node:assert/strict";import fs from "node:fs";import os from "node:os";import path from "node:path";import {spawn} from "node:child_process";import {once} from "node:events";import {randomUUID} from "node:crypto";import {setTimeout as delay} from "node:timers/promises";import {pathToFileURL} from "node:url";
const system=process.env.MEMORY_RAG_SYSTEM;
const root=fs.mkdtempSync(path.join(os.tmpdir(),"pibot-reflect-review-")),data=path.join(root,"data"),rag=path.join(root,"rag"),cfg=path.join(root,"config.json"),token=randomUUID()+randomUUID();
fs.mkdirSync(path.join(rag,"experience"),{recursive:true});fs.mkdirSync(path.join(rag,"system"));for(const f of ["memory.mjs","lib.mjs","store.mjs"])fs.copyFileSync(path.join(system,f),path.join(rag,"system",f));
const {formatExperience}=await import(pathToFileURL(path.join(rag,"system","memory.mjs")).href);
function put(id,text){fs.writeFileSync(path.join(rag,"experience",id+".md"),formatExperience({title:id,scope:"通用",updated:"2026-12-20",verified:"2026-12-21",origin:"dream",sources:["fixture:source#1"],body:text}));}
put("fixture-a","Verified reusable test pattern A.");put("fixture-b","Verified corroborating pattern B.");put("fixture-c","PRIVATE_OUTSIDE_SELECTED_GRANT");
fs.writeFileSync(cfg,'{"modules":{}}');let child,base;
const keys={boss:randomUUID()+randomUUID(),"dv-a":randomUUID()+randomUUID()};
async function stop(){if(child?.exitCode===null&&!child.signalCode){const e=once(child,"exit");child.kill();await e;}}
async function boot(){await stop();child=spawn(process.execPath,[path.resolve("hub.mjs")],{env:{PATH:process.env.PATH,HOME:root,BOT_HUB_DATA:data,BOT_HUB_CONFIG:cfg,BOT_HUB_DEFS:path.join(root,"defs"),BOT_HUB_PORT:"0",BOT_MEMORY_RAG_ROOT:rag,BOT_GROWTH_OWNER_TOKEN:token},stdio:["ignore","pipe","inherit"]});const [line]=await once(child.stdout,"data",{signal:AbortSignal.timeout(5000)});base=String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+"api/";}
async function api(route,b,owner=false){const response=await fetch(base+route,{signal:AbortSignal.timeout(3000),...(b&&{method:"POST",body:JSON.stringify(b),headers:owner?{"x-pi-bots-owner-token":token}:{}})});return {http:response.status,...await response.json()};}
const ok=x=>{assert.equal(x.ok,true,JSON.stringify(x));return x;};const no=x=>assert.equal(x.ok,false,JSON.stringify(x));
const owner=req=>api("growth",req,true);const ref=(req,yes=true)=>api("growth/reflect",req,yes);
const bot=(request,sid="boss",other={})=>api("bot/growth",{sid,sessionKey:keys[sid],request,...other});
async function hello(role){const ticket=ok(await api("growth/enroll",{role},true)).key;ok(await api("hello",{sid:role,role,ackV1:true,autonomyV1:1,reflectionV1:1,growthSessionKey:keys[role],growthEnrollment:ticket}));ok(await api("event",{sid:role,ev:{type:"tools",model:"fixture/scripted",tools:[{name:"super_growth"}]}}));}
async function getTask(id){return (await api("state")).tasks.find(t=>t.id===id);}
async function grant(eid){
  let t=ok(await api("tasks",{action:"create",role:"boss",goal:"Synthetic task "+eid,criteria:"Check fixture"})).task;
  let m=(await api("poll?sid=boss&wait=30")).messages.find(m=>m.taskId===t.id);assert(m);
  ok(await api("ack",{sid:"boss",ids:[m.id]}));t=ok(await api("tasks",{action:"review",sid:"boss",id:t.id,revision:t.revision,checkpoint:"Done",artifact:"fixture.txt",evidence:"Synthetic evidence"})).task;
  t=ok(await api("tasks",{action:"accept",id:t.id,revision:t.revision})).task;
  const e=ok(await owner({action:"inspectExperience",experienceId:eid})).experience;
  return ok(await owner({action:"grantExperience",role:"boss",taskId:t.id,experienceId:eid,hash:e.hash,confirmShare:true})).grant;
}
async function run(grants,maxToolCalls=24){
  const result=ok(await ref({action:"run",role:"boss",grantIds:grants,confirm:true,maxToolCalls,maxMinutes:1}));
  let t;for(let i=0;i<60;i++){t=(await api("state")).tasks.find(t=>t.scheduleId===result.scheduleId);if(t)break;await delay(50);}
  assert(t,"reflection not dispatched");
  const messages=(await api("poll?sid=boss&wait=50")).messages,m=messages.find(x=>x.taskId===t.id);assert.equal(m.automationTaskId,t.id);
  ok(await api("ack",{sid:"boss",ids:[m.id]}));return getTask(t.id);
}
async function permit(task,request,tool="super_growth"){
  return api("autonomy/guard",{sid:"boss",sessionKey:keys.boss,action:"tool",tool,input:tool==="super_growth"?{request}:request,automationTaskId:task.id});
}
async function grow(task,request){const p=ok(await permit(task,request)).permit;assert(p);return bot(request,"boss",{automationTaskId:task.id,permit:p});}
const reflect={summary:"Use a verified procedural pattern.",trigger:"When verifying a similar result",steps:["Compare source facts with actual result"],verification:"Check current acceptance criteria",caution:"Never assume old evidence grants authority."};
try {
 await boot();await hello("boss");await hello("dv-a");
 const a=await grant("fixture-a"),b=await grant("fixture-b"),c=await grant("fixture-c");
 no(await ref({action:"run",role:"boss",grantIds:[a.id,b.id],confirm:true},false));
 no(await ref({action:"run",role:"boss",grantIds:[a.id,b.id],confirm:false}));
 const t=await run([a.id,b.id]);
 assert.equal(t.automation.impact,"reflection-proposal");assert.deepEqual([...t.automation.reflection.grantIds].sort(),[a.id,b.id].sort());
 const request={action:"reflectionContext"};
 no(await bot(request)); // even valid session cannot bypass per-call permit
 const ticket=ok(await permit(t,request)).permit;
 no(await bot({action:"readExperience",grantId:a.id},"boss",{automationTaskId:t.id,permit:ticket})); // digest mismatch and burns it
 no(await bot(request,"boss",{automationTaskId:t.id,permit:ticket}));
 const ctx=ok(await grow(t,request));assert.equal(ctx.grants.length,2);assert(!JSON.stringify(ctx).includes(c.id));assert(!JSON.stringify(ctx).includes("PRIVATE_OUTSIDE_SELECTED_GRANT"));
 no(await permit(t,{action:"readExperience",grantId:c.id}));
 no(await permit(t,{action:"validate",id:"bogus"}));
 no(await permit(t,{action:"approve"}));
 no(await permit(t,{command:"fixture-only"},"bash"));
 const proposal={action:"propose",grantId:a.id,supportingGrantIds:[b.id],skill:"fixture-reflection",reflection:reflect};
 no(await grow(t,proposal)); // no actual reads yet
 ok(await grow(t,{action:"readExperience",grantId:a.id}));
 ok(await grow(t,{action:"readExperience",grantId:b.id}));
 const theme=ok(await grow(t,{action:"upsertTheme",title:"Fixture Pattern",summary:"Compare the two verified notes",conflicts:[],grantIds:[a.id,b.id]})).theme;
 const p=ok(await grow(t,proposal)).candidate;assert.equal(p.supplementalSources.length,1);assert.equal(p.reflectionRunId,t.id);
 no(await grow(t,{...proposal,skill:"second-unallowed"}));
 assert(!(await api("catalog?role=boss")).skills.some(s=>s.name===p.skill));
 const current=await getTask(t.id);
 ok(await permit(t,{id:t.id,action:"review"},"task_progress"));
 const reviewed=ok(await api("tasks",{action:"review",sid:"boss",id:t.id,revision:current.revision,checkpoint:"Fixture completed",artifact:"Reference only",evidence:"Synthetic evidence"})).task;
 assert.equal(reviewed.reflectionResult.themes[0].id,theme.id);assert.equal(reviewed.reflectionResult.candidates[0].id,p.id);
 ok(await api("tasks",{action:"accept",id:t.id,revision:reviewed.revision}));
 const assigned=ok(await owner({action:"assign",id:p.id,revision:p.revision,reviewer:"dv-a",context:"Fixture verified sources",confirmShare:true})).candidate;
 const packet=ok(await bot({action:"get",id:assigned.id},"dv-a")).candidate;assert.equal(packet.sourceCount,2);
 const validated=ok(await bot({action:"validate",id:assigned.id,revision:assigned.revision,reviewHash:packet.reviewHash,decision:"pass",note:"Verified synthetic comparison"},"dv-a")).candidate;
 no(await bot({action:"approve",id:p.id,revision:validated.revision,confirm:true}));
 const v=ok(await owner({action:"approve",id:p.id,revision:validated.revision,confirm:true}));assert.equal(v.skill.activeVersion,1);
 const t2=await run([a.id,b.id]);
 for(const g of [a,b])ok(await grow(t2,{action:"readExperience",grantId:g.id}));
 const modified={...proposal,reflection:{...reflect,summary:"Updated method with new fixture comparison"}};
 no(await grow(t2,modified)); // revision requires read of current published artifact
 ok(await grow(t2,{action:"artifact",role:"boss",skill:p.skill}));
 const p2=ok(await grow(t2,modified)).candidate;assert.equal(p2.baseSkillRevision,v.skill.revision);
 put("fixture-b","Modified source after reflection proposal.");
 no(await permit(t2,{action:"reflectionContext"}));
 no(await owner({action:"assign",id:p2.id,revision:p2.revision,reviewer:"dv-a",context:"Stale source",confirmShare:true}));
 const current2=await getTask(t2.id);
 ok(await api("tasks",{action:"cancel",id:t2.id,revision:current2.revision}));
 assert.equal((await getTask(t2.id)).cancelledAt>0,true);
 no(await bot({action:"reflectionContext"},"boss",{automationTaskId:t2.id,permit:"invalid"}));
 console.log("PASS actual Hub: owner trigger, closed direct bypass, one-use hashed permit, bounded source reads, themes+one candidate, actual result, independent review/approval, revision read receipt, stale source stops and cancel");
 await boot();const ownerState=ok(await owner({action:"list",role:"boss"}));assert(ownerState.candidates.some(x=>x.id===p.id&&x.status==="approved"));assert(ownerState.candidates.some(x=>x.id===p2.id&&x.status==="proposed"));assert(!(await api("catalog?role=boss")).skills.some(s=>s.name===p.skill));
 console.log("PASS restart preserves candidates and hides stale approved artifact; no duplicate publication");
}finally{await stop();fs.rmSync(root,{recursive:true,force:true});}
