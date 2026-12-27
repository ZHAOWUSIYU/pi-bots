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
const FIXED_TOOLS = ['bot_state', 'remember_private', 'task_progress', 'project_room', 'send_to_bot', 'tell_user', 'wait_reply', 'ask_human'];
const BASIC_TOOLS = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'];
const DEFAULT_PROMPT = '你是一位可靠、细心的私人助理。用中文自然沟通，先理解我的目标再开始工作。需要外部发送、删除文件或修改权限时先征求我的确认。从工作中积累可复用的经验。';

let S = { personalMemory: 0, bots: [], feed: [], todos: [], tasks: [], team: { projects: [], schedules: [] }, host: false, progress: {} };
let currentRole = localStorage.getItem('pi-bots-role') || '';
let openWork = localStorage.getItem('pi-bots-panel') !== 'closed';
let query = '', connected = false, sending = false;
let drafts = {}, attachments = {}, memoryCounts = {}, toastItems = [], stateReady = false;
let CAT = null, ED = null, setup = null;

async function post(url, body) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return await r.json();
  } catch (e) { return { ok: false, error: '无法连接 Pi Bots：' + (e.message || '网络错误') }; }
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
function face(b, w = 40) {
  if (typeof b === 'string') b = getBot(b) || { role: b, color: '#8a8f99' };
  const color = b?.color || '#8a8f99';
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
  const items = S.feed.filter(it => !it.taskId && (
    (it.kind === 'msg' && it.from === 'user' && it.to === role) ||
    (it.kind === 'msg' && it.from === role && it.to === 'user') ||
    (it.kind === 'say' && it.from === role)));
  const out = [];
  let started = false, hasFinal = false, lastSay = null;
  const flush = () => {
    if (started && !hasFinal && lastSay) out.push(lastSay);
    started = false; hasFinal = false; lastSay = null;
  };
  for (const it of items) {
    if (it.kind === 'msg' && it.from === 'user') {
      flush(); started = true;
      out.push({ key: it.id || 'f' + it.seq, seq: it.seq, at: it.at, from: 'user', text: it.text || '', images: it.images || [] });
    } else if (it.kind === 'msg' && it.from === role) {
      started = true; hasFinal = true;
      out.push({ key: it.id || 'f' + it.seq, seq: it.seq, at: it.at, from: role, text: it.text || it.title || '', images: it.images || [] });
    } else if (it.kind === 'say') {
      started = true;
      lastSay = { key: 's' + it.seq, seq: it.seq, at: it.at, from: role, text: it.text || '', images: [] };
      // Keep ordering: this is committed only if its turn has no richer final reply.
    }
  }
  flush();
  return out;
}
function previewText(text) { return String(text || '').replace(/```[\s\S]*?```/g, '代码').replace(/[#>*_`|~-]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function statusText(b) {
  if (!b?.alive) return b?.opening ? '正在打开' : '未打开';
  return ({ idle: '在线', working: '思考中', tool: '执行中', waiting: '等回复' })[b.state] || '在线';
}
function modelText(b) {
  const m = b?.model || b?.runtimeModel || '';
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
    const msgs = conversation(b.role);
    const last = msgs.at(-1)?.text || '';
    return (b.label + ' ' + b.role + ' ' + last).toLowerCase().includes(q);
  });
  html += list.map(b => {
    const msgs = conversation(b.role);
    const last = msgs.at(-1);
    const preview = last ? previewText(last.text) || (last.images.length ? '图片' : '') : '还没有消息';
    const cls = b.role === currentRole ? ' sel' : '';
    return `<button class="who${cls}" data-role="${esc(b.role)}" title="${esc(b.label || b.role)} · ${esc(b.note || '')} · ${esc(statusText(b))}">
      ${face(b)}<div><div class="line"><b class="cut">${esc(b.label || name(b.role))}</b><time class="push">${last ? esc(shortWhen(last.at)) : ''}</time></div><small class="cut">${esc(preview)}</small></div></button>`;
  }).join('');
  if (!list.length) html += `<div class="emptyList">${q ? '没有匹配的会话' : '还没有 Bot，点击右上角 ＋ 新建。'}</div>`;
  $('contacts').innerHTML = html;
  const pending = S.todos.filter(t => !t.done).length;
  $('spaceBadge').hidden = !pending; $('spaceBadge').textContent = pending;
}
function selectBot(role, focus = false) {
  if (role === currentRole) { if (focus) $('text').focus(); return; }
  if (currentRole) drafts[currentRole] = $('text').value;
  currentRole = role;
  localStorage.setItem('pi-bots-role', role);
  $('query').value = ''; query = '';
  $('text').value = drafts[currentRole] || '';
  clearNotice(); renderAll(true);
  if (focus) $('text').focus();
  loadMemoryCount(role);
}

/* ---------- chat ---------- */
function clearNotice() { $('memoryNotice').hidden = true; $('memoryNotice').className = 'notice'; }
function showNotice(html, isError = false) {
  const el = $('memoryNotice'); el.className = 'notice' + (isError ? ' err' : '');
  el.innerHTML = html; el.hidden = false;
}
function renderHeader() {
  const b = getBot(currentRole);
  if (!b) {
    $('name').innerHTML = '<b class="cut">Pi Bots</b>'; $('name').disabled = true; $('openPanel').hidden = true;
    $('text').placeholder = '先新建一个 Bot'; $('text').disabled = true; $('sendBtn').disabled = true;
    return;
  }
  $('name').disabled = false;
  $('name').innerHTML = `${face(b, 25)}<b class="cut">${esc(b.label || name(b.role))}</b>`;
  $('openPanel').hidden = openWork; $('openPanel').innerHTML = ic('panel', 19); $('openPanel').setAttribute('aria-expanded', String(openWork));
  $('text').disabled = false;
  $('text').placeholder = `给 ${b.label || name(b.role)} 发送消息`;
  if (document.activeElement !== $('text')) $('text').value = drafts[currentRole] || '';
  resizeText(); updateSendState();
}
function renderStream(forceStick = false) {
  const b = getBot(currentRole);
  const box = $('messages');
  const stick = forceStick || box.scrollHeight - box.scrollTop - box.clientHeight < 170;
  if (!b) {
    $('stream').innerHTML = `<div class="empty">${ic('person', 40)}<strong>还没有可聊天的 Bot</strong><span>先建一个头像和名字，直接开始聊天。</span>${act('new', '＋ 新建 Bot', 'emptyAction')}</div>`;
    $('composer').hidden = true; return;
  }
  $('composer').hidden = false;
  const msgs = conversation(b.role);
  if (!msgs.length) {
    $('stream').innerHTML = `<div class="empty">${face(b, 56)}<strong>${esc(b.label || name(b.role))}</strong><span>发一条消息，开始合作。</span></div>`;
  } else {
    let lastAt = 0, html = '';
    for (const m of msgs) {
      if (!lastAt || !sameDay(lastAt, m.at) || m.at - lastAt > 30 * 60_000) {
        html += `<div class="date">${esc(dateLabel(m.at))}</div>`;
        lastAt = m.at;
      }
      if (m.from === 'user') {
        html += `<div class="msg user">${esc(m.text)}${renderImages(m.images)}</div>`;
      } else {
        const body = m.text ? renderMD(m.text) : '';
        html += `<div class="msg bot">${body ? `<div class="md">${body}</div>` : ''}${renderImages(m.images)}</div>`;
      }
    }
    $('stream').innerHTML = html;
    hydrate($('stream'));
  }
  if (stick) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
}

/* ---------- personal space ---------- */
function renderSide() {
  const b = getBot(currentRole);
  const toggle = $('openPanel');
  if (b) { toggle.hidden = openWork; toggle.innerHTML = ic('panel', 19); toggle.setAttribute('aria-expanded', String(openWork)); }
  if (!b || !openWork) { $('work').hidden = true; return; }
  $('work').hidden = false;
  const r = b.role;
  const memory = memoryCounts[r] ?? '…';
  const skills = b.skills === null ? '全部' : (b.skills?.length ?? 0);
  const tools = b.tools === null ? '全部' : (b.tools?.length ?? 0);
  const routines = (S.team?.schedules || []).filter(x => x.role === r).length;
  const sessions = b.sessionCount || (b.sessionFile ? 1 : 0);
  const stateCls = !b.alive ? 'offline' : b.state && b.state !== 'idle' ? 'working' : '';
  const jump = (key, label, count, action = 'edit', arg = key) => act(action, `${ic(key, 18)}${label}<small class="push cut">${esc(count)}</small>${ic('next', 14)}`, 'goto', arg);
  $('work').innerHTML = `<header><b>个人空间</b>${act('edit', ic('edit', 17), 'push iconBtn', 'person')}${act('panel', ic('fold', 17), 'iconBtn')}</header>
    <div class="scroll"><div class="identity"><span class="portrait ${stateCls}" title="${esc(statusText(b))}">${face(b, 78)}</span><h2>${esc(b.label || name(r))}</h2><p>${esc(b.note || '个人助理')}</p></div>
    <div class="details"><div class="block">
      ${act('edit', `<small>模型</small><strong>${esc(modelText(b))}<em>${esc(statusText(b))}</em></strong>`, 'kv', 'model')}
      ${act('edit', `<small>长期目标</small><span>${esc(b.goal || '＋ 添加长期目标')}</span>`, 'kv', 'goal')}
    </div><div class="block">
      ${jump('brain', '记忆', memory, 'memory')}
      ${jump('skills', '技能', skills)}
      ${jump('tools', '工具与权限', tools)}
    </div><div class="block">
      ${jump('folder', '工作目录', 'work/' + r, 'folder')}
      ${jump('clock', '例行任务', routines, 'team', 'schedules')}
      ${jump('history', '历史会话', sessions, 'sessions')}
    </div></div></div><footer>${S.host ? '本地优先 · 记忆与设置已保存' : 'Pi 窗口尚未连接'}</footer>`;
}
async function loadMemoryCount(role) {
  if (!role) return;
  const r = await post('/api/memory', { role, action: 'list' });
  if (r.ok) {
    memoryCounts[role] = r.rows.filter(x => x.scope !== 'shared').length;
    if (role === currentRole) renderSide();
  }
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
const EDIT_TABS = { person: '基本资料', goal: '目标与准则', model: '模型与思考', skills: '技能', tools: '工具与权限', brain: '记忆与复盘', folder: '工作环境' };
async function openConfig(start = 'person', nameOverride = '') {
  const role = nameOverride || currentRole;
  if (!role) return;
  const [defRes, cat] = await Promise.all([
    fetch('/api/def?name=' + encodeURIComponent(role)).then(r => r.json()).catch(() => ({})),
    fetch('/api/catalog').then(r => r.json()).catch(() => ({ tools: [], skills: [], models: [] }))
  ]);
  const def = defRes.def || {};
  CAT = cat || { tools: [], skills: [], models: [] };
  const b = getBot(role) || {};
  ED = { role, fresh: false, name: role, label: def.label || name(role), note: def.note || '', goal: def.goal || '',
    model: def.model || '', prompt: def.prompt || '', color: def.color || b.color || COLORS[0],
    shape: /^[0-4]$/.test(String(def.shape ?? '')) ? Number(def.shape) : shapeOf(b),
    tools: Array.isArray(def.tools) ? [...def.tools] : null,
    skills: Array.isArray(def.skills) ? [...def.skills] : null,
    tab: EDIT_TABS[start] ? start : 'person', q: '' };
  $('config').innerHTML = `<form id="botform" novalidate><header><b>编辑 Bot</b><button type="button" class="push iconBtn" data-config="close" aria-label="关闭">${ic('close', 18)}</button></header>
    <div id="columns"><div id="sections"></div><section id="configarea"></section></div>
    <footer><small>保存后从下一轮开始生效</small><span class="push"></span><button type="button" class="removeBtn" data-config="remove">删除</button><button type="button" data-config="close">取消</button><button type="submit" class="black">保存修改</button></footer></form>`;
  paintConfig();
  $('config').showModal();
  $('botform').onsubmit = saveConfig;
  $('configarea').oninput = onConfigInput;
  $('configarea').onchange = onConfigChange;
  setTimeout(() => { if (ED.tab === 'person') $('f-label')?.focus(); }, 30);
}
function paintConfig() {
  const e = ED;
  $('sections').innerHTML = `<div id="mini">${face({ color: e.color, shape: e.shape }, 37)}<div class="cut"><b>${esc(e.label || name(e.role))}</b><small class="cut">${esc(e.note || '个人助理')}</small></div></div>` +
    Object.entries(EDIT_TABS).map(([k, label]) => `<button type="button" class="nav ${e.tab === k ? 'active' : ''}" data-config-tab="${k}">${ic(k === 'person' ? 'person' : k, 17)}${label}</button>`).join('');
  const head = (a, b) => `<h2>${a}</h2><p class="desc">${b}</p>`;
  const field = (key, label, placeholder = '', rows = 0, hint = '') => {
    const spec = `id="f-${key}" data-edit="${key}" placeholder="${esc(placeholder)}"`;
    return `<label class="field">${label}${rows ? `<textarea ${spec} rows="${rows}" maxlength="8000">${esc(e[key])}</textarea>` : `<input ${spec} maxlength="${key === 'color' ? 20 : 100}" value="${esc(e[key])}">`}${hint ? `<small>${hint}</small>` : ''}</label>`;
  };
  let html = '';
  if (e.tab === 'person') {
    html = `<div class="appearance">${face({ color: e.color, shape: e.shape }, 72)}</div>
      <div class="swatchRow">${[...new Set([...COLORS, e.color].filter(Boolean))].map(c => `<button type="button" data-edit-color="${esc(c)}" class="${e.color === c ? 'chosen' : ''}" aria-label="头像颜色 ${esc(c)}"><span style="background:${esc(c)}"></span></button>`).join('')}</div>
      <div class="swatchRow">${[0,1,2,3,4].map(i => `<button type="button" data-edit-shape="${i}" class="${e.shape === i ? 'chosen' : ''}" aria-label="头像形状 ${i + 1}">${face({ color: e.color, shape: i }, 27)}</button>`).join('')}</div>
      <div class="cols">${field('label', '名称 *', '例如 Atlas')}${field('note', '职位', '例如 私人主管')}</div>
      <div class="summary">${ic('model', 20)}<span><strong>${esc(modelText(getBot(e.role)))} · ${e.tools === null ? '默认工具' : e.tools.length + ' 项工具'} · ${e.skills === null ? '全部技能' : e.skills.length + ' 项技能'}</strong><small>Bot 标识：${esc(e.role)} · 不会随名称改变</small></span></div>`;
  } else if (e.tab === 'goal') {
    html = head('目标与准则', '长期目标说明它持续负责什么，不会自动启动任务。职责与行为准则会作为它的工作指令。') +
      field('goal', '长期目标', '例如：持续帮我整理项目进展，减少重复跟进。', 3) +
      field('prompt', '职责与行为准则 · 系统提示词', '负责什么、怎么做、交付什么？', 10, '可用占位：{label} 显示名 · {role} 标识 · {hub} 工作目录 · {dvSkills} 技能目录') +
      `<div class="explain">修改只影响后续对话，不会重写过去的会话。</div>`;
  } else if (e.tab === 'model') {
    const models = [...new Set([...(CAT.models || []), ...(e.model ? [e.model] : [])])];
    const b = getBot(e.role);
    html = head('模型与思考', '单独指定这个 Bot 使用的模型，也可以跟随 Pi 当前配置。') +
      `<label class="field">模型<select id="f-model" data-edit="model"><option value="">跟随 Pi 当前的${CAT.current ? '（' + esc(CAT.current.split('/').pop()) + '）' : ''}</option>${models.map(m => `<option value="${esc(m)}" ${m === e.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>` +
      `<div class="explain"><b>当前运行模型</b><p>${esc(b?.runtimeModel || '会话未在线')}</p>下一步开始生效。思考强度由 Pi 的设置控制，这里不单独覆盖。</div>`;
  } else if (e.tab === 'skills' || e.tab === 'tools') {
    const kind = e.tab, isTools = kind === 'tools';
    const value = e[kind], custom = value !== null;
    html = head(EDIT_TABS[kind], isTools ? '选择它实际可用的工具。通讯与记忆基础工具始终可用；工具可见不代表拥有本机全部权限。' : '选择它擅长的工作方法。技能不会额外授予工具权限。');
    html += `<div class="seg"><button type="button" data-edit-mode="${kind}:default" class="${!custom ? 'on' : ''}">${isTools ? '跟 Pi 默认一样' : 'Pi 加载的全部'}</button><button type="button" data-edit-mode="${kind}:custom" class="${custom ? 'on' : ''}">自己选</button></div>`;
    if (isTools) html += `<div class="fieldgrid">${FIXED_TOOLS.map(n => `<label class="catalogItem" style="opacity:.65"><input type="checkbox" checked disabled><span><code>${esc(n)}</code><small>Bot 固定具备</small></span></label>`).join('')}</div><h3 style="font-size:13px;color:#777;margin:14px 0 3px">可选工具</h3>`;
    const list = isTools ? (CAT.tools || []).filter(t => !FIXED_TOOLS.includes(t.name)) : (CAT.skills || []);
    html += `<div class="fieldgrid">${list.length ? list.map(x => {
      const on = custom ? (value || []).includes(x.name) : true;
      return `<label class="catalogItem" style="${!custom ? 'opacity:.5' : ''}"><input type="checkbox" ${on ? 'checked' : ''} ${!custom ? 'disabled' : ''} data-edit-pick="${kind}" value="${esc(x.name)}"><span><code>${esc(x.name.replace(/^mcp__.*?__/, ''))}</code><small>${esc(String(x.description || '').split(/(?<=[.。])\s|\n/)[0])}</small></span></label>`;
    }).join('') : `<small>${isTools ? 'Pi 尚未上报可用工具' : '没有找到可用技能'}</small>`}</div>`;
    if (isTools && !custom) html += `<div class="explain">当前不限制工具，新安装的工具也会默认可用。切换到“自己选”可按职责勾选。</div>`;
  } else if (e.tab === 'brain') {
    const b = getBot(e.role);
    html = head('记忆与复盘', '这个 Bot 记住的偏好、规则和工作经验会随会话保留，并默认只供它自己使用。') +
      `<div class="summary">${ic('brain', 20)}<span><strong>${memoryCounts[e.role] ?? '…'} 条私人记忆与经验</strong><small>称呼和时区可单独确认为共享信息</small></span><button type="button" data-config-memory>打开记忆</button></div>` +
      `<div class="explain"><b>如何积累</b><p>在聊天里告诉它“记住：……”或“记住经验：……”；它也可以通过 remember_private 保存经验证的工作方法。修改和忘记可在「记忆」浮窗里完成。</p></div>` +
      `<div class="explain"><b>共享范围</b><p>不同 Bot 的私人记忆互相隔离。只有你在记忆浮窗里明确确认的称呼和时区会供所有 Bot 使用。</p></div>`;
  } else if (e.tab === 'folder') {
    const b = getBot(e.role), path = b?.cwd || `work/${e.role}`;
    html = head('工作环境', '每个 Bot 默认使用自己的工作目录。工作目录是起点，不是安全沙箱。') +
      `<div class="field"><label>工作目录</label><div class="folderpath">${esc(path)}</div><small>由 Hub 按 Bot 标识分配，当前界面只读。</small></div>` +
      `<div class="explain"><b>工作目录不是安全沙箱</b><p>这里的路径定义工作的起始位置，不限制工具访问其他目录。记忆文件由 Pi Bots 单独保存，不写入这个目录。</p></div>`;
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
  e.preventDefault(); collectConfig(); const d = ED;
  d.label = d.label.trim(); d.note = d.note.trim(); d.goal = d.goal.trim(); d.model = d.model.trim(); d.prompt = d.prompt.trim();
  if (!d.label) { d.tab = 'person'; paintConfig(); showConfigError('请填写名称'); setTimeout(() => $('f-label')?.focus(), 20); return; }
  if (!d.prompt) { d.tab = 'goal'; paintConfig(); showConfigError('请填写职责与行为准则'); setTimeout(() => $('f-prompt')?.focus(), 20); return; }
  const payload = { name: d.role, label: d.label, color: d.color, shape: d.shape, note: d.note, goal: d.goal, model: d.model, prompt: d.prompt, tools: d.tools, skills: d.skills };
  const r = await post('/api/bot/update', payload);
  if (!r.ok) { showConfigError(r.error || '没有保存成功'); return; }
  $('config').close(); ED = null;
  await refreshState(); renderAll(false); loadMemoryCount(currentRole);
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
function updateSendState() { const role = currentRole; $('sendBtn').disabled = !role || sending || (!($('text').value || '').trim() && !(attachments[role]?.length)); }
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
async function sendMessage() {
  const role = currentRole, text = $('text').value.trim(), pics = attachments[role] || [];
  if (!role || (!text && !pics.length) || sending) return;
  clearNotice();
  const previousText = text, previousPics = [...pics];
  sending = true; $('text').value = ''; drafts[role] = ''; attachments[role] = [];
  resizeText(); renderAttachments();
  const r = await post('/api/send', { from: 'user', to: role, text, images: previousPics.map(x => ({ data: x.data, name: x.name })), personalChat: true });
  sending = false;
  if (r.memory) { if (typeof botMemoryResult === 'function') botMemoryResult(role, r); }
  else if (!r.ok) {
    if (currentRole === role && !$('text').value) { $('text').value = previousText; drafts[role] = previousText; attachments[role] = previousPics; resizeText(); renderAttachments(); }
    showNotice(esc(r.error || '没有发送成功'), true);
  } else if (r.held) showNotice(`<span>${esc(name(role))} 尚未在线，消息会在它上线后收到。</span>`);
  else clearNotice();
  updateSendState();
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
  ensureCurrent(); renderContacts(); renderHeader(); renderSide(); renderStream(forceScroll || false); renderAttachments();
}
async function refreshState() {
  const r = await fetch('/api/state').catch(() => null);
  if (!r || !r.ok) { setLive(false); return; }
  const data = await r.json();
  S = { ...S, ...data };
  stateReady = true;
  ensureCurrent();
  renderContacts(); renderHeader(); renderSide(); renderStream(false);
  if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  if (currentRole) loadMemoryCount(currentRole);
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
  es.addEventListener('hello', () => { setLive(true); refreshState(); });
  es.addEventListener('feed', e => {
    const it = JSON.parse(e.data); if (it.seq && S.feed.some(x => x.seq === it.seq)) return; S.feed.push(it);
    if (it.kind !== 'msg' && it.kind !== 'say') return;
    if (it.to === currentRole || it.from === currentRole) {
      renderContacts(); if (currentRole) renderStream(false);
    } else renderContacts();
  });
  es.addEventListener('feedUpdate', e => { const it = JSON.parse(e.data); const i = S.feed.findIndex(x => x.gid === it.gid); if (i >= 0) S.feed[i] = it; });
  es.addEventListener('bots', e => {
    S.bots = JSON.parse(e.data); ensureCurrent(); renderContacts(); renderHeader(); renderSide(); renderStream(false);
    if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('host', e => { S.host = !!JSON.parse(e.data).alive; renderContacts(); renderSide(); });
  es.addEventListener('team', e => { S.team = JSON.parse(e.data); renderSide(); if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam(); });
  es.addEventListener('task', e => {
    const t = JSON.parse(e.data); S.tasks = [t, ...(S.tasks || []).filter(x => x.id !== t.id)];
    if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('todo', e => {
    const t = JSON.parse(e.data); const old = S.todos.find(x => x.id === t.id);
    if (old) Object.assign(old, t); else { S.todos.push(t); showToast(t); }
    renderContacts(); if ($('teamDialog').open && typeof renderTeam === 'function') renderTeam();
  });
  es.addEventListener('progress', e => { S.progress = JSON.parse(e.data); });
  es.addEventListener('reload', refreshState);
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
  const target = e.target.closest('[data-act]');
  if (target) {
    const a = target.dataset.act, arg = target.dataset.arg || '';
    if (a === 'panel') { openWork = !openWork; localStorage.setItem('pi-bots-panel', openWork ? 'open' : 'closed'); renderSide(); renderHeader(); }
    else if (a === 'new') { if ($('createDialog').open) return; openCreate(); }
    else if (a === 'memory') { window.openMemory?.(currentRole); }
    else if (a === 'edit') { openConfig(arg || 'person'); }
    else if (a === 'folder') { showFolder(); }
    else if (a === 'sessions') { showSessions(); }
    else if (a === 'team') { window.openTeam?.(arg || 'todos'); }
    return;
  }
  const roleBtn = e.target.closest('#contacts [data-role]');
  if (roleBtn) { selectBot(roleBtn.dataset.role, true); return; }
  if (e.target.closest('#spaceBtn')) { window.openTeam?.('todos'); return; }
  if (e.target.closest('#newBtn')) { openCreate(); return; }
  if (e.target.closest('#attachBtn')) { $('filePicker').click(); return; }
  if (e.target.closest('#sendBtn')) { sendMessage(); return; }
  const remove = e.target.closest('[data-remove-image]');
  if (remove) { (attachments[currentRole] || []).splice(Number(remove.dataset.removeImage), 1); renderAttachments(); return; }
  const colorBtn = e.target.closest('[data-create-color]');
  if (colorBtn) { setup.color = Number(colorBtn.dataset.createColor); renderCreateChoices(); return; }
  const shapeBtn = e.target.closest('[data-create-shape]');
  if (shapeBtn) { setup.shape = Number(shapeBtn.dataset.createShape); renderCreateChoices(); return; }
  const ctab = e.target.closest('[data-config-tab]');
  if (ctab && ED) { collectConfig(); ED.tab = ctab.dataset.configTab; paintConfig(); return; }
  const configBtn = e.target.closest('[data-config]');
  if (configBtn) {
    if (configBtn.dataset.config === 'close') $('config').close();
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
    else ED[kind] = kind === 'tools' ? [...BASIC_TOOLS] : (CAT.skills || []).map(x => x.name);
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
  renderAll(true); loadMemoryCount(currentRole);
  if (!r.opened) showNotice(`<span>已创建 ${esc(label)}。${esc(r.error || 'Pi 窗口连接后会自动打开会话。')}</span>`);
  $('text').focus();
};
$('cancelCreate').onclick = $('cancelCreate2').onclick = () => $('createDialog').close();
$('newname').oninput = () => { $('createError').textContent = ''; };
$('query').oninput = e => { query = e.target.value; renderContacts(); };
$('text').oninput = e => { drafts[currentRole] = e.target.value; resizeText(); updateSendState(); };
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
$('openPanel').innerHTML = ic('panel', 19); $('attachBtn').innerHTML = ic('new', 16); $('sendBtn').innerHTML = ic('send', 17);
$('memoryFindIcon').innerHTML = ic('find', 16);
renderAll(false);
refreshState().then(() => { renderAll(true); connect(); });
setTimeout(() => { if (!stateReady || !connected) setLive(false); }, 3000);
