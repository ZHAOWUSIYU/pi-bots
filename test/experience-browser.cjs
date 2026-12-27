// Actual Playwright: daily 6-page UI, experience-focused manager, and hidden
// explicit raw-memory chat command retains the original private record flow.
const {chromium}=require('playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'pi-experience-browser-'));
const hub=spawn(process.execPath,['start.mjs','--web'],{cwd:root,env:{...process.env,BOT_HUB_PORT:'0',BOT_HUB_DATA:path.join(temp,'data'),BOT_HUB_DEFS:path.join(temp,'bots'),BOT_HUB_WORK:path.join(temp,'work')},stdio:['ignore','pipe','inherit']});
let browser;
(async()=>{
 const url=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Hub startup timeout')),10000);hub.stdout.on('data',d=>{const m=String(d).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(t);resolve(m[0]);}});});
 const post=(route,b)=>fetch(url+'/api/'+route,{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
 await post('memory',{role:'boss',action:'add',kind:'memory',text:'Hidden preference fixture'});
 await post('memory',{role:'boss',action:'add',kind:'lesson',text:'Review procedure fixture'});
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url);await page.waitForSelector('#work .readStats');
 assert.equal(await page.locator('#work [data-act="inspector"]').count(),6);
 assert.equal(await page.locator('#work [data-arg="memory"]').count(),0);
 await page.click('#work [data-act="inspector"][data-arg="lesson"]');
 await page.waitForSelector('#work :text("原 Memory RAG 授权")');
 assert.match(await page.locator('#work').innerText(),/未配置/);
 await page.click('#work [data-act="inspector-edit"]');
 await page.waitForSelector('#memoryRows :text("Review procedure fixture")');
 assert.equal(await page.locator('#sections [data-config-tab]').count(),6);
 assert.equal(await page.locator('#sections [data-config-tab="memory"]').count(),0);
 assert(!(await page.locator('#memoryRows').innerText()).includes('Hidden preference fixture'));
 assert(await page.locator('#memory [data-mem="profile"]').isHidden());
 for(const tab of ['overview','reflection','skills','tools','mcp','lesson']){
   await page.click('#sections [data-config-tab="'+tab+'"]');
   await page.waitForSelector('#sections [data-config-tab="'+tab+'"].active');
 }
 await page.click('#config [data-config="close"]');
 await page.fill('#text','查看记忆');await page.click('#sendBtn');
 await page.waitForSelector('#memoryRows :text("Hidden preference fixture")');
 assert.equal(await page.locator('#sections [data-config-tab="memory"]').count(),0);
 assert(await page.locator('#memory [data-mem="profile"]').isVisible());
 assert.deepEqual(errors,[]);console.log('PASS six daily pages, experience-only management, genuine hidden raw-memory command and no preference leakage into experience view');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();hub.kill();fs.rmSync(temp,{recursive:true,force:true});});
