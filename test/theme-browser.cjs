// Playwright smoke test for role-specific color, contrast and CSS injection fallback.
// Run with playwright available; pass CHROMIUM_BIN and SCREEN_DIR as needed.
const {chromium}=require('playwright');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'pi-theme-browser-'));
const hub=spawn(process.execPath,['start.mjs','--web'],{cwd:root,env:{...process.env,BOT_HUB_PORT:'0',BOT_HUB_DATA:path.join(temp,'data'),BOT_HUB_DEFS:path.join(temp,'bots'),BOT_HUB_WORK:path.join(temp,'work')},stdio:['ignore','pipe','inherit']});
let browser;
(async()=>{
 const url=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Hub startup timeout')),10000);hub.stdout.on('data',d=>{const m=String(d).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timeout);resolve(m[0]);}});});
 const post=(route,b)=>fetch(url+'/api/'+route,{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
 await post('host/hello',{sid:'theme-fixture',lazy:true,catalog:{models:['demo/local'],tools:[{name:'read',source:'builtin',description:'读取文件'}],skills:[{name:'review',description:'复核证据（示例）'}]}});
 for(const [role,color] of [['boss','#7359cf'],['neo','#127e71'],['echo','#b67522']]){
   await post('hello',{sid:'theme-'+role,role});
   await post('bot/update',{name:role,color,model:'demo/local'});
   await post('event',{sid:'theme-'+role,ev:{type:'tools',model:'demo/local',tools:[]}});
   await post('send',{from:'user',to:role,text:'请整理今日工作计划。'});
   await post('tell',{sid:'theme-'+role,text:'**演示任务 · 今日计划**\n\n1. 明确目标与验收标准。\n2. 检查进展，记录经验。\n\n| 项目 | 状态 |\n|---|---|\n| 计划整理 | 完成 |\n| 验收 | 待确认 |'});
 }
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||undefined});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url);await page.waitForSelector('#contacts [data-role="boss"]');await page.waitForSelector('#work .readStats');
 const colors=[];
 for(const role of ['boss','neo','echo','fallback','bright']){
   if(role==='fallback'||role==='bright'){
     assert((await post('bot/create',{name:role,label:role,prompt:'Fixture',color:role==='fallback'?'red;background:url(evil)':'#ffff00'})).ok);
     await page.waitForSelector('#contacts [data-role="'+role+'"]');
   }
   await page.click('#contacts [data-role="'+role+'"]');await page.fill('#text','继续检查验收标准');
   const v=await page.evaluate(()=>{
     const app=document.querySelector('#app'),style=getComputedStyle(app),hex=style.getPropertyValue('--bot-accent').trim();
     const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
     const l=rgb.map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
     return {accent:hex,avatar:style.getPropertyValue('--bot-avatar').trim(),tint:style.getPropertyValue('--bot-tint').trim(),
       contrast:1.05/(l[0]*.2126+l[1]*.7152+l[2]*.0722+.05),send:getComputedStyle(document.querySelector('#sendBtn')).backgroundColor,
       roster:getComputedStyle(document.querySelector('.who.sel')).backgroundColor,fill:document.querySelector('#name svg').getAttribute('fill')};
   });
   assert(v.contrast>=4.5,'White text contrast below AA');assert.equal(v.fill,v.avatar);assert.match(v.accent,/^#[0-9a-f]{6}$/);
   if(role==='fallback')assert.equal(v.avatar,'#64748b');
   if(role==='bright')assert.notEqual(v.accent,'#ffff00');
   colors.push(v.accent);
   if(process.env.SCREEN_DIR&&['boss','neo','echo'].includes(role)){await page.waitForTimeout(450);await page.screenshot({path:path.join(process.env.SCREEN_DIR,role+'.png')});}
   if(role!=='fallback'&&role!=='bright'){
     await page.click('#work [data-act="inspector-edit"]');await page.waitForSelector('#config[open]');
     assert.equal(await page.locator('#config').evaluate(el=>getComputedStyle(el).getPropertyValue('--bot-accent').trim()),v.accent);
     await page.click('#config [data-config-tab="skills"]');
     if(process.env.SCREEN_DIR&&role==='boss')await page.screenshot({path:path.join(process.env.SCREEN_DIR,'manager.png')});
     await page.click('#config [data-config="close"]');
   }
 }
 assert.equal(new Set(colors.slice(0,3)).size,3);
 assert.deepEqual(errors,[]);
 console.log('PASS actual Chromium: three Bot themes switch independently; unified manager follows selected theme; invalid CSS fallback and bright-yellow accessible contrast; colors',colors);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();hub.kill();fs.rmSync(temp,{recursive:true,force:true});});
