// Real native Pi RPC + original memory-rag parser + scripted local provider.
// Tests the flow and actual tool calls, NOT model semantic/reasoning quality.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import {once} from "node:events";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createRequire} from "node:module";
import {setTimeout as delay} from "node:timers/promises";
const repo=fileURLToPath(new URL("../",import.meta.url)),external=process.env.MEMORY_RAG_SYSTEM;
assert(external,"Set MEMORY_RAG_SYSTEM to original memory-rag/system");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"pi-reflection-rpc-")),rag=path.join(root,"rag");
fs.mkdirSync(path.join(rag,"system"),{recursive:true});fs.mkdirSync(path.join(rag,"experience"));
for(const f of ["memory.mjs","lib.mjs","store.mjs"])fs.copyFileSync(path.join(external,f),path.join(rag,"system",f));
const {formatExperience}=await import(pathToFileURL(path.join(rag,"system","memory.mjs")).href);
for(const [id,title,body] of [["verify-a","Review source","Compare acceptance criteria with the original source."],["verify-b","Review result","Verify completed file with acceptance criteria and record evidence."]]){
 fs.writeFileSync(path.join(rag,"experience",id+".md"),formatExperience({title,scope:"通用",updated:"2026-12-20",verified:"2026-12-21",origin:"dream",sources:["fixture:"+id],body}));
}
fs.writeFileSync(path.join(root,"config.json"),'{"modules":{}}');
const tokens={owner:randomUUID()+randomUUID(),seed:randomUUID()+randomUUID()};
let hub,pi,browser,page,base,grants=[],turn=0,jobId,revision,providerError,mode="initial";
async function stop(p){if(p?.pid&&p.exitCode===null&&!p.signalCode){const e=once(p,"exit");p.kill("SIGKILL");await e;}}
async function api(route,body,auth){return (await fetch(base+route,{signal:AbortSignal.timeout(4000),...(body&&{method:"POST",headers:auth?{"x-pi-bots-owner-token":auth}:{},body:JSON.stringify(body)})})).json();}
const ok=r=>{assert.equal(r.ok,true,r.error||r.reason);return r;},owner=b=>api("growth",b,tokens.owner);
const server=http.createServer(async(req,res)=>{
 try{
  let raw="";for await(const data of req)raw+=data;const b=JSON.parse(raw);
  assert.match(JSON.stringify(b.messages),/Self-reflection|自我反思/,"native skill was not delivered to actual Pi model");
  const task=(await api("state")).tasks.find(t=>t.automation?.impact==="reflection-proposal"&&t.status!=="done");
  assert(task);jobId=task.id;revision=task.revision;
  const prev=b.messages.filter(m=>m.role==="tool").at(-1);
  if(turn>0)assert.equal(JSON.parse(typeof prev.content==="string"?prev.content:prev.content[0].text).ok,true,"previous actual Pi tool failed");
  const reflection={summary:"Source-backed review pattern",trigger:"When verifying a deliverable",steps:["Read original criteria","Compare the result","Record evidence"],verification:"Verify evidence against criteria",caution:"Do not overstate uncertain evidence"};
  const steps=mode==="nochange"?[["task_progress",{id:jobId,revision,action:"running",checkpoint:"Checking prior review"}],["super_growth",{request:{action:"reflectionContext"}}],["task_progress",{id:jobId,revision,action:"review",checkpoint:"No new evidence; no change",artifact:"Existing theme/candidate retained",evidence:"No changed verified sources"}]]:[
   ["task_progress",{id:jobId,revision,action:"running",checkpoint:"Reviewing authorized Dream evidence"}],
   ["super_growth",{request:{action:"reflectionContext"}}],
   ["super_growth",{request:{action:"readExperience",grantId:grants[0]}}],
   ["super_growth",{request:{action:"readExperience",grantId:grants[1]}}],
   ["super_growth",{request:{action:"upsertTheme",title:"Verification",summary:"Compare source and result against criteria",conflicts:[],grantIds:grants}}],
   ["super_growth",{request:{action:"propose",grantId:grants[0],supportingGrantIds:[grants[1]],skill:"verified-review",reflection}}],
   ["task_progress",{id:jobId,revision,action:"review",checkpoint:"One theme and candidate submitted",artifact:"Theme and candidate in growth",evidence:"Compared two verified Dream records"}]
  ];
  const item=steps[turn++],delta=item?{tool_calls:[{index:0,id:"call-"+turn,type:"function",function:{name:item[0],arguments:JSON.stringify(item[1])}}]}:{content:mode==="initial"?"REFLECTION_SCRIPTED_OK":"REFLECTION_NOCHANGE_OK"};
  res.setHeader("Content-Type","text/event-stream");
  for(const [part,reason] of [[{role:"assistant"},null],[delta,null],[{},item?"tool_calls":"stop"]]){
    res.write("data: "+JSON.stringify({id:"reflection-fixture",model:"local",object:"chat.completion.chunk",choices:[{index:0,delta:part,finish_reason:reason}]})+"\n\n");
  }res.end("data: [DONE]\n\n");
 }catch(e){providerError=e;console.error("provider:",e);res.statusCode=500;res.end("{}");}
});
async function until(check,msg){for(let i=0;i<240;i++){if(providerError)throw providerError;if(await check())return;await delay(100);}throw Error(msg);}
try{
 server.listen(0,"127.0.0.1");await once(server,"listening");
 fs.writeFileSync(path.join(root,"models.json"),JSON.stringify({providers:{fixture:{baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",api:"openai-completions",apiKey:"fixture",models:[{id:"local",name:"local-scripted"}]}}}));
 hub=spawn(process.execPath,[path.join(repo,"hub.mjs")],{env:{...process.env,BOT_HUB_PORT:"0",BOT_HUB_CONFIG:path.join(root,"config.json"),BOT_HUB_DATA:path.join(root,"data"),BOT_HUB_DEFS:path.join(root,"bots"),BOT_MEMORY_RAG_ROOT:rag,BOT_GROWTH_OWNER_TOKEN:tokens.owner},stdio:["ignore","pipe","inherit"]});
 base=String((await once(hub.stdout,"data"))[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+"api/";
 const ticket=ok(await api("growth/enroll",{role:"boss"},tokens.owner)).key;
 ok(await api("hello",{sid:"seed",role:"boss",ackV1:true,growthSessionKey:tokens.seed,growthEnrollment:ticket}));
 const t=ok(await api("tasks",{action:"create",role:"boss",goal:"Verify deliverable",criteria:"Inspect result"})).task;
 await api("poll?sid=seed&wait=50");
 const reviewed=ok(await api("tasks",{action:"review",sid:"seed",id:t.id,revision:t.revision,checkpoint:"Verified",artifact:"fixture.txt",evidence:"Checked source"})).task;
 ok(await api("tasks",{action:"accept",id:t.id,revision:reviewed.revision}));
 for(const experienceId of ["verify-a","verify-b"]){
  const e=ok(await owner({action:"inspectExperience",experienceId})).experience;
  grants.push(ok(await owner({action:"grantExperience",role:"boss",taskId:t.id,experienceId,hash:e.hash,confirmShare:true})).grant.id);
 }
 await api("bye",{sid:"seed"});
 ok(await api("bot/update",{name:"boss",model:"fixture/local"}));
 const env={PATH:process.env.PATH,HOME:root,PI_CODING_AGENT_DIR:root,PI_SKIP_VERSION_CHECK:"1",PI_BOTS_ASSIGNED_ROLE:"boss",PI_BOTS_GROWTH_ENROLLMENT:ticket,PI_MEMORY_DISTILL:"1",BOT_HUB_PORT:new URL(base).port};
 pi=spawn(process.env.PI_BIN||"pi",["--mode","rpc","--model","fixture/local","-ne","-e",path.join(repo,"bridge/index.ts")],{cwd:root,env,stdio:["pipe","pipe","inherit"]});
 pi.stdout.on("data",d=>{if(String(d).includes("extension_error"))console.error(String(d).slice(0,600));});
 await until(async()=>{const s=await api("state");return s.bots.some(b=>b.role==="boss"&&b.alive&&b.runtimeModel==="fixture/local");},"Pi not ready");
 const req={action:"run",role:"boss",grantIds:grants,confirm:true,maxToolCalls:12};
 assert.equal((await api("growth/reflect",req)).ok,false);
 if(process.argv.includes("--browser")){
  const {chromium}=createRequire(import.meta.url)("playwright");
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
  page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(base.replace(/api\/$/,""));
  await page.waitForSelector('#contacts [data-role="boss"]');
  await page.click('#work [data-act="inspector"][data-arg="reflection"]');
  await page.waitForSelector('#work :text("已支持 · 尚未安排")');
  await page.click('#work [data-act="inspector-edit"]');
  await page.waitForSelector("#config[open] #reflect-token");assert.equal(await page.locator("#sections [data-config-tab]").count(),6);assert.equal(await page.locator("#sections [data-config-tab=memory]").count(),0);await page.fill("#reflect-token",tokens.owner);
  await page.click('[data-reflection-action="eligible"]');
  for(const id of grants)await page.check('#reflect-grants input[value="'+id+'"]');
  await page.click('[data-reflection-action="run"]');
  await page.waitForSelector('#reflect-message:text("已安排反思")');
  assert.equal(await page.inputValue("#reflect-token"),"");
  assert.deepEqual(errors,[]);
  console.log("ok: actual Chromium Owner token + granted experience selection and immediate reflection");
 }else ok(await api("growth/reflect",req,tokens.owner));
 await until(async()=>(await api("state")).tasks.some(t=>t.id===jobId&&t.status==="review"),"Reflection review not reached");
 await until(async()=>(await api("state")).feed.some(x=>x.text==="REFLECTION_SCRIPTED_OK"),"Reflection final not reached");
 const job=(await api("state")).tasks.find(t=>t.id===jobId);
 assert.equal(job.reflectionResult.candidates.length,1);assert.equal(job.reflectionResult.themes.length,1);
 const g=ok(await owner({action:"list",role:"boss"}));assert.equal(g.candidates.length,1);assert.equal(g.candidates[0].status,"proposed");assert.equal(g.candidates[0].supplementalSources.length,1);assert.equal(g.skills.length,0);
 const themes=ok(await owner({action:"listThemes",role:"boss"}));assert.equal(themes.themes[0].sources.length,2);
 if(page){
  await page.click('#config [data-config="close"]');await page.click('#work [data-act="inspector"][data-arg="lesson"]');
  await page.locator('#work').filter({hasText:"Verification"}).waitFor();
  assert.match(await page.locator('#work').innerText(),/已核证\s*2 条/);
  assert.equal(await page.locator('#work [data-act=inspector]').count(),6);
  if(process.env.REFLECTION_SCREEN_DIR)await page.screenshot({path:path.join(process.env.REFLECTION_SCREEN_DIR,"experience.png")});
  await page.click('#work [data-act="inspector-edit"]');await page.waitForSelector('#experienceSummary:not([hidden])');
  assert.match(await page.locator("#experienceSummary").innerText(),/Verification/);
  if(process.env.REFLECTION_SCREEN_DIR)await page.screenshot({path:path.join(process.env.REFLECTION_SCREEN_DIR,"experience-manager.png")});
  await page.click('#config [data-config="close"]');
 }
 assert(!JSON.stringify(await api("state")).includes("Compare acceptance criteria with the original source."));
 ok(await api("tasks",{action:"accept",id:job.id,revision:job.revision}));
 const oldId=jobId;mode="nochange";turn=0;
 const nextAt=Date.now()+1800;
 ok(await api("growth/reflect",{action:"schedule",role:"boss",grantIds:grants,confirm:true,limit:1,minutes:0,nextAt},tokens.owner));
 assert.equal((await api("state")).tasks.filter(t=>t.automation?.impact==="reflection-proposal").length,1);
 await delay(500);assert.equal((await api("state")).tasks.filter(t=>t.automation?.impact==="reflection-proposal").length,1);
 await until(async()=>(await api("state")).tasks.some(t=>t.id!==oldId&&t.id===jobId&&t.status==="review"),"Scheduled reflection not executed");
 await until(async()=>(await api("state")).feed.some(x=>x.text==="REFLECTION_NOCHANGE_OK"),"Scheduled final not received");
 assert.equal(ok(await owner({action:"list",role:"boss"})).candidates.length,1);
 assert.equal(ok(await owner({action:"listThemes",role:"boss"})).themes.length,1);
 console.log("ok: actual Pi native self-reflection Skill prompt, scripted model reads two real verified Dream records, submits one linked theme and draft Skill, no automatic publication; future schedule executes a no-change run without duplication");
}finally{await browser?.close();await stop(pi);await stop(hub);server.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6});}
