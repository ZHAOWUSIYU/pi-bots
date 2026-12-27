// Run from repo with playwright installed and optionally CHROMIUM_BIN.
const {chromium}=require('playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'pi-outbox-browser-'));
const hub=spawn(process.execPath,['start.mjs','--web'],{cwd:root,env:{...process.env,BOT_HUB_PORT:'0',BOT_HUB_DATA:path.join(temp,'data'),BOT_HUB_DEFS:path.join(temp,'bots'),BOT_HUB_WORK:path.join(temp,'work')},stdio:['ignore','pipe','inherit']});
let browser;
(async()=>{
 const url=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Hub startup timeout')),10000);hub.stdout.on('data',d=>{const m=String(d).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timeout);resolve(m[0]);}});});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(url);await page.waitForSelector('#contacts [data-role="boss"]');
 const sent=[];let first=true;
 await page.route('**/api/send',async route=>{
  sent.push(route.request().postDataJSON());
  if(first){first=false;await route.fetch();await route.abort('failed');} else await route.continue();
 });
 await page.fill('#text','Dropped HTTP response fixture');await page.click('#sendBtn');await page.waitForSelector('[data-retry-send]');
 await page.click('#contacts [data-role="neo"]');await page.fill('#text','Independent Neo draft');
 await page.click('#contacts [data-role="boss"]');await page.reload();await page.waitForSelector('[data-retry-send]');
 await page.click('[data-retry-send]');await page.waitForSelector('[data-retry-send]',{state:'hidden'});
 assert.equal(sent.length,2);assert.equal(sent[0].clientRequestId,sent[1].clientRequestId);assert.equal(sent[1].to,'boss');
 const history=await fetch(url+'/api/bot/timeline?role=boss').then(r=>r.json());
 assert.equal(history.items.filter(x=>x.text==='Dropped HTTP response fixture').length,1);
 await page.click('#contacts [data-role="neo"]');assert.equal(await page.inputValue('#text'),'Independent Neo draft');
 await page.click('#contacts [data-role="boss"]');
 const post=(route,body)=>fetch(url+'/api/'+route,{method:'POST',body:JSON.stringify(body)}).then(r=>r.json());
 await post('hello',{sid:'stream-fixture',role:'boss',ackV1:true});
 await post('event',{sid:'stream-fixture',ev:{type:'delta',streamId:'fixture-stream',n:1,text:'Partial text'}});
 await page.waitForSelector('[data-stream-preview]:text("Partial text")');
 await page.click('#contacts [data-role="neo"]');
 assert.equal(await page.locator('[data-stream-preview]').count(),0);
 await page.click('#contacts [data-role="boss"]');
 await page.waitForSelector('[data-stream-preview]:text("Partial text")');
 await post('event',{sid:'stream-fixture',ev:{type:'text',streamId:'fixture-stream',text:'Complete text'}});
 await page.locator('.msg.bot').filter({hasText:'Complete text'}).waitFor();
 assert.equal(await page.locator('[data-stream-preview]').count(),0);
 console.log('ok: actual browser lost-response retry, independent draft, live role-scoped Delta preview and final replacement');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();hub.kill();fs.rmSync(temp,{recursive:true,force:true});});
