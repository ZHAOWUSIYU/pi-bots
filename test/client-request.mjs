import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'pi-client-request-'));
fs.writeFileSync(path.join(root,'config.json'),JSON.stringify({modules:{}}));
let hub,base;
async function stop(){if(hub && hub.exitCode===null&&!hub.signalCode){const exit=once(hub,'exit');hub.kill('SIGKILL');await exit;}}
async function start(){await stop();hub=spawn(process.execPath,[fileURLToPath(new URL('../hub.mjs',import.meta.url))],{env:{...process.env,BOT_HUB_PORT:'0',BOT_HUB_CONFIG:path.join(root,'config.json'),BOT_HUB_DATA:path.join(root,'data'),BOT_HUB_DEFS:path.join(root,'bots')},stdio:['ignore','pipe','inherit']});const [line]=await once(hub.stdout,'data',{signal:AbortSignal.timeout(5000)});base=String(line).match(/http:\/\/127\.0\.0\.1:\d+\//)[0]+'api/';}
async function api(route,b){const r=await fetch(base+route,{signal:AbortSignal.timeout(3000),...(b&&{method:'POST',body:JSON.stringify(b)})});return r.json();}
const req=(clientRequestId,text,to='boss')=>({from:'user',to,text,clientRequestId,personalChat:true});
try{
 await start();
 const a=req('client-test-request-a','delivery once');
 const initial=await api('send',a);assert(initial.ok&&initial.status==='accepted');
 const repeated=await api('send',a);assert.equal(repeated.id,initial.id);assert(repeated.duplicate);
 assert.equal((await api('send',{...a,text:'other'})).ok,false);
 assert.equal((await api('send',{...a,to:'dv-a'})).ok,false);
 await start();
 await api('hello',{sid:'A',role:'boss',ackV1:true});
 const [m]= (await api('poll?sid=A&wait=50')).messages;assert.equal(m.id,initial.id);
 assert.equal((await api('ack',{sid:'A',ids:[m.id]})).removed,1);
 await start();await api('hello',{sid:'B',role:'boss',ackV1:true});
 assert.equal((await api('send',a)).status,'received');
 assert.deepEqual((await api('poll?sid=B&wait=20')).messages,[]);
 const history=await api('bot/timeline?role=boss');assert.equal(history.items.filter(x=>x.id===initial.id).length,1);
 assert.equal((await api('send',req('client-test-invalid-b','not sent','unknown'))).ok,false);
 assert.equal((await api('state')).feed.some(x=>x.text==='not sent'),false);
 const memory=req('client-test-memory-b','记住：样例记忆');
 assert((await api('send',memory)).memory);
 const edit=req('client-test-memory-c','修改记忆：样例记忆 改为 新样例');
 assert((await api('send',edit)).ok);
 await start();
 const again=await api('send',edit);assert(again.ok&&again.duplicate);
 const rows=(await api('memory',{role:'boss',action:'list'})).rows;
 assert.equal(rows.filter(x=>x.text==='新样例').length,1);assert(!rows.some(x=>x.text==='样例记忆'));
 assert.equal((await api('send',{...edit,text:'other'})).ok,false);
 assert(!JSON.stringify(await api('state')).includes('新样例'));
 // A non-canonical timeline projection failure must not block durable routing.
 const timeline=path.join(root,'data','bot-timeline-v1.jsonl');
 fs.rmSync(timeline,{force:true});fs.mkdirSync(timeline);
 await api('hello',{sid:'C',role:'boss',ackV1:true});
 const degraded=await api('send',req('client-test-degraded-c','still delivered'));
 assert(degraded.ok);
 const msgs=(await api('poll?sid=C&wait=50')).messages;
 assert(msgs.some(x=>x.id===degraded.id));
 console.log('ok: duplicate send after lost response and restart, receipt ACK vs accepted, different role and text rejection, no phantom event, private memory mutation replay');
}finally{await stop();fs.rmSync(root,{recursive:true,force:true});}
