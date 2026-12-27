import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
const root=fs.mkdtempSync(path.join(os.tmpdir(),"pi-auto-hub-")),config=path.join(root,"config.json");fs.writeFileSync(config,'{"modules":{}}');
const hub=spawn(process.execPath,[fileURLToPath(new URL("../hub.mjs",import.meta.url))],{env:{...process.env,BOT_HUB_PORT:"0",BOT_HUB_CONFIG:config,BOT_HUB_DATA:path.join(root,"data"),BOT_HUB_DEFS:path.join(root,"bots")},stdio:["ignore","pipe","inherit"]});
try{
 const [line]=await once(hub.stdout,"data",{signal:AbortSignal.timeout(5000)}),base=String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+"api/";
 const api=async(route,body)=>(await fetch(base+route,{signal:AbortSignal.timeout(3000),...(body&&{method:"POST",body:JSON.stringify(body)})})).json();
 const ok=r=>{assert.equal(r.ok,true,r.error||r.reason);return r;};
 ok(await api("team",{action:"schedule",role:"boss",goal:"Read-only fixture",criteria:"Report observed state",minutes:0,limit:1,nextAt:Date.now()+100,autonomy:{maxToolCalls:1,maxMinutes:1}}));
 ok(await api("hello",{sid:"auto",role:"boss",ackV1:true,autonomyV1:1}));
 // Explicit fixture readiness. No actual provider inference is claimed.
 ok(await api("event",{sid:"auto",ev:{type:"tools",model:"fixture/local",tools:[{name:"task_progress"}]}}));
 let t;
 for(let i=0;i<130;i++){t=(await api("state")).tasks.find(x=>x.automation);if(t)break;await delay(100);}
 assert(t,"due schedule did not dispatch");
 const [m]=(await api("poll?sid=auto&wait=50")).messages;assert.equal(m.taskId,t.id);
 ok(await api("ack",{sid:"auto",ids:[m.id]}));
 assert.equal((await api("autonomy/guard",{sid:"auto",action:"tool",tool:"bash",input:{}})).ok,false);
 assert.equal((await api("send",{from:"user",to:"boss",text:"manual during auto",clientRequestId:"client-auto-manual-1"})).ok,false);
 const current=(await api("state")).tasks.find(x=>x.id===t.id);
 ok(await api("autonomy/guard",{sid:"auto",action:"tool",tool:"task_progress",input:{action:"review",id:t.id}}));
 const review=ok(await api("tasks",{action:"review",sid:"auto",id:t.id,revision:current.revision,checkpoint:"Fixture done",artifact:"fixture report",evidence:"Verified"})).task;
 // Cannot resume a completed budget, but owner can cancel and free the role.
 const cancelled=ok(await api("tasks",{action:"cancel",id:t.id,revision:review.revision})).task;
 assert(cancelled.cancelledAt);
 assert.equal((await api("autonomy/guard",{sid:"auto",action:"tool",tool:"bash",input:{},automationTaskId:t.id})).ok,false);
 ok(await api("send",{from:"user",to:"boss",text:"manual after cancel",clientRequestId:"client-auto-manual-2"}));
 console.log("ok: actual Hub timed dispatch with runtime-ready fixture, read-only guard, final budgeted call, cancellation and normal manual task recovery");
}finally{hub.kill("SIGKILL");await once(hub,"exit");fs.rmSync(root,{recursive:true,force:true});}
