// Pi Bots desktop client: conversation first, one Bot's personal space on the right.
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICONS = {
  new: 'M4 12h16M12 4v16', send: 'M12 21V4m-7 7 7-7 7 7', panel: 'M3 4h18v16H3zM15 4v16',
  fold: 'm5 6 6 6-6 6m8-12 6 6-6 6', find: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  close: 'm6 6 12 12M6 18 18 6', next: 'm9 6 6 6-6 6', edit: 'M4 15 16 3l5 5L9 20l-6 1zM14 5l5 5',
  brain: 'M12 6c-2-6-8-3-7 2-4 1-3 8 0 8-1 5 6 7 7 2 1 5 8 3 7-2 3 0 4-7 0-8 1-5-5-8-7-2v12M5 8q3 0 3 3m11 5q-3 0-3-3',
  goal: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  model: 'M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10',
  skills: 'M10 3l2.5 7L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2zm9-1v5m-2.5-2.5h5',
  tools: 'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M13 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2', history: 'M3 5v6h6M3 11a9 9 0 1 1 2 7M12 7v5l4 2',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1a8 6 0 0 1 16 0v1',
  page: 'M5 3h9l5 5v13H5zM13 3v6h6M9 13h6M9 17h4'
};
const ic = (k, w = 18) => `<svg width="${w}" height="${w}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"><path d="${ICONS[k] || ICONS.page}"/></svg>`;
const COLORS = ['#fe8341', '#4e91ef', '#a280ef', '#51b98b', '#ed629d', '#f5b238', '#535562', '#ea5852'];
const FIXED_TOOLS = ['bot_state', 'remember_private', 'super_growth', 'task_progress', 'project_room', 'send_to_bot', 'tell_user', 'wait_reply', 'ask_human'];
const BASIC_TOOLS = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'];
const BOT_OPTIONAL_TOOLS=['run_gate','create_bot','update_bot','remove_bot','list_bots'];
function classifyTool(t) {
  const n=t.name||'', src=String(t.source||'');
  if(/^mcp__[^_].*__/.test(n)||/^mcp(?:[: /-]|$)/i.test(src)) return 'mcp';
  if(FIXED_TOOLS.includes(n)||BOT_OPTIONAL_TOOLS.includes(n)) return 'bot';
  if(BASIC_TOOLS.includes(n)||/^builtin$/i.test(src)) return 'native';
  return 'extension';
}
const RESOURCE_LABELS={native:'Pi 原生工具',bot:'Pi Bots 内建能力',extension:'扩展与自定义工具',mcp:'MCP 服务'};
function mcpService(t) { return t.name?.startsWith('mcp__') ? t.name.split('__')[1] : String(t.source||'').replace(/^mcp[ :/-]*/i,'')||'服务名未上报'; }
function toolState(b,t) {
  const active=b.activeTools?.some(x=>x.name===t.name);
  if(b.alive&&active)return '本会话已启用';
  if(!b.alive&&active)return '离线 · 上次启用';
  if(FIXED_TOOLS.includes(t.name))return '常驻能力 · 运行待确认';
  if(Array.isArray(b.tools))return b.tools.includes(t.name)?'已配置 · 待实际加载':'未配置';
  return '跟随 Pi · 实际未知';
}

const DEFAULT_PROMPT = '你是一位可靠、细心的私人助理。用中文自然沟通，先理解我的目标再开始工作。需要外部发送、删除文件或修改权限时先征求我的确认。从工作中积累可复用的经验。';

let S = { personalMemory: 0, bots: [], feed: [], todos: [], tasks: [], team: { projects: [], schedules: [] }, host: false, progress: {} };
let currentRole = localStorage.getItem('pi-bots-role') || '';
let openWork = matchMedia('(min-width:1101px)').matches && localStorage.getItem('pi-bots-panel') !== 'closed';
let rosterOpen = false, timelineMode = 'chat', inspectorTab = 'overview';
let query = '', connected = false;
const sendingRoles = new Set(), notices = new Map(), outbox = new Map();
let outboxReady = false;
// Use IndexedDB so pending images survive browser reloads without localStorage size limits.
const outboxDB = new Promise((resolve,reject) => {
  const req = indexedDB.open('pi-bots-outbox-v1',1);
  req.onupgradeneeded = () => req.result.createObjectStore('messages',{keyPath:'to'});
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function outboxOp(method, value) {
  const db=await outboxDB;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('messages',method==='getAll'?'readonly':'readwrite');
    const request=tx.objectStore('messages')[method](value);
    tx.oncomplete=()=>resolve(request.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}
function pendingNotice(role) {
  if (!outbox.has(role) || sendingRoles.has(role)) return;
  notices.set(role,['上一条发送结果尚未确认。<button type="button" data-retry-send>重新确认发送</button>（使用相同请求标识，不重复排队）',true]);
  if (currentRole===role) showNotice(...notices.get(role));
}
outboxOp('getAll').then(rows=>{
  for(const row of rows){outbox.set(row.to,row);pendingNotice(row.to);}
  outboxReady=true;updateSendState();
}).catch(()=>{outboxReady=false;showNotice('本地发送恢复存储不可用，请允许浏览器存储后刷新。',true);});
let drafts = {}, attachments = {}, memoryCounts = {}, stateReady = false;
try { drafts = JSON.parse(sessionStorage.getItem('pi-bots-drafts') || '{}') || {}; } catch {}
const saveDraft = (role, value) => { if (!role) return; drafts[role] = value; try { sessionStorage.setItem('pi-bots-drafts', JSON.stringify(drafts)); } catch {} };
const livePreviews=new Map();
const histories = new Map(), inspectors = new Map(), inspectorEpoch = new Map();
function roleEvent(it, role) { return it.from === role || it.to === role || it.by === role || it.tags?.includes(role); }
function directChat(it, role) { return !it.taskId && (it.kind === 'say' && it.from === role || it.kind === 'msg' && (it.from === 'user' && it.to === role || it.from === role && it.to === 'user')); }
function history(role, mode = timelineMode) {
  const key = role + ':' + mode;
  if (!histories.has(key)) histories.set(key, { items:new Map(), loaded:false, loading:false, nextBefore:null, error:'' });
  return histories.get(key);
}
function eventsFor(role, mode = timelineMode) {
  const h = history(role, mode);
  const fallback = h.loaded ? [] : S.feed.filter(it => mode === 'chat' ? directChat(it,role) : roleEvent(it,role));
  return [...new Map([...fallback, ...h.items.values()].map(it=>[it.seq,it])).values()].sort((a,b)=>a.seq-b.seq);
}
async function loadTimeline(role, mode = timelineMode, older = false) {
  if (!role) return;
  const h = history(role, mode);
  if (h.loading || (older && h.nextBefore === null)) return;
  h.loading = true; h.error = '';
  const active = () => role === currentRole && mode === timelineMode && history(role,mode) === h;
  const box = $('messages'), prior = older && active() ? [box.scrollHeight,box.scrollTop] : null;
  if (active() && !h.loaded) $('historyHint').textContent = '读取记录…';
  try {
    const params = new URLSearchParams({role,mode,limit:'60'});
    if (older) params.set('before', String(h.nextBefore));
    const r = await fetch('/api/bot/timeline?' + params, {cache:'no-store'}).then(r => r.json());
    if (!r.ok || r.role !== role || r.mode !== mode) throw Error(r.error || '无法读取记录');
    for (const it of r.items) if (!h.items.has(it.seq) || older) h.items.set(it.seq,it);
    if (!h.loaded || older) h.nextBefore = r.nextBefore;
    h.loaded = true;
  } catch(e) { h.error = e.message || '暂时无法读取记录'; }
  finally {
    h.loading = false;
    if (active()) {
      renderStream(!older && !h.error && active());
      if (prior) requestAnimationFrame(() => { box.scrollTop = prior[1] + box.scrollHeight - prior[0]; });
    }
  }
}
function keepEvent(it) {
  if (!it?.seq) return;
  for (const b of S.bots) {
    if (!roleEvent(it,b.role)) continue;
    history(b.role,'activity').items.set(it.seq,it);
    if (directChat(it,b.role)) {
      history(b.role,'chat').items.set(it.seq,it);
      if ((b.lastMessage?.seq || 0) <= it.seq) b.lastMessage = {seq:it.seq,at:it.at,text:it.text,from:it.from,images:it.images?.length || 0};
    }
  }
}
function paintDrawers() {
  const narrow = matchMedia('(max-width:760px)').matches;
  $('app').classList.toggle('show-roster', rosterOpen && narrow);
  $('app').classList.toggle('show-inspector', openWork && matchMedia('(max-width:1100px)').matches);
  $('drawerShade').hidden = !(rosterOpen && narrow || openWork && matchMedia('(max-width:1100px)').matches);
  $('openRoster').setAttribute('aria-expanded', String(rosterOpen));
}

let CAT = null, ED = null, setup = null;

async function post(url, body, timeout=30000) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal:AbortSignal.timeout(timeout) });
    const data=await r.json(); return r.status>=500 ? {...data,ok:false,uncertain:true} : data;
  } catch (e) { return { ok: false, uncertain:true, error: '无法连接 Pi Bots：' + (e.message || '网络错误') }; }
}
const botOrder = role => ({ boss: 0, neo: 1, echo: 2 }[role] ?? 10);
const botList = () => S.bots.filter(b => b.defined && !b.removed).sort((a, b) => botOrder(a.role) - botOrder(b.role) || (a.label || a.role).localeCompare(b.label || b.role));
const getBot = role => S.bots.find(b => b.role === role);
const name = role => {
  if (role === 'user') return '你';
  return getBot(role)?.label || ({ boss: 'Atlas' }[role]) || String(role || '?').toUpperCase();
};
function ensureCurrent() {
  if (!stateReady) return;
  const list = botList();
  if (!list.some(b => b.role === currentRole)) currentRole = list[0]?.role || '';
  if (currentRole) localStorage.setItem('pi-bots-role', currentRole);
}
function hashShape(role) { let n = 0; for (const ch of String(role || '')) n = (n * 31 + ch.codePointAt(0)) >>> 0; return n % 5; }
function shapeOf(b) { return b && Number.isInteger(b.shape) && b.shape >= 0 && b.shape < 5 ? b.shape : hashShape(b?.role || ''); }
// Accept only literal hex colors from definitions; never interpolate arbitrary CSS.
const FALLBACK_COLOR='#64748b';
function safeBotColor(value) {
  const v=typeof value==='string'?value.trim().toLowerCase():'';
  if(/^#[0-9a-f]{6}$/.test(v))return v;
  if(/^#[0-9a-f]{3}$/.test(v))return '#'+[...v.slice(1)].map(x=>x+x).join('');
  return FALLBACK_COLOR;
}
const rgbOf = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const hexOf = rgb => '#'+rgb.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const mixColor = (a,b,p) => a.map((x,i)=>x+(b[i]-x)*p);
function luminance(rgb) {
  const linear=rgb.map(c=>{const x=c/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;});
  return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
}
function botTheme(value) {
  const rgb=rgbOf(safeBotColor(value)),white=[255,255,255],black=[0,0,0];
  let strong=rgb,icon=rgb;
  // Derive a related shade for readable white button text and white avatar marks.
  while((1.05/(luminance(strong)+.05))<4.6)strong=mixColor(strong,black,.05);
  while((1.05/(luminance(icon)+.05))<3.1)icon=mixColor(icon,black,.05);
  return {accent:hexOf(strong),avatar:hexOf(icon),tint:hexOf(mixColor(rgb,white,.87)),pale:hexOf(mixColor(rgb,white,.95)),line:hexOf(mixColor(strong,white,.63))};
}
function applyBotTheme(el,color) {
  const t=botTheme(color);
  for(const [key,v] of Object.entries(t))el.style.setProperty('--bot-'+key,v);
}
function face(b, w = 40) {
  if (typeof b === 'string') b = getBot(b) || { role: b, color: '#8a8f99' };
  const color = botTheme(b?.color).avatar;
  const forms = ['<circle cx="24" cy="24" r="21"/>', '<path d="M21 3q3-2 6 0l15 9q3 2 3 5v15q0 3-3 5l-15 8q-3 2-6 0L6 37q-3-2-3-5V17q0-3 3-5z"/>', '<rect x="3" y="5" width="42" height="39" rx="12"/>', '<rect x="1" y="9" width="46" height="31" rx="16"/>', '<path d="M18 8Q24-2 30 8L46 35Q49 44 39 44H9Q-1 44 2 35Z"/>'];
  return `<svg width="${w}" height="${w}" viewBox="0 0 48 48" aria-hidden="true" fill="${esc(color)}">${forms[shapeOf(b)]}<path d="M23 21v6m9-6v6" transform="rotate(-13 27 24)" fill="none" stroke="white" stroke-width="4.6" stroke-linecap="round"/></svg>`;
}
const act = (action, html, cls = '', arg = '') => `<button type="button" class="${cls}" data-act="${action}" ${arg !== '' ? `data-arg="${esc(arg)}"` : ''}>${html}</button>`;

function hm(t) { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
function dateLabel(t) {
  const d = new Date(t), now = new Date();
  if (sameDay(d, now)) return '今天 ' + hm(t);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return '昨天 ' + hm(t);
  const date = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return (d.getFullYear() === now.getFullYear() ? date : `${d.getFullYear()} 年 ${date}`) + (d.getHours() || d.getMinutes() ? ' ' + hm(t) : '');
}
function shortWhen(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  if (sameDay(d, now)) return hm(t);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return '昨天';
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function conversation(role) {
  if (!role) return [];
  const items = eventsFor(role,'chat').filter(it=>directChat(it,role));
  const out = [];
  for (const it of items) {
    const user = it.kind === 'msg' && it.from === 'user';
    const message = {key:it.id || 'f'+it.seq, seq:it.seq, at:it.at, from:user?'user':role, text:it.text || it.title || '', images:it.images || [], channel:it.kind};
    // Suppress only an identical adjacent assistant output, not distinct intermediate reports.
    if (!user && out.at(-1)?.from === role && out.at(-1).text.trim() === message.text.trim() && (!message.images.length && !out.at(-1).images.length)) continue;
    out.push(message);
  }
  return out;
}
function previewText(text) { return String(text || '').replace(/```[\s\S]*?```/g, '代码').replace(/[#>*_`|~-]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function statusText(b) {
  if (!b?.alive) return b?.opening ? '连接中' : '离线';
  if (b.runtimeModel === null) return '待配置模型';
  if (b.waiting) return '等回复';
  return ({ idle: '在线', working: '处理中', tool: '执行中', waiting: '等回复' })[b.state] || '在线';
}
function modelText(b) {
  const m = b?.runtimeModel || b?.model || '';
  if (!m) return '跟随 Pi';
  return m.split('/').pop();
}

/* ---------- left side ---------- */
function renderContacts() {
  const q = query.trim().toLowerCase();
  let html = '';
  if (!S.host) html += `<div class="hostoff">Pi 窗口尚未连接 Pi Bots。在 Pi 中打开 Pi Bots 后，Bot 会话才会启动。<br><small>可以发消息，连接后会投递。</small></div>`;
  const list = botList().filter(b => {
    if (!q) return true;
    const last = b.lastMessage?.text || conversation(b.role).at(-1)?.text || '';
    return (b.label + ' ' + b.role + ' ' + last).toLowerCase().includes(q);
  });
  html += list.map(b => {
    const last = b.lastMessage || conversation(b.role).at(-1);
    const preview = last ? previewText(last.text) || ((Array.isArray(last.images) ? last.images.length : last.images) ? '图片' : '') : '还没有消息';
    const cls = b.role === currentRole ? ' sel' : '';
    return `<button class="who${cls}" data-role="${esc(b.role)}" title="${esc(b.label || b.role)} · ${esc(b.note || '')} · ${esc(statusText(b))}">
      <span class="botAvatar ${b.alive ? b.state === 'idle' ? 'online' : 'busy' : 'offline'}">${face(b)}</span><div><div class="line"><b class="cut">${esc(b.label || name(b.role))}</b><time class="push">${last ? esc(shortWhen(last.at)) : ''}</time></div><small class="cut">${esc(preview)}</small><span class="rosterState">${esc(statusText(b))}</span></div></button>`;
  }).join('');
  if (!list.length) html += `<div class="emptyList">${q ? '没有匹配的会话' : '还没有 Bot，点击右上角 ＋ 新建。'}</div>`;
  $('contacts').innerHTML = html;
  const pending = S.todos.filter(t => !t.done).length;
  $('spaceBadge').hidden = !pending; $('spaceBadge').textContent = pending;
}
function selectBot(role, focus = false) {
  if (role === currentRole) { rosterOpen=false; paintDrawers(); if (focus) $('text').focus(); return; }
  if (currentRole) saveDraft(currentRole,$('text').value);
  currentRole = role; timelineMode='chat'; inspectorTab='overview'; rosterOpen=false;
  localStorage.setItem('pi-bots-role', role);
  $('query').value = ''; query = '';
  $('text').value = drafts[currentRole] || '';
  clearNotice(); renderAll(true);
  if (notices.has(role)) showNotice(...notices.get(role));
  pendingNotice(role);
  if (focus) $('text').focus();
  loadTimeline(role); loadMemoryCount(role);
}

/* ---------- chat ---------- */
function clearNotice() { $('memoryNotice').hidden = true; $('memoryNotice').className = 'notice'; }
function showNotice(html, isError = false) {
  const el = $('memoryNotice'); el.className = 'notice' + (isError ? ' err' : '');
  el.innerHTML = html; el.hidden = false;
}
function renderHeader() {
  const b = getBot(currentRole);
  applyBotTheme($('app'),b?.color);
  if (!b) {
    $('name').innerHTML = '<b class="cut">Pi Bots</b>'; $('name').disabled = true; $('openPanel').hidden = true;
    $('text').placeholder = '先新建一个 Bot'; $('text').disabled = true; $('sendBtn').disabled = true;
    return;
  }
  $('name').disabled = false;
  $('chatStatus').textContent = statusText(b) + (b.alive && b.detail && b.state === 'tool' ? ' · ' + b.detail : '');
  $('name').innerHTML = `${face(b, 25)}<b class="cut">${esc(b.label || name(b.role))}</b>`;
  $('openPanel').hidden = openWork; $('openPanel').innerHTML = ic('panel', 19); $('openPanel').setAttribute('aria-expanded', String(openWork));
  $('text').disabled = false;
  $('text').placeholder = `给 ${b.label || name(b.role)} 发送消息`;
  if (document.activeElement !== $('text')) $('text').value = drafts[currentRole] || '';
  resizeText(); updateSendState();
}
function renderWorkline() {
  const b=getBot(currentRole), el=$('workline');
  if(!b){el.hidden=true;return;}
  const last=[...S.feed].reverse().find(it=>roleEvent(it,currentRole)&&(it.kind==='act'||it.kind==='gate'||it.taskId||it.kind==='msg'&&it.from!=='user'&&it.to!=='user'));
  const current=b.alive&&b.state!=='idle' ? statusText(b)+(b.detail?' · '+b.detail:'') : '';
  const recent=last ? last.kind==='msg' ? '协作 · '+name(last.from)+' → '+name(last.to) : last.kind==='act' ? String(last.text||'') : last.kind==='gate' ? '验收 · '+String(last.status||'') : '任务已派发' : '';
  if(!current&&!recent){el.hidden=true;return;}
  el.hidden=false;
  el.innerHTML='<span class="pulseDot '+(current?'':'quiet')+'"></span><span class="cut">'+esc(current||'最近工作 · '+recent)+'</span>'+(recent&&current&&recent!==current?'<details class="workDetail"><summary>详情</summary><span>'+esc(recent)+'</span></details>':'');
}
function renderPreview() {
  const box=$('messages'),stream=$('stream'); if(!stream)return;
  const stick=box.scrollHeight-box.scrollTop-box.clientHeight<170;
  let row=stream.querySelector('[data-stream-preview]');
  const p=livePreviews.get(currentRole);
  if(!p){row?.remove();return;}
  if(!row){row=document.createElement('div');row.className='msg bot';row.dataset.streamPreview='';row.style.whiteSpace='pre-wrap';stream.appendChild(row);}
  row.textContent=p.text||'';
  if(stick)requestAnimationFrame(()=>{box.scrollTop=box.scrollHeight;});
}
function renderStream(forceStick = false) {
  const b = getBot(currentRole), box = $('messages');
  const stick = forceStick || box.scrollHeight - box.scrollTop - box.clientHeight < 170;
  renderWorkline();
  if (!b) {
    $('stream').innerHTML = '<div class="empty">'+ic('person',40)+'<strong>还没有可聊天的 Bot</strong>'+act('new','＋ 新建 Bot','emptyAction')+'</div>';
    $('composer').hidden = true; $('historyHint').textContent=''; $('chatStatus').textContent=''; return;
  }
  $('composer').hidden = false;
  const h=history(b.role), msgs=conversation(b.role);
  $('historyHint').textContent = h.error ? '记录读取失败' : h.loaded ? '本地历史' : '读取记录…';
  let html = h.error ? '<div class="historyControl">'+esc(h.error)+' '+act('history-retry','重试','light')+'</div>' : '';
  if (h.nextBefore !== null) html += '<div class="historyControl">'+act('older',h.loading?'正在读取…':'加载更早记录','light')+'</div>';
  if (!msgs.length) html += '<div class="empty">'+face(b,56)+'<strong>'+esc(b.label||name(b.role))+'</strong><span>'+'发一条消息，开始合作。'+'</span></div>';
  else {
    let lastAt = 0;
    for (const m of msgs) {
      if (!lastAt || !sameDay(lastAt,m.at) || m.at-lastAt>30*60_000) html += '<div class="date">'+esc(dateLabel(m.at))+'</div>';
      lastAt=m.at;
      if(m.from==='user') html+='<div class="msg user">'+esc(m.text)+renderImages(m.images)+'</div>';
      else html+='<div class="msg bot">'+(m.text?'<div class="md">'+renderMD(m.text)+'</div>':'')+renderImages(m.images)+'</div>';
    }
  }

  $('stream').innerHTML=html; hydrate($('stream'));renderPreview();
  if(stick) requestAnimationFrame(()=>{box.scrollTop=box.scrollHeight;});
}

/* ---------- personal space ---------- */
const INSPECTOR_TABS = {overview:'概览',lesson:'经验',reflection:'反思',skills:'技能',tools:'工具',mcp:'MCP'};
const taskState={queued:'已派发',received:'已接收',running:'执行中',blocked:'受阻',review:'待验收',done:'已验收'};
function inspectorSection(role,tab=inspectorTab) { return inspectors.get(role+':'+tab); }
function panelText(text) { return '<p class="inspectorText">'+esc(text||'未配置')+'</p>'; }
function panelCard(title,content,meta='') { return '<article class="inspectorCard"><div class="line"><b>'+esc(title)+'</b>'+(meta?'<small class="push">'+esc(meta)+'</small>':'')+'</div>'+content+'</article>'; }
function panelList(items) { return items.length ? '<div class="inspectorStack">'+items.join('')+'</div>' : '<p class="inspectorEmpty">暂无记录</p>'; }
function infoRow(title,value) { return '<div class="inspectorRow"><small>'+esc(title)+'</small><span>'+esc(value??'未知')+'</span></div>'; }
function panelAction(a,label,arg='') { return act(a,esc(label),'panelAction',arg); }
function taskCards(tasks) { return panelList(tasks.slice(0,6).map(t=>panelCard(t.goal,panelText(t.checkpoint||t.criteria),taskState[t.status]||t.status))); }
function scopePill(text){return '<span class="scopePill">'+esc(text)+'</span>';}
function shortSummary(text,limit=160){text=String(text||'').trim();return text.length>limit?text.slice(0,limit)+'…':text;}
function inspectorStatus(label,value,muted=''){return '<div class="summaryLine"><small>'+esc(label)+'</small><span>'+esc(value??'未知')+'</span>'+(muted?'<em>'+esc(muted)+'</em>':'')+'</div>';}
function inspectorSectionCard(title,body){return '<section class="readSection"><h3>'+esc(title)+'</h3>'+body+'</section>';}
function inspectorEditor(){ if(currentRole)openConfig(inspectorTab,currentRole); }
function renderSide(){
  const b=getBot(currentRole),toggle=$('openPanel');
  if(b){toggle.hidden=false;toggle.innerHTML=ic(openWork?'close':'panel',19);toggle.setAttribute('aria-expanded',String(openWork));}
  paintDrawers();
  if(!b||!openWork){$('work').hidden=true;return;}
  $('work').hidden=false;
  const role=b.role,old=$('work').querySelector('.scroll'),keep=old?.dataset.key===role+':'+inspectorTab?old.scrollTop:0;
  const d=inspectorSection(role,'overview'), counts=d?.counts, updated=d?.updatedAt;
  const tasks=S.tasks.filter(t=>t.role===role),active=tasks.filter(t=>t.status!=='done'),pending=S.todos.filter(t=>t.from===role&&!t.done);
  const routines=(S.team?.schedules||[]).filter(x=>x.role===role),projects=(S.team?.projects||[]).filter(p=>p.roles.includes(role));
  const tools=b.activeTools||[], configured=Array.isArray(b.tools)?b.tools.map(name=>({name,source:tools.find(t=>t.name===name)?.source||''})):null;
  const status=(label,value,muted='')=>inspectorStatus(label,value,muted);
  const section=inspectorSectionCard;
  const date=key=>updated?.[key]?new Date(updated[key]).toLocaleDateString('zh-CN'):'暂无';
  const stat=(title,value)=>'<div class="readStat"><strong>'+esc(value??'—')+'</strong><small>'+esc(title)+'</small></div>';
  const actualLabel=b.alive?'实际启用':'上次上报';
  let content='';
  if(inspectorTab==='overview'){
    const model=b.alive&&b.runtimeModel?b.runtimeModel.split('/').pop():b.model?b.model.split('/').pop():b.runtimeModel===null?'待配置':'跟随 Pi';
    content='<div class="identity"><span class="portrait '+(!b.alive?'offline':b.state!=='idle'?'working':'')+'">'+face(b,58)+'</span><h2>'+esc(b.label||name(role))+'</h2><p>'+esc(b.note||'个人助理')+'</p><span class="statePill">'+esc(statusText(b))+'</span></div>'+
      section('大脑',status('当前模型',model,b.alive&&b.runtimeModel?'':'运行未确认'))+
      section('角色',status('稳定 ID',role)+status('职责',b.note||'未配置')+'<div class="rulePreview"><small>行为准则</small><p>'+esc(shortSummary(d?.prompt||'正在读取角色定义…',130))+'</p></div>')+
      '<div class="readStats">'+stat('工作经验',counts?.lesson)+stat('核证授权',d?.growth?.experience?.verified)+stat('例行任务',routines.length)+'</div>'+
      section('当前目标',d?.executionGoal?goalStatusHTML(d.executionGoal):'<p class="readText">'+esc(shortSummary(b.goal||'尚未设置长期目标',110))+'</p>')+(d?.supervisedGoals?.length?section('主管关注',d.supervisedGoals.slice(0,3).map(g=>status(name(g.role),goalLabel(g.status)+' · '+g.completedSteps+'/'+g.totalSteps)).join('')):'')+
      section('当前工作',status('未完成任务',active.length)+status('待你决定',pending.length)+(active.length?'<p class="readText">'+esc(shortSummary(active[0].goal,85))+'</p>':''));
  }else if(inspectorTab==='lesson'){
    const g=d?.growth,x=g?.experience;
    content='<div class="readHero"><small>当前 Bot · '+esc(name(role))+'</small><strong>'+esc(counts?.lesson??'—')+'</strong><span>条本 Bot 工作经验</span><p>最近更新 · '+esc(date('lesson'))+'</p></div>'+
      section('Bot 私有工作经验',status('范围','仅 '+name(role))+'<p class="readText">个人添加的工作方法和经验按 Bot 隔离，不等于 Dream 已核证记录。</p>')+
      section('原 Memory RAG 授权',status('已核证',x?x.verified+' 条':'—')+status('授权待复核',x?x.needsReview+' 条':'—')+status('Bot 专属（非项目）',x?x.private+' 条':'—')+status('项目授权',x?x.project+' 条':'—')+
      '<p class="readText">'+esc(x?'只统计当前 Bot 已明确授权的 Dream 经验，未授权库内待核证总数未知。':g?.reason||'尚未读取 Dream 授权数据。')+'</p>')+
      section('流程主题',status('已核证来源主题',x?x.freshThemes+' / '+x.themeCount:'—')+
        (x?.recentThemes?.length?x.recentThemes.map(t=>status(t.title,t.sourceCount+' 条来源 · '+new Date(t.updatedAt).toLocaleDateString('zh-CN'))).join(''):'<p class="readText">暂无反思生成的流程主题。</p>')+
        status('最近授权/主题更新',x?.updatedAt?new Date(x.updatedAt).toLocaleDateString('zh-CN'):'暂无'));
  }else if(inspectorTab==='reflection'){
    const g=d?.growth;
    content=section('反思状态',status('自动复盘',reflectionState(g))+status('最近运行',reflectionRecent(g))+status('复盘范围','本 Bot · Owner 授权经验')+status('原 Memory RAG',g?.enabled?'已接入':g?.reason||'尚未配置'))+
      section('证据与主题',status('私人经验',counts?.lesson)+status('授权证据',g?.enabled?g.grants+' 条':'尚未启用')+status('流程主题',g?.enabled?g.themes+' 条':'未启用'))+
      section('成长进度','<ol class="reflectionSteps">'+[['经验→候选 Skill',g?.enabled?g.candidates+' 条候选':'尚无候选记录'],['验证与审核',g?.enabled?g.validated+' 条验证':'尚无验证记录'],['激活与版本',g?.enabled?g.published+' 个发布版本':'尚无发布记录']].map(([k,v])=>'<li>'+esc(k)+'<small>'+esc(v)+'</small></li>').join('')+'</ol>')+
      '<p class="readHint">Dream 整理原经验；本 Bot 自己判断流程主题及候选，独立验证后由 Owner 批准。</p>';
  }else if(inspectorTab==='skills'){
    content='<div class="readHero"><small>当前 Bot · '+esc(name(role))+'</small><strong>'+esc(Array.isArray(b.skills)?b.skills.length:'—')+'</strong><span>个已配置 Skill</span><p>'+esc(b.skills===null?'跟随 Pi':b.skills?.length?'独立配置':'未配置')+'</p></div>'+
      section('配置与运行',status('配置方式',b.skills===null?'跟随 Pi':'独立配置')+status('配置技能',Array.isArray(b.skills)?b.skills.length+' 个':'Pi 默认')+status('实际加载',b.runtimeSkills?b.runtimeSkills.length+' 个':'尚未上报'))+
      section('能力边界',status('来源','Pi 与额外 Skill 目录')+'<p class="readText">配置不代表实际加载；编辑中可查看完整列表及权限。</p>');
  }else if(inspectorTab==='tools'||inspectorTab==='mcp'){
    const mcp=inspectorTab==='mcp',matches=t=>mcp?classifyTool(t)==='mcp':classifyTool(t)!=='mcp';
    const activeTools=tools.filter(matches),cfg=configured?.filter(matches);
    const categories=mcp?[...new Set([...(cfg||[]),...activeTools].map(mcpService))]:['native','bot','extension'];
    content='<div class="readHero"><small>当前 Bot · '+esc(name(role))+'</small><strong>'+esc(b.activeTools?activeTools.length:'—')+'</strong><span>'+esc(actualLabel)+(mcp?' MCP 工具':' 工具')+'</span><p>'+esc(b.alive?'当前会话':'离线 · 运行待确认')+'</p></div>'+
      section('配置与运行',status('配置方式',configured===null?'跟随 Pi':'独立配置')+status('已配置',cfg?cfg.length+' 个':'未单独配置')+status(actualLabel,b.activeTools?activeTools.length+' 个':'尚未上报'))+
      section(mcp?'服务分类':'工具分类',categories.length?categories.map(cat=>{
        const same=t=>mcp?mcpService(t)===cat:classifyTool(t)===cat;
        return status(mcp?cat:RESOURCE_LABELS[cat],(cfg?cfg.filter(same).length:'—')+' 配置 / '+(b.activeTools?activeTools.filter(same).length:'—')+' 上报');
      }).join(''):status('已识别服务','暂无上报'))+
      section('权限边界',status('Owner','可编辑此 Bot')+status('Atlas','提出变更 · Owner 审批')+'<p class="readText">'+(mcp?'发现工具不等于服务已连接或外部授权。':'工具上报不等于外部账户已授权。')+'</p>');
  }
  if(d?.error)content='<p class="readHint">'+esc(d.error)+'</p>'+content;
  $('work').innerHTML='<header><span>'+face(b,23)+'</span><b>'+esc(b.label||name(role))+' · 个人空间</b>'+act('inspector-edit','编辑','push inspectorEdit')+'</header>'+
    '<nav class="inspectorTabs" aria-label="Bot 信息分类">'+Object.entries(INSPECTOR_TABS).map(([key,label])=>'<button data-act="inspector" data-arg="'+key+'" aria-pressed="'+(inspectorTab===key)+'">'+label+'</button>').join('')+'</nav>'+
    '<div class="scroll inspectorScroll readInspector" data-key="'+esc(role+':'+inspectorTab)+'">'+content+'</div><footer>数据来源：本地 Pi Bots · '+(b.alive?'当前连接':'离线')+'</footer>';
  $('work').querySelector('.scroll').scrollTop=keep;
}
async function loadMemoryCount(role){
  if(!role)return;
  const key=role+':overview',epoch=(inspectorEpoch.get(key)||0)+1;inspectorEpoch.set(key,epoch);
  try{
    const params=new URLSearchParams({role,section:'role'});
    const r=await fetch('/api/bot/inspector?'+params,{cache:'no-store'}).then(x=>x.json());
    if(inspectorEpoch.get(key)!==epoch)return;
    if(!r.ok||r.role!==role)throw Error(r.error||'无法读取 Bot 信息');
    inspectors.set(key,r);memoryCounts[role]=r.counts.memory+r.counts.lesson;
  }catch(e){if(inspectorEpoch.get(key)!==epoch)return;inspectors.set(key,{error:e.message||'读取失败'});}
  if(role===currentRole)renderSide();
  if(ED?.role===role&&ED.tab==='reflection'&&$('reflection-live'))$('reflection-live').innerHTML=reflectionStatusHTML(inspectorSection(role,'overview')?.growth);
  if(ED?.role===role&&ED.tab==='lesson')paintExperienceSummary(role);
  if(ED?.role===role&&ED.tab==='overview'&&$('goal-live'))$('goal-live').innerHTML=goalStatusHTML(inspectorSection(role,'overview')?.executionGoal);
}

/* ---------- create ---------- */
function openCreate() {
  const used = new Set(botList().map(b => b.color));
  setup = { color: COLORS.findIndex(c => !used.has(c)), shape: botList().length % 5, name: '' };
  if (setup.color < 0) setup.color = 0;
  $('newname').value = ''; $('createError').textContent = '';
  renderCreateChoices();
  $('createDialog').showModal(); setTimeout(() => $('newname').focus(), 40);
}
function renderCreateChoices() {
  const preview = { color: COLORS[setup.color], shape: setup.shape };
  $('big').innerHTML = face(preview, 88);
  $('colors').innerHTML = COLORS.map((c, i) => `<button type="button" aria-label="配色 ${i + 1}" class="${setup.color === i ? 'chosen' : ''}" data-create-color="${i}"><span style="background:${c}" class="swatch"></span></button>`).join('');
  $('shapes').innerHTML = [0, 1, 2, 3, 4].map(i => `<button type="button" aria-label="形状 ${i + 1}" class="${setup.shape === i ? 'chosen' : ''}" data-create-shape="${i}">${face({ ...preview, shape: i }, 30)}</button>`).join('');
}
function uniqueBotName(label) {
  const existing = new Set(S.bots.map(b => b.role));
  let base = label.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18);
  if (!base || !/^[a-z]/.test(base)) base = 'bot-' + crypto.randomUUID().slice(0, 4);
  if (!existing.has(base)) return base;
  for (let i = 2; i < 1000; i++) { const suffix = '-' + i; const n = base.slice(0, 24 - suffix.length) + suffix; if (!existing.has(n)) return n; }
  return 'bot-' + crypto.randomUUID().slice(0, 4);
}

/* ---------- edit ---------- */
const EDIT_TABS={overview:'概览',lesson:'经验',reflection:'反思',skills:'技能',tools:'工具',mcp:'MCP'};
let configGeneration=0;
async function openConfig(start='overview',nameOverride=''){
  const role=nameOverride||currentRole,tab=start==='memory'||EDIT_TABS[start]?start:'overview';
  if(!role)return;
  if($('config').open&&ED?.role===role){if(ED.saving)return;collectConfig();ED.tab=tab;paintConfig();return;}
  const epoch=++configGeneration;
  const [defRes,cat]=await Promise.all([fetch('/api/def?name='+encodeURIComponent(role)).then(r=>r.json()).catch(()=>({})),fetch('/api/catalog?role='+encodeURIComponent(role)).then(r=>r.json()).catch(()=>({tools:[],skills:[],models:[]}))]);
  if(epoch!==configGeneration)return;
  if(!defRes.ok||!defRes.def){showNotice('无法读取 Bot 配置，未修改任何内容。',true);return;}
  window.unmountBotMemory?.();if($('config').open)$('config').close();
  const def=defRes.def,b=getBot(role)||{};
  CAT=cat||{tools:[],skills:[],models:[]};
  ED={role,label:def.label||name(role),note:def.note||'',goal:def.goal||'',model:def.model||'',prompt:def.prompt||'',color:safeBotColor(def.color||b.color),shape:/^[0-4]$/.test(String(def.shape??''))?Number(def.shape):shapeOf(b),tools:Array.isArray(def.tools)?[...def.tools]:null,skills:Array.isArray(def.skills)?[...def.skills]:null,tab,saving:false};
  $('config').classList.remove('contextEdit');$('config').classList.add('management');
  $('config').innerHTML='<div id="botform"><header><b>'+esc(name(role))+' · 管理 Bot</b><button type="button" class="push iconBtn" data-config="close" aria-label="关闭">'+ic('close',18)+'</button></header>'+
    '<div id="columns"><nav id="sections" aria-label="管理分类"></nav><section id="configarea"></section></div><footer><small id="configStatus">保存后从下一轮开始生效</small><span class="push"></span><button type="button" id="configRemove" class="removeBtn" data-config="remove">删除</button><button type="button" data-config="close">关闭</button><button type="button" id="configSave" data-config="save" class="black">保存修改</button></footer></div>';
  $('configarea').oninput=onConfigInput;$('configarea').onchange=onConfigChange;
  paintConfig();$('config').showModal();
}
$('config').addEventListener('close',()=>{window.unmountBotMemory?.();ED=null;configGeneration++;});
function paintExperienceSummary(role){
  const el=$('experienceSummary');if(!el||el.hidden)return;
  const d=inspectorSection(role,'overview'),x=d?.growth?.experience;
  el.innerHTML='<div class="expSummaryTitle">Dream 授权经验与流程主题</div>'+
    '<div class="expSummaryStats">'+[['已核证',x?.verified],['待复核',x?.needsReview],['项目授权',x?.project],['流程主题',x?.themeCount]].map(([k,v])=>'<div><b>'+esc(v??'—')+'</b><small>'+k+'</small></div>').join('')+'</div>'+
    (x?.recentThemes?.length?'<p class="readHint">'+x.recentThemes.map(t=>esc(t.title)+'（'+t.sourceCount+' 条来源）').join(' · ')+'</p>':'')+
    '<p class="readHint">'+esc(x?'未授权的 Dream 库总数未知；下方仅管理本 Bot 的工作经验。':d?.growth?.reason||'尚未配置原 Memory RAG；下方为本 Bot 工作经验。')+'</p>';
}
const goalLabel=s=>({draft:'待派发',queued:'已排队',received:'已接收',running:'执行中',blocked:'暂停 / 需核对',review:'待验收',completed:'已验收',cancelled:'已取消'})[s]||s||'未设置';
function goalStatusHTML(g){
  if(!g)return '<p class="readText">尚未设置可执行目标。</p>';
  const reported=g.plan?.steps?.filter(s=>s.status==='reported').length||0;
  const active=g.plan?.steps?.find(s=>s.status!=='reported'),step=g.steps?.find(s=>s.id===active?.id);
  return '<p class="readText">'+esc(g.objective)+'</p>'+inspectorStatus('目标状态',goalLabel(g.status))+inspectorStatus('步骤进度',reported+'/'+g.steps.length)+
    (step?inspectorStatus('当前步骤',step.text):'')+(g.plan?.reconcile?'<p class="readHint">上一执行结果需核对，禁止盲目重复修改。</p>':'')+
    (g.checkpoint?'<p class="readText">'+esc(shortSummary(g.checkpoint,140))+'</p>':'');
}
function goalManagerHTML(role){
  const d=inspectorSection(role,'overview'),g=d?.executionGoal,terminal=g&&['completed','cancelled'].includes(g.status);
  const field=(id,label,placeholder)=>'<label class="field">'+label+'<textarea id="'+id+'" rows="2" maxlength="4000" placeholder="'+esc(placeholder)+'"></textarea></label>';
  let html='<section class="goalSettings readSection"><h3>当前执行目标</h3><div id="goal-live">'+goalStatusHTML(g)+'</div>';
  if(!d?.goalOwnerConfigured)return html+'<p class="readHint">配置本机 Owner 成长授权令牌后，可明确创建并派发执行目标。</p></section>';
  html+='<label class="field">Owner 授权令牌<input id="goal-token" type="password" autocomplete="off" placeholder="本机独立授权令牌"></label>';
  if(!g||terminal){
    html+=field('goal-objective','可执行目标','具体要完成什么')+field('goal-constraints','约束（每行一项）','例如只操作当前工作区')+field('goal-criteria','验收标准（每行一项）','如何客观核对完成')+field('goal-steps','执行步骤（按顺序每行一项）','第一步\n第二步')+field('goal-paths','允许修改的相对文件（可选，每行一项）','report.txt')+
      (role!=='boss'?'<label class="catalogItem"><input type="checkbox" id="goal-supervisor"><span>明确允许 Atlas 查看此目标的进度与验收摘要</span></label>':'')+
      '<button type="button" class="black reflectPrimary" data-goal-action="create">创建目标（不自动派发）</button>';
  }else{
    html+='<div class="readSection"><h3>约束与验收</h3>'+g.constraints.map(t=>'<p class="readText">'+esc(t)+'</p>').join('')+g.criteria.map(t=>'<p class="readText">'+esc(t.id+' · '+t.text)+'</p>').join('')+
      (g.steps||[]).map(s=>{const p=g.plan?.steps.find(x=>x.id===s.id);return inspectorStatus(s.text,p?.status==='reported'?'已报告':p?.status==='running'?'执行中':'待处理');}).join('')+'</div>';
    if(g.status==='draft')html+='<button type="button" class="black reflectPrimary" data-goal-action="start">明确派发给 Bot</button>';
    else if(g.status==='review'){
      html+='<p class="readText">Bot 已报告完成，尚未由 Owner 验收。核对交付物：'+esc(g.artifact||'暂无')+' · '+esc(g.evidence||'暂无')+'</p>'+
        g.criteria.map(c=>'<label class="field"><span class="line"><input type="checkbox" data-goal-pass="'+esc(c.id)+'" style="width:auto;flex:none">确认 '+esc(c.text)+'</span><input data-goal-evidence="'+esc(c.id)+'" placeholder="写下实际验收证据"></label>').join('')+
        '<button type="button" class="black reflectPrimary" data-goal-action="accept">逐项确认最终验收</button>';
    }else{
      html+='<div class="line"><button type="button" class="light" data-goal-action="pause">暂停</button><button type="button" class="light" data-goal-action="resume">从检查点继续</button>'+
        (g.plan?.reconcile?.outcome==='not-done'?'<button type="button" class="light" data-goal-action="retry">确认允许重试本步</button>':'')+
        '<button type="button" class="light" data-goal-action="cancel">取消目标</button></div>';
    }
  }
  return html+'<p id="goal-message" role="status" class="readText"></p></section>';
}
async function goalAction(action){
  const role=ED?.role,epoch=configGeneration,field=$('goal-token'),message=$('goal-message'),g=inspectorSection(role,'overview')?.executionGoal;
  if(!role||!field||!message)return;
  const token=field.value;if(token.length<32){message.textContent='请输入本机 Owner 授权令牌。';return;}
  const lines=id=>($(id)?.value||'').split(/\n/).map(x=>x.trim()).filter(Boolean);
  let request={action,id:g?.id,revision:g?.revision,taskRevision:g?.taskRevision,confirm:true},route='/api/goals';
  if(action==='create'){
    ED.goalRequestId||=crypto.randomUUID();
    request={action,role,clientRequestId:ED.goalRequestId,objective:$('goal-objective').value,constraints:lines('goal-constraints'),criteria:lines('goal-criteria'),steps:lines('goal-steps'),writePaths:lines('goal-paths'),supervisor:$('goal-supervisor')?.checked?'boss':null};
  }else if(action==='resume'||action==='retry'){
    const confirmText=action==='retry'?'确认上一次修改结果经实际核对未发生，并明确允许本步骤再尝试一次？':'确认旧会话已停止，恢复后先核对既有产物，不盲目重复修改。';
    if(!confirm(confirmText))return;
    route='/api/tasks';request={action:'resume',id:g.taskId,revision:g.taskRevision,confirmStopped:true,confirmRetry:action==='retry'};
  }else if(action==='accept'){
    request.criteriaResults=g.criteria.map(c=>({id:c.id,pass:!!document.querySelector('[data-goal-pass="'+c.id+'"]')?.checked,evidence:document.querySelector('[data-goal-evidence="'+c.id+'"]')?.value||''}));
    if(request.criteriaResults.some(c=>!c.pass||!c.evidence.trim())){message.textContent='请逐项核对并提供验收证据。';return;}
    if(!confirm('确认当前版本的所有客观验收标准均已通过？'))return;
  }else if(action==='cancel'&&!confirm('取消目标并保留现有检查点与已产生的文件？'))return;
  message.textContent='处理中…';
  try{
    const r=await fetch(route,{method:'POST',headers:{'content-type':'application/json','x-pi-bots-owner-token':token},body:JSON.stringify(request)}).then(x=>x.json());
    if(ED?.role!==role||configGeneration!==epoch||ED.tab!=='overview')return;
    if(!r.ok)throw Error(r.error||'操作未获确认');
    field.value='';if(action==='create')ED.goalRequestId=null;await loadMemoryCount(role);if(ED?.role===role&&ED.tab==='overview'){collectConfig();paintConfig();const note=$('goal-message');if(note)note.textContent='已保存。';}
  }catch(e){if(ED?.role===role&&configGeneration===epoch&&ED.tab==='overview')message.textContent=e.message||'无法连接 Hub';}
}
function reflectionState(g){
  if(!g?.enabled)return '未接入';
  if(!g.ownerMutation)return '待配置 Owner 授权';
  return g.reflection?.schedules?.find(s=>!s.paused&&s.runs<s.limit)?.state||'已支持 · 尚未安排';
}
function reflectionRecent(g){
  const r=g?.reflection?.recent;
  const states={queued:'排队',received:'已接收',running:'反思中',review:'待验收',done:'已验收',blocked:'阻塞',cancelled:'已取消'};
  return r?((states[r.status]||r.status)+' · '+new Date(r.updatedAt).toLocaleString('zh-CN')):'暂无记录';
}
function reflectionSettings(role){
  const d=inspectorSection(role,'overview'),g=d?.growth;
  const control=g?.enabled&&g.ownerMutation?inspectorSectionCard('配置本 Bot 的反思',
    '<p class="readText">从已授权的 Dream 经验中选择 1–8 条同项目记录。新证据须重新授权；固定来源未变化时不重复模型反思。</p>'+
    '<label class="field">Owner 授权令牌<input id="reflect-token" type="password" autocomplete="off" placeholder="本机成长授权令牌"></label>'+
    '<div class="line"><button type="button" class="light" data-reflection-action="eligible">读取可用经验</button></div>'+
    '<div id="reflect-grants" class="fieldgrid"></div><label class="field">预约时间（可选）<input id="reflect-next" type="datetime-local"></label>'+
    '<div class="line"><button type="button" class="black reflectPrimary" data-reflection-action="run">立即反思</button><button type="button" class="light" data-reflection-action="schedule">预约一次</button></div><p id="reflect-message" role="status" class="readText"></p>'):
    '<p class="readHint">'+esc(g?.enabled?'需配置独立 Owner 令牌后启用。':g?.reason||'未配置原 Memory RAG')+'</p>';
  const plans=g?.reflection?.schedules||[];
  return '<h2>反思与成长</h2><p class="desc">本 Bot 使用内置 self-reflection Skill 自己判断流程主题与候选，Hub 只触发、记录和验证权限。Dream 继续负责原记忆整理。</p>'+
    '<div id="reflection-live">'+reflectionStatusHTML(g)+'</div>'+
    inspectorSectionCard('证据与主题',inspectorStatus('原 Memory RAG',g?.enabled?'已接入 · '+g.grants+' 条授权':g?.reason||'尚未配置')+inspectorStatus('流程主题',g?.enabled?g.themes+' 条':'尚未接入')+inspectorStatus('主题来源','原 Dream 核证经验 · 增量引用'))+
    inspectorSectionCard('候选、验证与发布','<ol class="reflectionSteps">'+[['语义反思','由本 Bot 的 Pi 模型判断'],['流程主题','保留来源、冲突与版本'],['生成候选 Skill',g?.enabled?g.candidates+' 条':'尚未接入'],['独立验证与审核',g?.enabled?g.validated+' 条':'尚未接入'],['激活、版本和回滚',g?.enabled?g.published+' 个已发布，技能页明确勾选':'尚未接入']].map(([x,y])=>'<li>'+esc(x)+'<small>'+esc(y)+'</small></li>').join('')+'</ol>')+control;
}
function reflectionStatusHTML(g){
  const plans=g?.reflection?.schedules||[];
  return inspectorSectionCard('复盘设置',inspectorStatus('自动复盘',reflectionState(g))+inspectorStatus('最近运行',reflectionRecent(g))+
    (plans.length?plans.slice(0,3).map(s=>inspectorStatus('计划 · '+new Date(s.nextAt).toLocaleString('zh-CN'),s.state)).join(''):'<p class="readText">尚未安排反思计划。</p>'));
}
async function reflectionAction(action){
  const role=ED?.role,epoch=configGeneration,field=$('reflect-token'),message=$('reflect-message');
  if(!role||!field||!message)return;
  const token=field.value; if(token.length<32){message.textContent='请输入本机 Owner 成长授权令牌。';return;}
  let request={action,role};
  if(action!=='eligible'){
    const selected=[...$('reflect-grants').querySelectorAll('input:checked')];
    if(!selected.length||selected.length>8||new Set(selected.map(x=>x.dataset.project)).size!==1){message.textContent='请选择 1–8 条同项目授权经验。';return;}
    request={...request,confirm:true,grantIds:selected.map(x=>x.value),projectId:selected[0].dataset.project||null};
    if(action==='schedule'){
      request.nextAt=Date.parse($('reflect-next').value);request.minutes=0;request.limit=1;
      if(!Number.isFinite(request.nextAt)||request.nextAt<=Date.now()){message.textContent='请选择未来预约时间。';return;}
    }
  }
  message.textContent='处理中…';
  try{
    const r=await fetch('/api/growth/reflect',{method:'POST',headers:{'content-type':'application/json','x-pi-bots-owner-token':token},body:JSON.stringify(request)}).then(x=>x.json());
    if(ED?.role!==role||configGeneration!==epoch||ED.tab!=='reflection')return;
    if(!r.ok)throw Error(r.error||'反思操作未获确认');
    if(action==='eligible'){
      $('reflect-grants').innerHTML=(r.grants||[]).map(g=>'<label class="catalogItem"><input type="checkbox" value="'+esc(g.id)+'" data-project="'+esc(g.projectId||'')+'"><span><b>'+esc(g.experienceId)+'</b><small>'+esc(g.scope)+' · 验收 '+esc(g.taskId.slice(0,8))+'</small></span></label>').join('')||'<p class="readText">暂无已核证且 Owner 授权的原 Dream 经验。</p>';
      message.textContent='请选择同项目记录；令牌不会保存。';
    } else {
      field.value='';message.textContent=action==='run'?'已安排反思；Pi 在线且具备运行授权后执行。':'已预约；到期且 Bot 可用时执行。';
      await loadMemoryCount(role);
    }
  }catch(e){if(ED?.role===role&&configGeneration===epoch&&ED.tab==='reflection')message.textContent=e.message||'无法连接 Hub';}
}
function paintConfig() {
  const e=ED;if(!e)return;applyBotTheme($('config'),e.color);window.unmountBotMemory?.();
  $('configarea').classList.remove('memoryEmbedded');
  const configTab=['overview','skills','tools','mcp'].includes(e.tab);
  $('configSave').hidden=!configTab;$('configRemove').hidden=e.tab!=='overview';
  $('configStatus').textContent=configTab?'保存后从下一轮开始生效':e.tab==='reflection'?'反思需要 Owner 明确授权':'私人记录单独保存';
  $('sections').innerHTML = `<div id="mini">${face({ color: e.color, shape: e.shape }, 37)}<div class="cut"><b>${esc(e.label || name(e.role))}</b><small class="cut">${esc(e.note || '个人助理')}</small></div></div>` +
    Object.entries(EDIT_TABS).map(([k, label]) => `<button type="button" class="nav ${e.tab === k ? 'active' : ''}" data-config-tab="${k}">${ic(({overview:'person',memory:'brain',lesson:'page',reflection:'history',skills:'skills',tools:'tools',mcp:'model'})[k],17)}${label}</button>`).join('');
  const head = (a, b) => `<h2>${a}</h2><p class="desc">${b}</p>`;
  const field = (key, label, placeholder = '', rows = 0, hint = '') => {
    const spec = `id="f-${key}" data-edit="${key}" placeholder="${esc(placeholder)}"`;
    return `<label class="field">${label}${rows ? `<textarea ${spec} rows="${rows}" maxlength="8000">${esc(e[key])}</textarea>` : `<input ${spec} maxlength="${key === 'color' ? 20 : 100}" value="${esc(e[key])}">`}${hint ? `<small>${hint}</small>` : ''}</label>`;
  };
  let html = '';
  if(e.tab==='memory'||e.tab==='lesson'){
    $('configarea').innerHTML='';$('configarea').classList.add('memoryEmbedded');window.mountBotMemory?.(e.role,e.tab,$('configarea'));if(e.tab==='lesson')paintExperienceSummary(e.role);return;
  }else if(e.tab==='reflection'){html=reflectionSettings(e.role);
  }else if(e.tab==='overview'){
    const models=[...new Set([...(CAT.models||[]),...(e.model?[e.model]:[])])];
    html=head('概览设置','只编辑当前 Bot 的身份、模型、目标与行为准则。')+
      '<div class="appearance">'+face({color:e.color,shape:e.shape},60)+'</div>'+
      '<div class="swatchRow">'+[...new Set([...COLORS,e.color].filter(Boolean))].map(c=>'<button type="button" data-edit-color="'+esc(c)+'" class="'+(e.color===c?'chosen':'')+'" aria-label="头像颜色 '+esc(c)+'"><span style="background:'+esc(c)+'"></span></button>').join('')+'</div>'+
      '<div class="swatchRow">'+[0,1,2,3,4].map(i=>'<button type="button" data-edit-shape="'+i+'" class="'+(e.shape===i?'chosen':'')+'" aria-label="头像形状">'+face({color:e.color,shape:i},27)+'</button>').join('')+'</div>'+
      '<div class="cols">'+field('label','名称 *','例如 Atlas')+field('note','职责','例如 主管')+'</div><small>稳定 ID：'+esc(e.role)+'</small>'+
      '<label class="field">模型<select id="f-model" data-edit="model"><option value="">跟随 Pi</option>'+models.map(m=>'<option value="'+esc(m)+'" '+(m===e.model?'selected':'')+'>'+esc(m)+'</option>').join('')+'</select></label>'+
      field('goal','当前长期目标','明确负责什么',3)+goalManagerHTML(e.role)+field('prompt','行为准则 · 系统提示词','负责什么、怎么做、交付什么？',8);
  } else if (e.tab === 'skills' || e.tab === 'tools' || e.tab === 'mcp') {
    const kind = e.tab === 'mcp' ? 'tools' : e.tab, isTools = kind === 'tools', isMcp=e.tab==='mcp';
    const value = e[kind], custom = value !== null;
    html = head(EDIT_TABS[e.tab], isMcp ? '为这个 Bot 指定 MCP 工具；发现服务不等于已完成连接或外部授权。' : isTools ? '选择它实际可用的工具。通讯与记忆基础工具始终可用；工具可见不代表拥有本机全部权限。' : '选择它擅长的工作方法。技能不会额外授予工具权限。');
    html += `<div class="seg"><button type="button" data-edit-mode="${kind}:default" class="${!custom ? 'on' : ''}">${isTools ? '跟 Pi 默认一样' : 'Pi 加载的全部'}</button><button type="button" data-edit-mode="${kind}:custom" class="${custom ? 'on' : ''}">自己选</button></div>`;
    if (isTools && !isMcp) html += `<div class="fieldgrid">${FIXED_TOOLS.map(n => `<label class="catalogItem" style="opacity:.65"><input type="checkbox" checked disabled><span><code>${esc(n)}</code><small>Bot 固定具备</small></span></label>`).join('')}</div><h3 style="font-size:13px;color:#777;margin:14px 0 3px">可选工具</h3>`;
    const list = isTools ? (CAT.tools || []).filter(t => !FIXED_TOOLS.includes(t.name) && (isMcp?classifyTool(t)==='mcp':classifyTool(t)!=='mcp')) : (CAT.skills || []);
    html += `<div class="fieldgrid">${list.length ? list.map(x => {
      const on = custom ? (value || []).includes(x.name) : true;
      return `<label class="catalogItem" style="${!custom ? 'opacity:.5' : ''}"><input type="checkbox" ${on ? 'checked' : ''} ${!custom ? 'disabled' : ''} data-edit-pick="${kind}" value="${esc(x.name)}"><span><code>${esc(x.name.replace(/^mcp__.*?__/, ''))}</code><small>${esc(String(x.description || '').split(/(?<=[.。])\s|\n/)[0])}</small></span></label>`;
    }).join('') : `<small>${isTools ? 'Pi 尚未上报可用工具' : '没有找到可用技能'}</small>`}</div>`;
    if (isTools && !custom) html += `<div class="explain">当前不限制工具，新安装的工具也会默认可用。切换到“自己选”可按职责勾选。</div>`;
  }
  $('configarea').innerHTML = html;
  $('configarea').scrollTop = 0;
}
function collectConfig() {
  if (!ED) return;
  for (const el of $('configarea').querySelectorAll('[data-edit]')) ED[el.dataset.edit] = el.value;
}
function onConfigInput(e) { if (e.target.dataset.edit) { ED[e.target.dataset.edit] = e.target.value; if (e.target.dataset.edit === 'label' || e.target.dataset.edit === 'note') paintMini(); } }
function onConfigChange(e) {
  if (e.target.dataset.edit) ED[e.target.dataset.edit] = e.target.value;
  const cb = e.target.closest('[data-edit-pick]');
  if (!cb || ED[cb.dataset.editPick] === null) return;
  const kind = cb.dataset.editPick, list = ED[kind] || [];
  if (cb.checked) { if (!list.includes(cb.value)) list.push(cb.value); } else ED[kind] = list.filter(x => x !== cb.value);
}
function paintMini() { const mini = $('mini'); if (!mini) return; mini.innerHTML = `${face({ color: ED.color, shape: ED.shape }, 37)}<div class="cut"><b>${esc(ED.label || name(ED.role))}</b><small class="cut">${esc(ED.note || '个人助理')}</small></div>`; }
async function saveConfig(e) {
  e?.preventDefault(); if(!ED||ED.saving)return;collectConfig(); const d=ED;
  d.label = d.label.trim(); d.note = d.note.trim(); d.goal = d.goal.trim(); d.model = d.model.trim(); d.prompt = d.prompt.trim();
  if (!d.label) { d.tab = 'overview'; paintConfig(); showConfigError('请填写名称'); setTimeout(() => $('f-label')?.focus(), 20); return; }
  if (!d.prompt) { d.tab = 'overview'; paintConfig(); showConfigError('请填写职责与行为准则'); setTimeout(() => $('f-prompt')?.focus(), 20); return; }
  const payload = { name: d.role, label: d.label, color: d.color, shape: d.shape, note: d.note, goal: d.goal, model: d.model, prompt: d.prompt, tools: d.tools, skills: d.skills };
  d.saving=true;$('configSave').disabled=true;
  const r=await post('/api/bot/update',payload);if(ED!==d)return;d.saving=false;$('configSave').disabled=false;
  if(!r.ok){showConfigError(r.error||'没有保存成功');return;}
  $('configStatus').textContent='已保存 · 下一轮生效';await refreshState();renderAll(false);loadMemoryCount(currentRole);
}
function showConfigError(text) { let e = $('configError'); if (!e) { e = document.createElement('div'); e.id = 'configError'; e.className = 'error'; $('configarea').appendChild(e); } e.textContent = text; }
async function deleteCurrentEdited() {
  if (!ED) return;
  if (!confirm(`删除 ${ED.label || ED.role}？只关闭它的会话，定义、对话和记忆都保留，可以恢复。`)) return;
  const r = await post('/api/bot/remove', { name: ED.role });
  if (!r.ok) { showConfigError(r.error || '删除失败'); return; }
  $('config').close(); ED = null;
  await refreshState(); ensureCurrent(); renderAll(true);
}

/* ---------- composer ---------- */
function resizeText() { const input = $('text'); input.style.height = '35px'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; }
function updateSendState() { const role = currentRole; $('sendBtn').disabled = !role || !outboxReady || outbox.has(role) || sendingRoles.has(role) || (!($('text').value || '').trim() && !(attachments[role]?.length)); }
function renderAttachments() {
  const list = attachments[currentRole] || [];
  $('attach').innerHTML = list.map((x, i) => `<span class="thumb"><img src="${x.data}" alt="${esc(x.name)}"><button type="button" title="移除" data-remove-image="${i}">×</button></span>`).join('');
  updateSendState();
}
function addImageFiles(files) {
  for (const f of files) {
    if (!/^image\//.test(f.type)) continue;
    const list = attachments[currentRole] ||= [];
    if (list.length >= 8) break;
    const reader = new FileReader(); reader.onload = () => { list.push({ data: reader.result, name: f.name || '图片.png' }); renderAttachments(); }; reader.readAsDataURL(f);
  }
}
async function deliverOutbox(role) {
  const request=outbox.get(role); if(!request || sendingRoles.has(role)) return;
  sendingRoles.add(role);updateSendState();
  const r=await post('/api/send',request,15000);
  sendingRoles.delete(role);
  if(r.ok) {
    try { await outboxOp('delete',role);outbox.delete(role); }
    catch { pendingNotice(role);updateSendState();return; }
    notices.delete(role);if(currentRole===role)clearNotice();
    if(r.memory && typeof botMemoryResult==='function')botMemoryResult(role,r);
    else if(r.held && r.status!=='received') {
      notices.set(role,['<span>'+esc(name(role))+' 尚未在线，消息已排队。</span>',false]);
      if(currentRole===role)showNotice(...notices.get(role));
    }
  } else if(r.uncertain) pendingNotice(role);
  else {
    try { await outboxOp('delete',role);outbox.delete(role); }
    catch { pendingNotice(role);updateSendState();return; }
    const other=drafts[role]||'';saveDraft(role,[request.text,other].filter(Boolean).join('\n'));
    attachments[role]=[...request.images,...(attachments[role]||[])];
    notices.set(role,[esc(r.error||'发送未被接受')+'；草稿已保留。',true]);
    if(currentRole===role){$('text').value=drafts[role];resizeText();renderAttachments();showNotice(...notices.get(role));}
  }
  updateSendState();
}
async function sendMessage() {
  const role=currentRole,text=$('text').value.trim(),pics=attachments[role]||[];
  if(!role||!outboxReady||outbox.has(role)||sendingRoles.has(role)||(!text&&!pics.length))return;
  const request={from:'user',to:role,text,images:pics.map(x=>({data:x.data,name:x.name})),personalChat:true,clientRequestId:crypto.randomUUID()};
  sendingRoles.add(role);updateSendState();
  try { await outboxOp('put',request);outbox.set(role,request); }
  catch { sendingRoles.delete(role);if(currentRole===role)showNotice('无法保存待发送消息，未发送。请检查本地存储。',true);updateSendState();return; }
  // Only remove the submitted draft, preserving edits during the disk write and other Bots.
  const previous=drafts[role]||'';if(previous.trim()===text)saveDraft(role,'');
  attachments[role]=(attachments[role]||[]).filter(x=>!pics.includes(x));
  if(currentRole===role){$('text').value=drafts[role]||'';resizeText();renderAttachments();clearNotice();}
  sendingRoles.delete(role);await deliverOutbox(role);
}

/* ---------- info sheets ---------- */
function infoSheet(title, html) {
  $('sheet').innerHTML = `<header><b>${esc(title)}</b><button type="button" class="push iconBtn" data-sheet="close" aria-label="关闭">${ic('close', 18)}</button></header><div class="sheet">${html}</div>`;
  $('sheet').showModal();
}
function showFolder() {
  const b = getBot(currentRole); if (!b) return;
  const path = b.cwd || (b.sessionCount ? 'work/' + b.role : 'work/' + b.role);
  infoSheet('工作目录', `<div class="folderpath">${esc(path)}</div><p class="muted" style="color:#818188;font-size:13px">工作目录是工作的起点，不是安全沙箱。此处只读，修改会让 Bot 找不到原来的文件。</p><div style="margin-top:12px">${act('edit', '编辑 Bot', 'light', 'folder')}</div>`);
}
function showSessions() {
  const b = getBot(currentRole); if (!b) return;
  const file = b.sessionFile ? b.sessionFile.split(/[\\/]/).pop() : '尚未生成';
  infoSheet('历史会话', `<p>${esc(b.label || name(b.role))} · 累计 ${b.sessionCount || (b.sessionFile ? 1 : 0)} 个会话</p><p class="muted" style="color:#818188;font-size:13px">当前会话文件：${esc(file)}</p><p class="muted" style="color:#818188;font-size:13px">消息在当前对话里连续显示。记忆跨会话保留；同一 Bot 在不同会话中都能使用。Pi 负责保存原始对话。</p>`);
}

/* ---------- state + events ---------- */
function renderAll(forceScroll = false) {
  ensureCurrent(); paintDrawers(); renderContacts(); renderHeader(); renderSide(); renderStream(forceScroll || false); renderAttachments();
}
async function refreshState() {
  const r = await fetch('/api/state').catch(() => null);
  if (!r || !r.ok) { setLive(false); return; }
  const data = await r.json();
  S = { ...S, ...data };
  livePreviews.clear();for(const p of data.previews||[])livePreviews.set(p.role,p);
  stateReady = true;
  ensureCurrent();
  renderContacts(); renderHeader(); renderSide(); renderStream(false);
  if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  if (currentRole) {loadMemoryCount(currentRole);loadTimeline(currentRole);}
}
function setLive(ok) {
  connected = ok;
  $('liveStatus').textContent = ok ? '本地' : '重连中';
  $('liveStatus').classList.toggle('off', !ok);
}
function showToast(t) {
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<div class="k">${esc(t.kind || '需要你决定')}</div><div>${esc(t.title || '')}</div><div class="go">点击查看</div>`;
  el.onclick = () => { el.remove(); openTeam('todos'); };
  $('toasts').appendChild(el); setTimeout(() => el.remove(), 15000);
}
function listenToHub(es) {
  es.addEventListener('error', () => setLive(false));
  es.addEventListener('hello', () => {setLive(true);histories.clear();refreshState();});
  es.addEventListener('feed', e => {
    const it=JSON.parse(e.data); if(!S.feed.some(x=>x.seq===it.seq)) S.feed.push(it);
    keepEvent(it); renderContacts();
    if(roleEvent(it,currentRole)){renderWorkline();if(directChat(it,currentRole))renderStream(false);}
  });
  es.addEventListener('delta',e=>{
    const p=JSON.parse(e.data),old=livePreviews.get(p.role);
    if(p.done){if(old?.streamId===p.streamId)livePreviews.delete(p.role);}
    else if(old?.streamId!==p.streamId||p.n>old.n)livePreviews.set(p.role,p);
    if(p.role===currentRole)renderPreview();
  });
  es.addEventListener('feedUpdate', e => { const it=JSON.parse(e.data); keepEvent(it); if(roleEvent(it,currentRole))renderWorkline(); });
  es.addEventListener('goal', e => {const {role}=JSON.parse(e.data);if(role===currentRole||currentRole==='boss')loadMemoryCount(currentRole);});
  es.addEventListener('growth', e => { const {role}=JSON.parse(e.data);if(role===currentRole)loadMemoryCount(role); });
  es.addEventListener('memoryChanged', e => { const {role}=JSON.parse(e.data); if(role===currentRole)loadMemoryCount(role); });
  es.addEventListener('bots', e => {
    const previous=currentRole; S.bots = JSON.parse(e.data); ensureCurrent(); renderContacts(); renderHeader(); renderSide(); renderWorkline(); if(currentRole!==previous){renderStream(true);loadTimeline(currentRole);}
    if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('host', e => { S.host = !!JSON.parse(e.data).alive; renderContacts(); renderSide(); });
  es.addEventListener('team', e => { S.team = JSON.parse(e.data); renderSide();if(currentRole&&inspectorTab==='reflection')loadMemoryCount(currentRole); if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam(); });
  es.addEventListener('task', e => {
    const t = JSON.parse(e.data); S.tasks = [t, ...(S.tasks || []).filter(x => x.id !== t.id)]; renderSide();if((t.role===currentRole&&(t.automation?.impact==='reflection-proposal'||t.goalId))||(t.goalId&&currentRole==='boss'))loadMemoryCount(currentRole);
    if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('todo', e => {
    const t = JSON.parse(e.data); const old = S.todos.find(x => x.id === t.id);
    if (old) Object.assign(old, t); else { S.todos.push(t); showToast(t); }
    renderContacts(); renderSide(); if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('progress', e => { S.progress = JSON.parse(e.data); });
  es.addEventListener('reload', () => {histories.clear(); refreshState();});
}

// When SharedWorker is unavailable, release background streams rather than
// letting inactive tabs block navigation, state requests and message sends.
function foregroundStream() {
  let es;
  function sync() {
    if (document.hidden) { es?.close(); es = null; }
    else if (!es) { es = new EventSource('/api/stream'); listenToHub(es); }
  }
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => { document.removeEventListener('visibilitychange', sync); es?.close(); };
}
let unsubscribe;
function connect() {
  if (unsubscribe) return;
  let worker;
  try { worker = new SharedWorker('/web/stream.js'); }
  catch { unsubscribe = foregroundStream(); return; }
  const events = new EventTarget();
  listenToHub(events);
  worker.port.onmessage = ({ data: { type, data } }) => events.dispatchEvent(new MessageEvent(type, { data }));
  unsubscribe = () => {
    worker.onerror = null;
    worker.port.postMessage('leave');
    worker.port.close();
  };
  worker.onerror = () => { unsubscribe(); unsubscribe = foregroundStream(); };
}
window.addEventListener('pagehide', () => { unsubscribe?.(); unsubscribe = null; });
window.addEventListener('pageshow', e => { if (e.persisted) connect(); });

/* ---------- clicks ---------- */
document.addEventListener('click', e => {
  const goal=e.target.closest('[data-goal-action]');if(goal){goalAction(goal.dataset.goalAction);return;}
  const reflection=e.target.closest('[data-reflection-action]');if(reflection){reflectionAction(reflection.dataset.reflectionAction);return;}
  const target = e.target.closest('[data-act]');
  if (target) {
    const a = target.dataset.act, arg = target.dataset.arg || '';
    if(a==='panel'){openWork=!openWork;rosterOpen=false;localStorage.setItem('pi-bots-panel',openWork?'open':'closed');renderSide();renderHeader();if(openWork)loadMemoryCount(currentRole);}
    else if(a==='roster'){rosterOpen=!rosterOpen;openWork=false;renderSide();paintDrawers();}
    else if(a==='close-drawers'){rosterOpen=false;openWork=false;renderSide();paintDrawers();}
    else if(a==='older')loadTimeline(currentRole,timelineMode,true);
    else if(a==='history-retry')loadTimeline(currentRole);
    else if(a==='inspector-edit'){inspectorEditor();}
    else if(a==='inspector'){inspectorTab=INSPECTOR_TABS[arg]?arg:'overview';renderSide();loadMemoryCount(currentRole,inspectorTab);}
    else if (a === 'new') { if ($('createDialog').open) return; openCreate(); }
    else if (a === 'memory') { window.openMemory?.(currentRole,arg); }
    else if (a === 'edit') { openConfig(arg || 'person'); }
    else if (a === 'folder') { showFolder(); }
    else if (a === 'sessions') { showSessions(); }
    else if (a === 'team') { window.openTeam?.(arg || 'todos'); }
    return;
  }
  const roleBtn = e.target.closest('#contacts [data-role]');
  if (roleBtn) { selectBot(roleBtn.dataset.role, true); return; }
  if (e.target.closest('#spaceBtn')) { window.openTeam?.('overview'); return; }
  if (e.target.closest('#newBtn')) { openCreate(); return; }
  if (e.target.closest('#attachBtn')) { $('filePicker').click(); return; }
  if (e.target.closest('[data-retry-send]')) { deliverOutbox(currentRole); return; }
  if (e.target.closest('#sendBtn')) { sendMessage(); return; }
  const remove = e.target.closest('[data-remove-image]');
  if (remove) { (attachments[currentRole] || []).splice(Number(remove.dataset.removeImage), 1); renderAttachments(); return; }
  const colorBtn = e.target.closest('[data-create-color]');
  if (colorBtn) { setup.color = Number(colorBtn.dataset.createColor); renderCreateChoices(); return; }
  const shapeBtn = e.target.closest('[data-create-shape]');
  if (shapeBtn) { setup.shape = Number(shapeBtn.dataset.createShape); renderCreateChoices(); return; }
  const ctab = e.target.closest('[data-config-tab]');
  if (ctab && ED) { if(ED.saving)return;collectConfig(); ED.tab = ctab.dataset.configTab; paintConfig(); return; }
  const configBtn = e.target.closest('[data-config]');
  if (configBtn) {
    if (configBtn.dataset.config === 'close') $('config').close();
    else if(configBtn.dataset.config==='save')saveConfig(e);
    else if (configBtn.dataset.config === 'remove') deleteCurrentEdited();
    return;
  }
  const editColor = e.target.closest('[data-edit-color]');
  if (editColor && ED) { collectConfig(); ED.color = editColor.dataset.editColor; paintConfig(); return; }
  const editShape = e.target.closest('[data-edit-shape]');
  if (editShape && ED) { collectConfig(); ED.shape = Number(editShape.dataset.editShape); paintConfig(); return; }
  const mode = e.target.closest('[data-edit-mode]');
  if (mode && ED) {
    collectConfig(); const [kind, choice] = mode.dataset.editMode.split(':');
    if (choice === 'default') ED[kind] = null;
    else ED[kind] = kind === 'tools' ? [...new Set((getBot(ED.role)?.activeTools?.map(t=>t.name)||BASIC_TOOLS).filter(n=>!FIXED_TOOLS.includes(n)))] : (CAT.skills || []).map(x => x.name);
    paintConfig(); return;
  }
  if (e.target.closest('[data-config-memory]')) { $('config').close(); window.openMemory?.(ED?.role || currentRole); return; }
  const sheetBtn = e.target.closest('[data-sheet]');
  if (sheetBtn) $('sheet').close();
});
$('quick').onsubmit = async e => {
  e.preventDefault();
  const label = $('newname').value.trim();
  if (!label) { $('createError').textContent = '请先给 Bot 起个名字'; $('newname').focus(); return; }
  if (botList().some(b => (b.label || '').trim().toLowerCase() === label.toLowerCase())) { $('createError').textContent = '已经有同名的 Bot，换一个名字试试'; return; }
  const submit = $('createSubmit'); submit.disabled = true; $('createError').textContent = '';
  const body = { name: uniqueBotName(label), label, color: COLORS[setup.color], shape: setup.shape, note: '个人助理', goal: '', model: '', tools: null, skills: [], prompt: DEFAULT_PROMPT };
  const r = await post('/api/bot/create', body);
  submit.disabled = false;
  if (!r.ok) { $('createError').textContent = r.error || '创建失败'; return; }
  $('createDialog').close();
  await refreshState(); currentRole = r.name; localStorage.setItem('pi-bots-role', currentRole);
  openWork = true; localStorage.setItem('pi-bots-panel', 'open');
  renderAll(true); loadMemoryCount(currentRole); loadTimeline(currentRole);
  if (!r.opened) showNotice(`<span>已创建 ${esc(label)}。${esc(r.error || 'Pi 窗口连接后会自动打开会话。')}</span>`);
  $('text').focus();
};
$('cancelCreate').onclick = $('cancelCreate2').onclick = () => $('createDialog').close();
$('newname').oninput = () => { $('createError').textContent = ''; };
$('query').oninput = e => { query = e.target.value; renderContacts(); };
$('text').oninput = e => { saveDraft(currentRole,e.target.value); resizeText(); updateSendState(); };
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); } };
$('text').onpaste = e => { const files = [...(e.clipboardData?.files || [])].filter(f => /^image\//.test(f.type)); if (files.length) { e.preventDefault(); addImageFiles(files); } };
$('filePicker').onchange = e => { addImageFiles([...e.target.files]); e.target.value = ''; };
$('messages').addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(x => x.kind === 'file')) { e.preventDefault(); $('messages').classList.add('drop'); } });
$('messages').addEventListener('dragleave', e => { if (!$('messages').contains(e.relatedTarget)) $('messages').classList.remove('drop'); });
$('messages').addEventListener('drop', e => { e.preventDefault(); $('messages').classList.remove('drop'); addImageFiles([...e.dataTransfer.files]); });
$('lightbox').onclick = () => $('lightbox').classList.remove('show');
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('sheet').open) $('sheet').close();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); $('query').focus(); }
});
window.addEventListener('memory-changed', e => { const role = e.detail?.role || currentRole; loadMemoryCount(role); });
window.PB = { state: () => S, current: () => currentRole, name, getBot, refreshState, openMemory: role => window.openMemory?.(role), renderSide };
window.refreshState = refreshState;
window.renderSide = renderSide;

// boot
$('newBtn').innerHTML = ic('new', 20); $('findIcon').innerHTML = ic('find', 16);
$('openRoster').innerHTML=ic('panel',19); window.addEventListener('resize',paintDrawers);
$('openPanel').innerHTML = ic('panel', 19); $('attachBtn').innerHTML = ic('new', 16); $('sendBtn').innerHTML = ic('send', 17);
$('memoryFindIcon').innerHTML = ic('find', 16);
renderAll(false);
refreshState().then(() => { renderAll(true); connect(); });
setTimeout(() => { if (!stateReady || !connected) setLive(false); }, 3000);
