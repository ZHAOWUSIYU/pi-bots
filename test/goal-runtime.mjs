// Real native Pi RPC + scripted local provider. Write once, crash, inspect instead
// of rewriting, report ordered steps, and explicit Owner acceptance.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import {once} from "node:events";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {setTimeout as delay} from "node:timers/promises";
const repo=fileURLToPath(new URL("../",import.meta.url)),root=fs.mkdtempSync(path.join(os.tmpdir(),"pi-goal-rpc-"));
const token=randomUUID()+randomUUID(),file=path.join(root,"goal-report.txt"),content="GOAL_VERIFIED_ONCE\n";
fs.writeFileSync(path.join(root,"config.json"),'{"modules":{}}');
let hub,pi,browser,page,base,phase=0,turn=0,providerError,goalId,taskId,firstSid;const calls=[];
async function stop(p){if(p?.pid&&p.exitCode===null&&!p.signalCode){const done=once(p,"exit");p.kill("SIGKILL");await done;}}
async function api(route,body,auth){return (await fetch(base+route,{signal:AbortSignal.timeout(4000),...(body&&{method:"POST",headers:auth?{"x-pi-bots-owner-token":auth}:{},body:JSON.stringify(body)})})).json();}
const ok=r=>{assert(r.ok,r.error||r.reason);return r;},owner=(route,body)=>api(route,body,token),get=async()=> (await api("state")).tasks.find(t=>t.id===taskId);
const server=http.createServer(async(req,res)=>{
 try{
  let raw="";for await(const x of req)raw+=x;
  const b=JSON.parse(raw),task=await get();assert(task);
  assert.match(JSON.stringify(b.messages),/GOAL_VERIFIED_ONCE|持久执行目标/);
  const rev=task.revision,p=(action,extra={})=>({action,id:taskId,revision:rev,...extra});
  const steps=phase===0?[
   ["task_progress",p("list")],
   ["task_progress",p("running",{stepId:"s1",stepStatus:"running",checkpoint:"Start first step"})],
   ["write",{path:"goal-report.txt",content}],
   ["pause"]
  ]:[
   ["bot_state",{}],
   ["read",{path:"goal-report.txt"}],
   ["task_progress",p("running",{stepId:"s1",stepStatus:"reconciled",outcome:"existing",checkpoint:"Recovered existing report",evidence:"Actual read GOAL_VERIFIED_ONCE"})],
   ["task_progress",p("running",{stepId:"s2",stepStatus:"running",checkpoint:"Verify report"})],
   ["read",{path:"goal-report.txt"}],
   ["task_progress",p("running",{stepId:"s2",stepStatus:"reported",checkpoint:"Verified report",evidence:"File read matches GOAL_VERIFIED_ONCE"})],
   ["task_progress",p("review",{checkpoint:"All steps reported",artifact:"goal-report.txt",evidence:"Read exact content, no rewrite"})]
  ];
  const item=steps[turn++];if(item?.[0]==="pause")return;
  if(item)calls.push(item[0]);
  const delta=item?{tool_calls:[{index:0,id:"goal-call-"+phase+"-"+turn,type:"function",function:{name:item[0],arguments:JSON.stringify(item[1])}}]}:{content:"GOAL_SCRIPTED_REVIEW"};
  res.setHeader("Content-Type","text/event-stream");
  for(const [part,reason] of [[{role:"assistant"},null],[delta,null],[{},item?"tool_calls":"stop"]])res.write("data: "+JSON.stringify({id:"goal-fixture",model:"local",object:"chat.completion.chunk",choices:[{index:0,delta:part,finish_reason:reason}]})+"\n\n");
  res.end("data: [DONE]\n\n");
 }catch(e){providerError=e;console.error(e);res.statusCode=500;res.end("{}");}
});
async function until(check,label){for(let i=0;i<240;i++){if(providerError)throw providerError;if(await check())return;await delay(100);}throw Error(label);}
async function startHub(){hub=spawn(process.execPath,[path.join(repo,"hub.mjs")],{env:{...process.env,BOT_HUB_PORT:"0",BOT_HUB_CONFIG:path.join(root,"config.json"),BOT_HUB_DATA:path.join(root,"data"),BOT_HUB_DEFS:path.join(root,"bots"),BOT_GROWTH_OWNER_TOKEN:token},stdio:["ignore","pipe","inherit"]});base=String((await once(hub.stdout,"data"))[0]).match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+"api/";}
async function worker(){
 const ticket=ok(await owner("growth/enroll",{role:"boss"})).key;
 pi=spawn(process.env.PI_BIN||"pi",["--mode","rpc","--model","fixture/local","-ne","-e",path.join(repo,"bridge/index.ts")],{cwd:root,env:{PATH:process.env.PATH,HOME:root,PI_CODING_AGENT_DIR:root,PI_SKIP_VERSION_CHECK:"1",PI_BOTS_ASSIGNED_ROLE:"boss",PI_BOTS_GROWTH_ENROLLMENT:ticket,PI_MEMORY_DISTILL:"1",BOT_HUB_PORT:new URL(base).port},stdio:["pipe","pipe","inherit"]});
 pi.stdout.on("data",d=>{if(String(d).includes("extension_error"))console.error(String(d).slice(0,600));});
 await until(async()=>(await api("state")).bots.some(b=>b.role==="boss"&&b.alive&&b.runtimeModel==="fixture/local"),"Actual Pi not ready");
}
try{
 server.listen(0,"127.0.0.1");await once(server,"listening");
 fs.writeFileSync(path.join(root,"models.json"),JSON.stringify({providers:{fixture:{baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",api:"openai-completions",apiKey:"fixture",models:[{id:"local",name:"local-scripted"}]}}}));
 await startHub();ok(await api("bot/update",{name:"boss",model:"fixture/local",tools:["read","write"]}));
 const definition={action:"create",clientRequestId:randomUUID(),role:"boss",objective:"Generate and verify GOAL_VERIFIED_ONCE",constraints:["Only explicitly permitted local file", "Never rewrite an uncertain existing report"],criteria:["File content exactly GOAL_VERIFIED_ONCE","Write attempted exactly once"],steps:["Create report","Verify existing content"],writePaths:["goal-report.txt"]};
 assert.equal((await api("goals",definition)).ok,false);
 let goal;
 if(process.argv.includes("--browser")){
  const {chromium}=createRequire(import.meta.url)("playwright");
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
  page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.goto(base.replace(/api\/$/,""));await page.waitForSelector('#contacts [data-role="boss"]');
  await page.click('#work [data-act="inspector-edit"]');await page.waitForSelector('#goal-token');
  await page.fill('#goal-token',token);await page.fill('#goal-objective',definition.objective);
  for(const [key,value] of [['constraints',definition.constraints],['criteria',definition.criteria],['steps',definition.steps],['paths',definition.writePaths]])await page.fill('#goal-'+key,value.join("\n"));
  await page.click('[data-goal-action="create"]');await page.waitForSelector('[data-goal-action="start"]');
  assert.equal((await api("state")).tasks.length,0,"Defining a goal must not dispatch a task");
  const stored=(await api("state")).team.goals[0];definition.clientRequestId=stored.clientRequestId;
  goal=(await api("bot/inspector?role=boss")).executionGoal;
  await page.fill('#goal-token',token);await page.click('[data-goal-action="start"]');await page.waitForSelector('[data-goal-action="pause"]');
  taskId=(await api("bot/inspector?role=boss")).executionGoal.taskId;
  console.log("ok: actual Chromium creates structured goal without dispatch, then Owner explicitly starts");
 }else{goal=ok(await owner("goals",definition)).goal;taskId=ok(await owner("goals",{action:"start",id:goal.id,revision:goal.revision})).goal.taskId;}
 goalId=goal.id;
 assert.equal(ok(await owner("goals",definition)).goal.id,goalId);
 const start={action:"start",id:goalId,revision:goal.revision};
 assert.equal(ok(await owner("goals",start)).goal.taskId,taskId);
 assert.equal((await owner("goals",{...definition,action:"edit",id:goalId,revision:goal.revision})).ok,false);
 await worker();
 await until(()=>fs.existsSync(file)&&fs.readFileSync(file,"utf8")===content,"Actual first write");
 const mtime=fs.statSync(file,{bigint:true}).mtimeNs,old=await get();firstSid=old.ownerSid;assert.equal(old.plan.attempts.length,1);
 await stop(pi);await stop(hub);phase=1;turn=0;await startHub();await worker();
 assert.equal((await get()).ownerSid,firstSid);
 assert.equal((await api("tasks",{action:"resume",id:taskId,revision:old.revision,confirmStopped:true})).ok,false);
 if(page){
  await page.goto(base.replace(/api\/$/,""));await page.waitForSelector('#contacts [data-role="boss"]');await page.click('#work [data-act="inspector-edit"]');
  await page.waitForSelector('[data-goal-action="resume"]');await page.fill('#goal-token',token);page.once("dialog",d=>d.accept());await page.click('[data-goal-action="resume"]');
  await until(async()=>(await get()).plan.epoch===2,"Browser resume failed");
 }else{
  const resumed=ok(await owner("tasks",{action:"resume",id:taskId,revision:old.revision,confirmStopped:true})).task;assert.equal(resumed.plan.reconcile.outcome,"unknown");
 }
 await until(async()=>(await get()).status==="review","Goal review not reached");
 await until(async()=>(await api("state")).feed.some(f=>f.text==="GOAL_SCRIPTED_REVIEW"),"Final model response");
 const review=await get();assert.notEqual(review.ownerSid,firstSid);assert.equal(fs.statSync(file,{bigint:true}).mtimeNs,mtime);assert.equal(calls.filter(x=>x==="write").length,1);assert.equal(review.plan.attempts.length,1);
 assert(review.plan.steps.every(s=>s.status==="reported"&&s.evidence));
 assert.notEqual((await owner("tasks",{action:"accept",id:taskId,revision:review.revision})).ok,true);
 assert.equal((await owner("goals",{action:"accept",id:goalId,revision:goal.revision,taskRevision:review.revision,confirm:true,criteriaResults:[{id:"c1",pass:true,evidence:content}]})).ok,false);
 const acceptance={action:"accept",id:goalId,revision:goal.revision,taskRevision:review.revision,confirm:true,criteriaResults:[{id:"c1",pass:true,evidence:"Read exact report content"},{id:"c2",pass:true,evidence:"One durable attempt and unchanged mtime"}]};
 if(page){
  await page.click('#config [data-config="close"]');await page.click('#work [data-act="inspector-edit"]');
  await page.waitForSelector('[data-goal-action="accept"]');
  if(process.env.GOAL_SCREEN_DIR){await page.locator('[data-goal-action="accept"]').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(process.env.GOAL_SCREEN_DIR,"goal-acceptance.png")});}
  await page.fill('#goal-token',token);
  for(const c of acceptance.criteriaResults){await page.check('[data-goal-pass="'+c.id+'"]');await page.fill('[data-goal-evidence="'+c.id+'"]',c.evidence);}
  page.once("dialog",d=>d.accept());await page.click('[data-goal-action="accept"]');
  await until(async()=>(await api("bot/inspector?role=boss")).executionGoal.status==="completed","Browser acceptance failed");
  if(process.env.GOAL_SCREEN_DIR){
   await page.click('#config [data-config="close"]');
   await page.waitForFunction(()=>document.querySelector('#work')?.innerText.includes('已验收'));
   await page.screenshot({path:path.join(process.env.GOAL_SCREEN_DIR,"goal-completed.png")});
  }
  console.log("ok: actual Chromium resumes from goal checkpoint and performs explicit per-criterion acceptance");
 }else assert.equal(ok(await owner("goals",acceptance)).goal.status,"completed");
 assert(ok(await owner("goals",acceptance)).duplicate);
 await stop(pi);await stop(hub);await startHub();
 const g=(await api("bot/inspector?role=boss")).executionGoal;assert.equal(g.status,"completed");assert.equal(g.acceptance.criteria.length,2);
 assert.equal(fs.readFileSync(file,"utf8"),content);
 console.log("ok: actual Atlas native Pi writes once, crashes with durable attempt, resumes in new session by reading/reconciling, reports two ordered steps, rejects incomplete/unauthorized acceptance, Owner verifies each criterion, survives restart");
}finally{await browser?.close();await stop(pi);await stop(hub);server.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:6});}
