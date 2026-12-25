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
      <div style="min-width:0;flex:1"><div class="n">${esc(name(b.role))}</div><div class="m">${esc(sub)}</div><div class="s">${status}</div></div>
      ${b.defined ? `<button class="gear" title="设置：提示词、工具、skills、模型" onclick="event.stopPropagation();editBot('${b.role}')">设置</button>` : ""}</div>`;
  }).join("") + goneHTML(gone);
}
function goneHTML(gone) {
  if (!gone.length) return "";
  return `<div class="gone"><div class="gh2">已删除</div>${gone.map(b => `<div class="gi"><span>${esc(b.label)}</span><a class="lnk" onclick="restoreBot('${b.role}')">恢复</a></div>`).join("")}</div>`;
}
const post = async (u, b) => (await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
window.openBot = async n => { const r = await post("/api/bot/open", { name: n }); if (!r.ok) alert(r.error); };
window.restoreBot = window.openBot;

/* ---------- add / edit a bot ---------- */
let CAT = null, ED = null;
const COMM = ["send_to_bot", "tell_user", "wait_reply", "ask_human"];
const BASIC = ["read", "bash", "edit", "write", "grep", "find", "ls"];
window.editBot = async n => {
  const [d, c] = await Promise.all([fetch("/api/def?name=" + encodeURIComponent(n || "")).then(r => r.json()), fetch("/api/catalog").then(r => r.json())]);
  CAT = c; const def = d.def || {};
  ED = { fresh: !n, name: n || "", label: def.label || "", note: def.note || "", model: def.model || "",
    tools: def.tools ? [...def.tools] : null, skills: def.skills ? [...def.skills] : null, prompt: def.prompt || "" };
  drawEditor(); $("ed").classList.add("show"); setTimeout(() => $(n ? "edPrompt" : "edName")?.focus(), 50);
};
$("bAdd").onclick = () => editBot("");
function closeEd() { $("ed").classList.remove("show"); ED = null; }
window.closeEd = closeEd;
$("ed").onclick = e => { if (e.target.id === "ed") closeEd(); };
function chips(kind) {
  const items = kind === "tools" ? (CAT.tools || []).filter(t => !COMM.includes(t.name)) : (CAT.skills || []);
  const sel = ED[kind], all = sel === null;
  const head = `<label class="allck"><input type="checkbox" ${all ? "checked" : ""} onchange="edAll('${kind}',this.checked)"> ${kind === "tools" ? "用 pi 默认开着的工具" : "全部（pi 加载的 skills）"}</label>`;
  if (!items.length) return head + `<div class="tiny">${kind === "tools" ? "pi 还没告诉 hub 有哪些工具（先在 pi 里 /bot on）" : "没有找到 skills"}</div>`;
  const on = x => !all && sel.includes(x.name);
  return head + `<div class="chips ${all ? "dim" : ""}">${items.map(x => `<label class="chip ${on(x) ? "on" : ""}" title="${esc(x.description || "")}${x.extra ? "\n（来自 " + esc(x.from) + "）" : ""}"><input type="checkbox" ${on(x) ? "checked" : ""} ${all ? "disabled" : ""} onchange="edPick('${kind}','${x.name}',this.checked)">${esc(x.name)}${x.extra ? "<i>+</i>" : ""}</label>`).join("")}</div>`;
}
window.edAll = (k, on) => { keepFields(); ED[k] = on ? null : (k === "tools" ? (CAT.tools || []).filter(t => BASIC.includes(t.name)).map(t => t.name) : []); drawEditor(); };
window.edPick = (k, n, on) => { keepFields(); const l = ED[k] || []; ED[k] = on ? [...new Set([...l, n])] : l.filter(x => x !== n); drawEditor(); };
function keepFields() { for (const k of ["name", "label", "note", "model", "prompt"]) { const el = $("ed" + k[0].toUpperCase() + k.slice(1)); if (el) ED[k] = el.value; } }
function drawEditor() {
  const e = ED, models = CAT.models || [];
  const keepScroll = $("edm").querySelector(".ct")?.scrollTop || 0;
  $("edm").innerHTML = `<div class="hd"><div><div class="k">${e.fresh ? "添加 bot" : "设置"}</div><h2>${e.fresh ? "新的 bot" : esc(e.label || e.name)}</h2>
      <div class="f">${e.fresh ? "加好后 pi 窗口里会多一个会话（侧栏里能看到），它就是这个 bot" : "改了从它的下一轮开始生效，对话不断"}</div></div><button class="x" onclick="closeEd()">✕</button></div>
    <div class="ct edf">
      <div class="r3"><label>名字<input id="edName" value="${esc(e.name)}" ${e.fresh ? "" : "disabled"} placeholder="dv-b"></label>
        <label>显示名<input id="edLabel" value="${esc(e.label)}" placeholder="DV-B"></label>
        <label>一句话说明<input id="edNote" value="${esc(e.note)}" placeholder="写 case / 看波形 / …"></label></div>
      <label>系统提示词 <span class="tiny">它是谁、做什么、守什么规矩；可用 {label} {role} {hub} {dvSkills}</span><textarea id="edPrompt" spellcheck="false">${esc(e.prompt)}</textarea></label>
      <div class="blk"><div class="bt">工具 <span class="tiny">发消息、等回复、告诉你、问你这四个总是开着</span></div>${chips("tools")}</div>
      <div class="blk"><div class="bt">skills <span class="tiny">只给它工作要用的；带 + 的来自 dv-skills</span></div>${chips("skills")}</div>
      <label>模型 <span class="tiny">空着就用 pi 当前的${CAT.current ? "（" + esc(CAT.current) + "）" : ""}</span><input id="edModel" list="edModels" value="${esc(e.model)}" placeholder="provider/model-id"><datalist id="edModels">${models.map(m => `<option value="${esc(m)}">`).join("")}</datalist></label>
      <div class="err" id="edErr"></div>
    </div>
    <div class="ft">${e.fresh ? "" : `<button class="p3" onclick="removeBot()">删除</button>`}<span style="flex:1"></span><button class="p2" onclick="closeEd()">取消</button><button class="p1" onclick="saveBot()">${e.fresh ? "添加并打开会话" : "保存"}</button></div>`;
  const ct = $("edm").querySelector(".ct"); if (ct) ct.scrollTop = keepScroll;
}
window.saveBot = async () => {
  keepFields(); const e = ED;
  const b = { name: e.name.trim().toLowerCase(), label: e.label.trim(), note: e.note.trim(), model: e.model.trim(), prompt: e.prompt, tools: e.tools, skills: e.skills };
  const r = await post(e.fresh ? "/api/bot/create" : "/api/bot/update", b);
  if (!r.ok) { $("edErr").textContent = r.error || "没保存成功"; return; }
  closeEd();
  if (e.fresh) { if (r.error) alert("已添加，但会话没开：" + r.error); setFilter(b.name); }
};
window.removeBot = async () => {
  const e = ED; if (!confirm(`删除 ${e.label || e.name}？只关掉它的会话，定义和对话都留着，可以恢复。`)) return;
  const r = await post("/api/bot/remove", { name: e.name }); if (!r.ok) { $("edErr").textContent = r.error; return; }
  closeEd(); if (filter === e.name) setFilter("all");
};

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

/* ---------- live ---------- */
async function loadAll() {
  S = await (await fetch("/api/state")).json();
  $("feed").innerHTML = ""; S.feed.forEach(addItem); scroll(true);
  drawBots(); drawTabs(); drawLedger(); badge(); if ($("ov").classList.contains("show")) renderInbox();
}
function connect() {
  const es = new EventSource("/api/stream");
  es.addEventListener("hello", () => { $("live").className = "live"; $("live").innerHTML = "<i></i>实时"; loadAll(); });
  es.addEventListener("feed", e => { const it = JSON.parse(e.data); S.feed.push(it); addItem(it); });
  es.addEventListener("feedUpdate", e => { const it = JSON.parse(e.data); const k = S.feed.findIndex(f => f.gid === it.gid); if (k >= 0) S.feed[k] = it; updateItem(it); });
  es.addEventListener("bots", e => { S.bots = JSON.parse(e.data); drawBots(); drawTabs(); });
  es.addEventListener("host", e => { S.host = JSON.parse(e.data).alive; drawBots(); });
  es.addEventListener("progress", e => { S.progress = JSON.parse(e.data); drawLedger(); });
  es.addEventListener("todo", e => {
    const t = JSON.parse(e.data), k = S.todos.findIndex(x => x.id === t.id);
    if (k >= 0) S.todos[k] = t; else { S.todos.push(t); toast(t); }
    badge(); if ($("ov").classList.contains("show")) { if (t.done && selId === t.id) { const n = pending()[0]; if (n) selId = n.id; } renderInbox(); }
  });
  es.addEventListener("reload", loadAll);
  es.onerror = () => { $("live").className = "live off"; $("live").innerHTML = "<i></i>断开，重连中"; };
}
connect();
