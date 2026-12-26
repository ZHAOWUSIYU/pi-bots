// The page of bot-hub: everything comes from the pi sessions through the hub.
const $ = id => document.getElementById(id);
const COLORS = ["#3a9e8f", "#4a7bea", "#d98b3a", "#c25a8a", "#6b8f3a", "#3a8ab0"];
let S = { bots: [], feed: [], todos: [], progress: {} }, filter = "all", selId = null, colorOf = {};
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function color(role) {
  const own = S.bots.find(b => b.role === role)?.color; if (own) return own;
  if (role === "boss") return "var(--boss)";
  if (role === "user") return "#8a8f99";
  if (!colorOf[role]) colorOf[role] = COLORS[Object.keys(colorOf).length % COLORS.length];
  return colorOf[role];
}
const name = role => role === "user" ? "你" : S.bots.find(b => b.role === role)?.label || (role === "boss" ? "监管" : String(role || "?").toUpperCase());
const initial = role => { const n = name(role); return /^[\u4e00-\u9fff]/.test(n) ? n[0] : (n.replace(/^[a-z]+-/i, "") || n).toUpperCase().slice(0, 2); };
function hm(t) { const d = new Date(t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
const STATE = { idle: ["空闲", ""], working: ["思考中", "on"], tool: ["执行中", "on"], waiting: ["等回复", "wait"] };
const order = bs => [...bs].filter(b => !b.removed).sort((a, b) => (a.role === "boss" ? -1 : b.role === "boss" ? 1 : a.role.localeCompare(b.role)));

/* ---------- left: bots ---------- */
function drawBots() {
  const bs = order(S.bots);
  const gone = S.bots.filter(b => b.removed);
  const hostNote = S.host === false ? `<div class="hostoff">pi 里还没打开 Pi Bots：在 pi 输入 <code>/bot on</code>，bot 的会话才会开起来</div>` : "";
  if (!bs.length) { $("bots").innerHTML = hostNote + `<div class="empty-bots">还没有 bot。点上面的 <b>+ 添加</b></div>` + goneHTML(gone); return; }
  $("bots").innerHTML = hostNote + bs.map(b => {
    const [st, mode] = b.waiting ? STATE.waiting : (STATE[b.state] || [b.state, ""]);
    const sub = b.note || (b.role === "boss" ? "派活 · 验收" : "成员");
    const status = b.alive ? `<span class="dot ${mode}"></span>${st}${b.state === "tool" && b.detail ? ` · ${esc(b.detail)}` : ""}`
      : b.opening ? `<span class="dot on"></span>正在打开会话`
      : `<span class="dot"></span><span class="off">会话没开</span>${b.defined && S.host ? ` <a class="lnk" onclick="event.stopPropagation();openBot('${b.role}')">打开</a>` : ""}`;
    return `<div class="bc ${filter === b.role ? 'sel' : ''}" onclick="setFilter('${filter === b.role ? 'all' : b.role}')">
      <div class="av" style="background:${color(b.role)}">${esc(initial(b.role))}</div>
      <div style="min-width:0;flex:1"><div class="n">${esc(name(b.role))}</div><div class="m">${esc(sub)}</div><div class="s">${status}${b.activeTools ? `<a class="lnk tools" onclick="event.stopPropagation();showTools('${b.role}')" title="看它此刻开着的工具">${b.activeTools.length} 工具</a>` : ""}</div></div>
      ${b.defined ? `<button class="gear" title="设置：提示词、工具、skills、模型" onclick="event.stopPropagation();editBot('${b.role}')">设置</button>` : ""}</div>`;
  }).join("") + goneHTML(gone);
}
// the tools a bot really has on right now, as its session reports them
window.showTools = role => {
  const b = S.bots.find(x => x.role === role); if (!b?.activeTools) return;
  const grp = t => /^mcp__/.test(t.name) ? "MCP · " + t.name.split("__")[1] : ["send_to_bot", "tell_user", "wait_reply", "ask_human"].includes(t.name) ? "说话" : ["run_gate", "create_bot", "update_bot", "remove_bot", "list_bots"].includes(t.name) ? "团队" : t.source === "builtin" ? "基本" : "扩展";
  const groups = [...new Set(b.activeTools.map(grp))].sort((x, y) => ["基本", "说话", "团队", "扩展"].indexOf(x) - ["基本", "说话", "团队", "扩展"].indexOf(y));
  $("edm").innerHTML = `<div class="ehd"><div><h2>${esc(name(role))} 的工具 · ${b.activeTools.length}</h2><div class="f">它的会话此刻实际开着的工具${b.alive ? "" : "（会话没开，这是上次的）"}</div></div><button class="x" onclick="closeEd()">✕</button></div>
    <div class="tl">${groups.map(g => `<div class="lg">${esc(g)}</div>` + b.activeTools.filter(t => grp(t) === g).map(t => `<div class="tr"><span class="nm">${esc(t.name.replace(/^mcp__.*?__/, ""))}</span><span class="ds">${esc(t.description)}</span></div>`).join("")).join("")}</div>
    <div class="eft"><span style="flex:1"></span><button class="p2" onclick="closeEd();editBot('${role}')">改工具</button><button class="p1" onclick="closeEd()">关闭</button></div>`;
  $("ed").classList.add("show");
};
function goneHTML(gone) {
  if (!gone.length) return "";
  return `<div class="gone"><div class="gh2">已删除</div>${gone.map(b => `<div class="gi"><span>${esc(b.label)}</span><a class="lnk" onclick="restoreBot('${b.role}')">恢复</a></div>`).join("")}</div>`;
}
const post = async (u, b) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
window.openBot = async n => { const r = await post("/api/bot/open", { name: n }); if (!r.ok) alert(r.error); };
window.restoreBot = window.openBot;

/* the add / edit window is in editor.js */


/* ---------- right: plan progress ---------- */
const LABEL = { ok: "通过", bad: "失败", wait: "等人", run: "验收中", none: "未验收" };
function drawLedger() {
  let tot = 0, ok = 0;
  $("ledger").innerHTML = Object.entries(S.progress).map(([m, p]) => {
    const fs = p.features, k = fs.filter(f => f.st === "ok").length; tot += fs.length; ok += k;
    const src = `<div class="src">计划：<code title="人批准并锁定的计划；bot 只能读，不能改">${esc(p.planFile || "plan.json")}</code>（你批准的）</div>` +
      (p.lastAt ? `<div class="src">最近：${p.lastBy ? `${esc(name(p.lastBy))} 交的 case，` : ""}${esc(name(p.acceptedBy || "boss"))} 验收${p.lastOk === false ? "没过" : p.lastOk ? "通过" : ""} · ${hm(p.lastAt)}</div>` : `<div class="src">还没有验收过</div>`);
    return `<div class="mg"><div class="mh"><span>${esc(m)}</span><span class="tiny">${k} / ${fs.length}</span></div>${src}
    <div class="bar"><i style="width:${fs.length ? k / fs.length * 100 : 0}%"></i></div>
    ${fs.map(f => `<div class="fp" title="${LABEL[f.st] || f.st}"><span class="dot ${f.st}"></span><div><div class="t"><b>${esc(f.id)}</b>${esc(f.title)}</div><div class="ev">${esc(f.ev)}</div></div></div>`).join("")}</div>`;
  }).join("") || `<div class="empty-bots">还没有计划</div>`;
  $("ltot").textContent = Object.keys(S.progress).length > 1 && tot ? `${ok} / ${tot}` : "";
}

/* ---------- middle: tabs and "send to" ---------- */
function drawTabs() {
  const roles = order(S.bots).map(b => b.role);
  $("tabs").innerHTML = ["all", ...roles].map(k => `<button class="${filter === k ? 'on' : ''}" onclick="setFilter('${k}')">${k === "all" ? "全部" : name(k)}</button>`).join("");
  // on 全部 you pick who to send to; on a bot's tab the message goes to that bot
  const alive = order(S.bots).filter(b => b.alive);
  if (filter === "all") {
    const cur = $("sayTo")?.value;
    $("toWrap").innerHTML = `<select id="sayTo">${alive.map(b => `<option value="${b.role}">发给 ${name(b.role)}</option>`).join("") || `<option value="">没有在线的 bot</option>`}</select>`;
    if (cur && [...$("sayTo").options].some(o => o.value === cur)) $("sayTo").value = cur;
  } else {
    const b = S.bots.find(x => x.role === filter);
    $("toWrap").innerHTML = `<span class="dot" style="background:${color(filter)}"></span>发给 ${name(filter)}${b && !b.alive ? "（未打开）" : ""}<input type="hidden" id="sayTo" value="${filter}">`;
  }
  $("sayIn").placeholder = filter === "all" ? "输入消息，Enter 发送" : `对 ${name(filter)} 说，Enter 发送`;
}
window.setFilter = f => { filter = f; drawTabs(); drawBots(); for (const el of $("feed").children) show(el); scroll(true); };
function show(el) { el.style.display = (filter === "all" || (el.dataset.b || "").split(" ").includes(filter)) ? "" : "none"; }
function nearBottom() { const f = $("feed"); return f.scrollHeight - f.scrollTop - f.clientHeight < 140; }
function scroll(force) { const f = $("feed"); if (force || nearBottom()) f.scrollTop = f.scrollHeight; }
function tagsOf(it) {
  const t = new Set(it.tags || []);
  if (it.from) t.add(it.from); if (it.to) t.add(it.to); if (it.by) t.add(it.by);
  return [...t].join(" ");
}

/* ---------- items ---------- */
const GATE_NAME = { check_shared: "共享资料", check_plan: "计划检查", check_code: "代码检查", run: "仿真", check_log: "日志对计划", judge: "裁判文件", plan: "计划", "work directory": "工作目录" };
function gateHTML(it) {
  const rows = (it.rows || []).map(r => {
    const nm = GATE_NAME[r.name] || r.name.replace(/^check_log /, "第 ") + (/^check_log /.test(r.name) ? " 行" : "");
    const d = String(r.detail || "")
      .replace(/^(PASS|exit code 0)[,，]?\s*/, "").replace(/log kept in \S+/, "")
      .replace(/^FAIL \((\d+) problems?\)/, "$1 处不符").replace(/^not started, the checks above failed/, "前面没过，没有跑")
      .replace(/^exit code (\d+).*/, "退出码 $1").replace(/^(\d+) checks?$/, "$1 个检查")
      .replace(/^MISMATCH$/, "和计划对不上").replace(/^NOT RUN$/, "没跑到").replace(/^NOT TESTED$/, "未测").replace(/^FAIL$/, "没过")
      .replace(/ is not the reviewed version/, " 不是审过的版本").replace(/changed after it was approved/, "批准后被改过");
    return `<div class="row"><span>${esc(nm)}<span class="d">${esc(d || "")}</span></span><span class="r ${r.r}">${r.r === "ok" ? "✓" : r.r === "skip" ? "–" : "✗"}</span></div>`;
  }).join("");
  const res = it.status === "run" ? "" : `<div class="res ${it.status === 'pass' ? 'ok' : 'bad'}">${it.status === "pass" ? "验收通过" : "验收没过"}${it.secs ? ` · ${it.secs} 秒` : ""}</div>`;
  return `<div class="gh" onclick="this.parentNode.classList.toggle('open')"><span>验收 · ${esc(it.title.replace(/^门禁 · /, ""))}</span><span class="tiny">脚本判定${it.raw ? " · 点开看原文" : ""}</span></div>
   ${it.status === "run" ? '<div class="prog"><i></i></div>' : ''}${rows}${res}${it.raw ? `<pre>${esc(it.raw)}</pre>` : ""}`;
}
function itemHTML(it) {
  if (it.kind === "msg" || it.kind === "say") {
    const who = it.from, cls = who === "boss" ? "boss" : who === "user" ? "me" : "";
    const to = it.kind === "msg" && it.to ? `给 <span style="color:${it.to === "user" ? "inherit" : color(it.to)}">${esc(name(it.to))}</span>` : "";
    const via = it.via === "pi" ? "在 pi 窗口" : "";
    const meta = [to, via, hm(it.at)].filter(Boolean).join(" · ");
    const title = it.to === "user" && it.title && !it.autoTitle ? `<div class="ttl">${esc(it.title)}</div>` : "";
    const body = it.text ? `<div class="md">${renderMD(it.text)}</div>` : "";
    const big = String(it.text || "").length > 900 || /```mermaid/.test(it.text || "");
    return `<div class="msg ${cls} ${it.to === "user" ? "to-me" : ""}"><div class="av" style="background:${color(who)}">${initial(who)}</div><div class="body"><div class="who"><b style="color:${who === "user" ? "var(--ink)" : color(who)}">${esc(name(who))}</b>${meta}</div><div class="bub ${big ? 'wide' : ''}">${title}${body}${renderImages(it.images)}</div></div></div>`;
  }
  if (it.kind === "act") return `<div class="act ${it.err ? 'err' : ''}" title="${esc(it.text)}"><span class="pt" style="background:${it.err ? 'var(--bad)' : color(it.by)}"></span>${esc(it.text)}</div>`;
  if (it.kind === "gate") return `<div class="gate" id="g${it.gid}">${gateHTML(it)}</div>`;
  return `<div class="note">${esc(it.text)} · ${hm(it.at)}</div>`;
}
function addItem(it) {
  const stick = nearBottom();
  $("feed").insertAdjacentHTML("beforeend", itemHTML(it));
  const el = $("feed").lastElementChild; el.dataset.b = tagsOf(it); show(el);
  hydrate(el).then(() => { if (stick) scroll(true); });
  if (stick) scroll(true);
}
function updateItem(it) { const el = $("g" + it.gid); if (el) el.innerHTML = gateHTML(it); else addItem(it); scroll(); }

/* ---------- inbox ---------- */
function pending() { return S.todos.filter(t => !t.done); }
function badge() { const n = pending().length; $("badge").textContent = n; $("bInbox").classList.toggle("zero", !n); }
function cls(t) { return /bug/i.test(t.kind) ? "bug" : /环境/.test(t.kind) ? "env" : ""; }
function toast(t) {
  const b = $("bInbox"); b.classList.remove("ping"); void b.offsetWidth; b.classList.add("ping");
  const el = document.createElement("div"); el.className = "toast " + cls(t);
  el.innerHTML = `<div class="k">${esc(t.kind)}</div><div>${esc(t.title)}</div><div class="go">点这里审查</div>`;
  el.onclick = () => { el.remove(); openInbox(t.id); };
  $("toasts").appendChild(el); setTimeout(() => el.remove(), 15000);
}
function openInbox(id) { selId = id || (pending()[0] || S.todos[S.todos.length - 1] || {}).id || null; $("ov").classList.add("show"); $("toasts").innerHTML = ""; renderInbox(); }
function closeInbox() { $("ov").classList.remove("show"); }
window.closeInbox = closeInbox;
function renderInbox() {
  const list = [...pending(), ...S.todos.filter(t => t.done).reverse()];
  const pend = pending(), done = S.todos.filter(t => t.done).reverse();
  const row = t => `<div class="it ${cls(t)} ${t.done ? 'done' : ''} ${t.id === selId ? 'sel' : ''}" onclick="pick('${t.id}')"><div class="k"><span class="kd"></span>${esc(t.kind)}<span class="when">${esc(name(t.from))} · ${hm(t.at)}</span></div><div class="t">${esc(t.title)}</div><div class="pv">${esc(preview(t.body))}</div>${t.done ? `<div class="ans">你选了：${esc(t.answer)}</div>` : ""}</div>`;
  $("ilist").innerHTML = (pend.length ? `<div class="grp">待处理 · ${pend.length}</div>` + pend.map(row).join("") : '<div class="grp">没有待处理的事</div>') + (done.length ? `<div class="grp">已处理</div>` + done.map(row).join("") : "");
  const t = S.todos.find(x => x.id === selId);
  if (!t) { $("idetail").innerHTML = `<div class="hd"><div></div><button class="x" onclick="closeInbox()">✕</button></div><div class="empty">没有要你处理的事</div>`; return; }
  const kc = cls(t) ? "var(--bad)" : "var(--wait)";
  $("idetail").innerHTML = `<div class="hd"><div><div class="k" style="color:${kc}">${esc(t.kind)}</div><h2>${esc(t.title)}</h2><div class="f">来自 ${esc(name(t.from))} · ${hm(t.at)}</div></div><button class="x" onclick="closeInbox()" title="Esc">✕</button></div>
   <div class="ct"><div class="md">${renderMD(t.body)}</div>${renderImages(t.images)}</div>
   <div class="ft">${t.done ? `<div class="doneNote">你选了：${esc(t.answer)}${t.note ? `（${esc(t.note)}）` : ""}${t.result ? ` · ${esc(t.result)}` : ""}</div>` :
      `<textarea id="note" placeholder="可选：留一句话，也可以粘贴图片（选第一项以外的要写理由）"></textarea>` + t.options.map((o, i) => `<button class="${i ? 'p2' : 'p1'}" onclick="decide('${t.id}',${i})">${esc(o)}</button>`).join("")}</div>
   <div class="att" id="noteAtt"></div>`;
  hydrate($("idetail"));
  const note = $("note"); if (note) { note.onpaste = e => pasteInto(e, noteImgs, "noteAtt"); drawAtt(noteImgs, "noteAtt"); }
}
function preview(body) { return String(body || "").replace(/```[\s\S]*?```/g, " [代码] ").replace(/[#*>|`_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 70); }
window.pick = id => { selId = id; noteImgs.length = 0; renderInbox(); };
window.decide = async (id, i) => {
  const t = S.todos.find(x => x.id === id); if (!t || t.done) return;
  const box = $("note"), note = (box?.value || "").trim();
  if (i > 0 && !note && t.options.length > 1) { box.focus(); box.style.borderColor = "var(--bad)"; box.placeholder = "这一项要写一句理由"; return; }
  await fetch("/api/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, choice: i, note, images: noteImgs.map(x => ({ data: x.data, name: x.name })) }) });
  noteImgs.length = 0;
};
$("bInbox").onclick = () => $("ov").classList.contains("show") ? closeInbox() : openInbox();
$("ov").onclick = e => { if (e.target.id === "ov") closeInbox(); };
document.addEventListener("keydown", e => {
  if ($("tasks").open) return;
  const open = $("ov").classList.contains("show");
  if (e.key === "Escape" && $("lightbox").classList.contains("show")) { $("lightbox").classList.remove("show"); return; }
  if ($("ed").classList.contains("show")) { if (e.key === "Escape") closeEd(); return; }
  if (!open) { if ((e.key === "i" || e.key === "I") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { openInbox(); e.preventDefault(); } return; }
  if (e.key === "Escape") { if ($("lightbox").classList.contains("show")) $("lightbox").classList.remove("show"); else closeInbox(); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const list = [...pending(), ...S.todos.filter(t => t.done).reverse()], k = list.findIndex(t => t.id === selId);
    const n = list[(k + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]; if (n) { selId = n.id; renderInbox(); } e.preventDefault();
  } else if (e.key === "Enter" && !/TEXTAREA|INPUT/.test(document.activeElement.tagName)) { const t = S.todos.find(x => x.id === selId); if (t && !t.done) decide(selId, 0); e.preventDefault(); }
});

/* ---------- images the person adds ---------- */
const sayImgs = [], noteImgs = [];
function readImg(file) { return new Promise(r => { const fr = new FileReader(); fr.onload = () => r({ data: fr.result, name: file.name || "粘贴的图片.png" }); fr.readAsDataURL(file); }); }
async function addFiles(files, list, box) {
  for (const f of files) if (/^image\//.test(f.type) && list.length < 8) list.push(await readImg(f));
  drawAtt(list, box);
}
function pasteInto(e, list, box) {
  const files = [...(e.clipboardData?.files || [])].filter(f => /^image\//.test(f.type));
  if (files.length) { e.preventDefault(); addFiles(files, list, box); }
}
function drawAtt(list, box) {
  const el = $(box); if (!el) return;
  el.innerHTML = list.map((x, i) => `<span class="thumb"><img src="${x.data}" alt=""><button type="button" title="去掉" data-i="${i}">×</button></span>`).join("");
  el.querySelectorAll("button").forEach(b => (b.onclick = () => { list.splice(+b.dataset.i, 1); drawAtt(list, box); }));
  el.classList.toggle("has", list.length > 0);
}

/* ---------- say ---------- */
async function say() {
  const to = $("sayTo")?.value, text = $("sayIn").value.trim(); if (!to || (!text && !sayImgs.length)) return;
  const images = sayImgs.map(x => ({ data: x.data, name: x.name }));
  $("sayIn").value = ""; sayImgs.length = 0; drawAtt(sayImgs, "sayAtt");
  const r = await (await fetch("/api/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "user", to, text, images }) })).json();
  if (!r.ok) { $("sayIn").value = text; $("sayIn").placeholder = r.error || "没发出去"; }
}
$("sayIn").onpaste = e => pasteInto(e, sayImgs, "sayAtt");
$("sayFile").onchange = e => { addFiles([...e.target.files], sayImgs, "sayAtt"); e.target.value = ""; };
$("sayPick").onclick = () => $("sayFile").click();
const feedBox = $("feed").parentNode;
feedBox.addEventListener("dragover", e => { if ([...e.dataTransfer.items].some(i => i.kind === "file")) { e.preventDefault(); feedBox.classList.add("drop"); } });
feedBox.addEventListener("dragleave", e => { if (!feedBox.contains(e.relatedTarget)) feedBox.classList.remove("drop"); });
feedBox.addEventListener("drop", e => { e.preventDefault(); feedBox.classList.remove("drop"); addFiles([...e.dataTransfer.files], sayImgs, "sayAtt"); });
$("sayBtn").onclick = say;
$("sayIn").onkeydown = e => { if (e.key === "Enter" && !e.isComposing) say(); };

/* ---------- tasks ---------- */
const taskLabels = { queued: "已派发", running: "执行中", blocked: "受阻", review: "待验收", done: "已验收" };
function drawTasks() {
  const tasks = S.tasks || [];
  $("bTasks").textContent = "任务 · " + tasks.filter(t => t.status !== "done").length;
  $("taskList").innerHTML = tasks.map(t => {
    const owner = S.bots.find(b => b.role === t.role && b.activeSids?.includes(t.ownerSid));
    const uncertain = t.status === "running" && !owner;
    const last = t.status === "review" || t.status === "done";
    const button = (action, label) => `<button data-action="${action}" data-id="${t.id}" data-version="${t.revision}">${label}</button>`;
    return `<article>
      <small>${esc(name(t.role))} · ${uncertain ? "需核对" : taskLabels[t.status]} · ${esc(new Date(t.updatedAt).toLocaleString())}</small>
      ${uncertain ? "<div>未检测到原执行会话。请检查产物和外部操作结果，再决定是否继续。</div>" : ""}
      <strong>${esc(t.goal)}</strong><div>验收标准 · ${esc(t.criteria)}</div>
      ${t.checkpoint ? `<div>检查点 · ${esc(t.checkpoint)}</div>` : ""}
      ${last ? `<div>交付物 · ${esc(t.artifact)}</div><div>验证记录 · ${esc(t.evidence)}</div>` : ""}
      ${t.history.length ? `<details><summary>进度记录 (${t.history.length})</summary>${t.history.map(h => `<div>${hm(h.at)} · ${taskLabels[h.status]} · ${esc(h.checkpoint)}</div>`).join("")}</details>` : ""}
      ${t.status === "review" && t.proposedLesson ? `<div class="proposal"><b>Bot 复盘建议 · 尚未保存</b><div>${esc(t.proposedLesson)}</div></div>` : ""}
      ${t.lesson ? `<div>已保存经验 · ${esc(t.lesson)}</div>${button("forget", "删除经验")}` : ""}
      ${t.status === "review" ? button("accept", t.proposedLesson ? "仅验收，跳过建议" : "确认验收") + button("learn", t.proposedLesson ? "审核建议并验收" : "验收并记录经验") : ""}
      ${t.status !== "done" ? button("resume", "从检查点继续") : ""}
    </article>`;
  }).join("") || "<p>还没有任务。创建后，Bot 会收到目标和验收标准。</p>";
}
$("bTasks").onclick = () => {
  $("taskRole").innerHTML = order(S.bots).filter(b => b.defined).map(b => `<option value="${esc(b.role)}">${esc(name(b.role))}</option>`).join("");
  $("taskError").textContent = "";
  drawTasks();
  $("tasks").showModal();
};
$("closeTasks").onclick = () => $("tasks").close();
async function taskAction(data, button) {
  button.disabled = true;
  $("taskError").textContent = "";
  try {
    const result = await post("/api/tasks", data);
    if (!result.ok) throw new Error(result.error);
    if (data.action === "create") $("taskForm").reset();
  } catch (e) { $("taskError").textContent = e.message; }
  finally { button.disabled = false; }
}
$("taskForm").onsubmit = e => {
  e.preventDefault();
  taskAction({ action: "create", ...Object.fromEntries(new FormData(e.target)) }, $("createTask"));
};
$("taskList").onclick = e => {
  const { action, id, version } = e.target.dataset;
  if (!action) return;
  if (action === "resume" && !confirm("请确认原执行已停止。将要求 Bot 核对已有产物再继续。")) return;
  if (action === "forget" && !confirm("从后续检索中删除这条经验？任务和验收记录会保留。")) return;
  if (action === "learn") {
    const task = S.tasks.find(t => t.id === id && t.revision === Number(version));
    if (!task) return;
    const lesson = prompt("确认后将验收任务并保存经验。可修改内容，最多 500 字，请勿包含密钥。", task.proposedLesson || "")?.trim();
    if (!lesson) return;
    return taskAction({ action: "accept", lesson, id, revision: Number(version) }, e.target);
  }
  taskAction({ action, id, revision: Number(version) }, e.target);
};

/* ---------- live ---------- */
async function loadAll() {
  S = await (await fetch("/api/state")).json();
  drawTasks();
  $("feed").innerHTML = ""; S.feed.forEach(addItem); scroll(true);
  drawBots(); drawTabs(); drawLedger(); badge(); if ($("ov").classList.contains("show")) renderInbox();
}
function connect() {
  const es = new EventSource("/api/stream");
  es.addEventListener("hello", () => { $("live").className = "live"; $("live").innerHTML = "<i></i>实时"; loadAll(); });
  es.addEventListener("feed", e => { const it = JSON.parse(e.data); S.feed.push(it); addItem(it); });
  es.addEventListener("feedUpdate", e => { const it = JSON.parse(e.data); const k = S.feed.findIndex(f => f.gid === it.gid); if (k >= 0) S.feed[k] = it; updateItem(it); });
  es.addEventListener("bots", e => { const before = S.bots.flatMap(b => b.activeSids || []).join();
    S.bots = JSON.parse(e.data); drawBots(); drawTabs();
    if ($("tasks").open && before !== S.bots.flatMap(b => b.activeSids || []).join()) drawTasks(); });
  es.addEventListener("host", e => { S.host = JSON.parse(e.data).alive; drawBots(); });
  es.addEventListener("progress", e => { S.progress = JSON.parse(e.data); drawLedger(); });
  es.addEventListener("task", e => {
    const task = JSON.parse(e.data);
    S.tasks = [task, ...(S.tasks || []).filter(t => t.id !== task.id)];
    drawTasks();
  });
  es.addEventListener("todo", e => {
    const t = JSON.parse(e.data), k = S.todos.findIndex(x => x.id === t.id);
    if (k >= 0) S.todos[k] = t; else { S.todos.push(t); toast(t); }
    badge(); if ($("ov").classList.contains("show")) { if (t.done && selId === t.id) { const n = pending()[0]; if (n) selId = n.id; } renderInbox(); }
  });
  es.addEventListener("reload", loadAll);
  es.onerror = () => { $("live").className = "live off"; $("live").innerHTML = "<i></i>断开，重连中"; };
}
connect();
