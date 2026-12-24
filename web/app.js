// The page of bot-hub: everything comes from the pi sessions through the hub.
const $ = id => document.getElementById(id);
const COLORS = ["#3a9e8f", "#4a7bea", "#d98b3a", "#c25a8a", "#6b8f3a", "#3a8ab0"];
let S = { bots: [], feed: [], todos: [], progress: {} }, filter = "all", selId = null, colorOf = {};
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function color(role) {
  if (role === "boss") return "var(--boss)";
  if (role === "user") return "#8a8f99";
  if (!colorOf[role]) colorOf[role] = COLORS[Object.keys(colorOf).length % COLORS.length];
  return colorOf[role];
}
const name = role => role === "boss" ? "监管" : role === "user" ? "你" : String(role || "?").toUpperCase();
const initial = role => role === "boss" ? "监" : role === "user" ? "你" : (String(role || "?").replace(/^[a-z]+-/i, "") || role).toUpperCase().slice(0, 2);
function hm(t) { const d = new Date(t); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
const STATE = { idle: ["空闲", ""], working: ["思考中", "on"], tool: ["执行中", "on"], waiting: ["等回复", "wait"] };
const order = bs => [...bs].sort((a, b) => (a.role === "boss" ? -1 : b.role === "boss" ? 1 : a.role.localeCompare(b.role)));

/* ---------- left: bots ---------- */
function drawBots() {
  const bs = order(S.bots);
  if (!bs.length) { $("bots").innerHTML = `<div class="empty-bots">还没有 bot。在 pi 会话里输入<br><code>/bot boss</code> 当监管<br><code>/bot dv-a</code> 当一个 bot</div>`; return; }
  $("bots").innerHTML = bs.map(b => {
    const [st, mode] = b.waiting ? STATE.waiting : (STATE[b.state] || [b.state, ""]);
    const sub = b.role === "boss" ? "派活 · 验收" : "成员";
    const status = b.alive ? `<span class="dot ${mode}"></span>${st}${b.state === "tool" && b.detail ? ` · ${esc(b.detail)}` : ""}` : `<span class="dot"></span><span class="off">会话未打开</span>`;
    return `<div class="bc ${filter === b.role ? 'sel' : ''}" onclick="setFilter('${filter === b.role ? 'all' : b.role}')">
      <div class="av" style="background:${color(b.role)}">${initial(b.role)}</div>
      <div style="min-width:0"><div class="n">${name(b.role)}</div><div class="m">${esc(sub)}</div><div class="s">${status}</div></div></div>`;
  }).join("");
}

/* ---------- right: plan progress ---------- */
const LABEL = { ok: "通过", bad: "失败", wait: "等人", run: "验收中", none: "未验收" };
function drawLedger() {
  let tot = 0, ok = 0;
  $("ledger").innerHTML = Object.entries(S.progress).map(([m, p]) => {
    const fs = p.features, k = fs.filter(f => f.st === "ok").length; tot += fs.length; ok += k;
    return `<div class="mg"><div class="mh"><span>${esc(m)}</span><span class="tiny">${k} / ${fs.length}</span></div>
    <div class="bar"><i style="width:${fs.length ? k / fs.length * 100 : 0}%"></i></div>
    ${fs.map(f => `<div class="fp" title="${LABEL[f.st] || f.st}"><span class="dot ${f.st}"></span><div><div class="t"><b>${esc(f.id)}</b>${esc(f.title)}</div><div class="ev">${esc(f.ev)}</div></div></div>`).join("")}</div>`;
  }).join("") || `<div class="empty-bots">还没有计划</div>`;
  $("ltot").textContent = tot ? `${ok} / ${tot}` : "";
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
    const to = it.kind === "msg" && it.to ? `给 ${esc(name(it.to))}` : "";
    const via = it.via === "pi" ? "在 pi 窗口" : "";
    const meta = [to, via, hm(it.at)].filter(Boolean).join(" · ");
    return `<div class="msg ${cls}"><div class="av" style="background:${color(who)}">${initial(who)}</div><div class="body"><div class="who"><b>${esc(name(who))}</b>${meta}</div><div class="bub md ${String(it.text).length > 700 ? 'long' : ''}">${md(it.text)}</div></div></div>`;
  }
  if (it.kind === "act") return `<div class="act ${it.err ? 'err' : ''}" title="${esc(it.text)}"><span class="pt" style="background:${it.err ? 'var(--bad)' : color(it.by)}"></span>${esc(it.text)}</div>`;
  if (it.kind === "gate") return `<div class="gate" id="g${it.gid}">${gateHTML(it)}</div>`;
  return `<div class="note">${esc(it.text)} · ${hm(it.at)}</div>`;
}
function addItem(it) {
  const stick = nearBottom();
  $("feed").insertAdjacentHTML("beforeend", itemHTML(it));
  const el = $("feed").lastElementChild; el.dataset.b = tagsOf(it); show(el);
  if (stick) scroll(true);
}
function updateItem(it) { const el = $("g" + it.gid); if (el) el.innerHTML = gateHTML(it); else addItem(it); scroll(); }

/* ---------- small markdown ---------- */
function md(s) {
  const inl = x => esc(x).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  return String(s || "").split(/```/).map((b, i) => {
    if (i % 2) return `<pre><code>${esc(b.replace(/^\w*\n/, ""))}</code></pre>`;
    const lines = b.split("\n"), out = [];
    for (let k = 0; k < lines.length; k++) {
      const l = lines[k]; let m;
      if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[k + 1] || "")) {
        const cells = x => x.trim().replace(/^\||\|$/g, "").split("|").map(c => inl(c.trim()));
        let t = `<table><tr>${cells(l).map(c => `<th>${c}</th>`).join("")}</tr>`; k += 2;
        while (k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k])) { t += `<tr>${cells(lines[k]).map(c => `<td>${c}</td>`).join("")}</tr>`; k++; }
        k--; out.push(t + "</table>"); continue;
      }
      if ((m = l.match(/^(#{1,4})\s+(.*)/))) out.push(`<h3>${inl(m[2])}</h3>`);
      else if ((m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/))) out.push(`<div class="li">${inl(m[1])}</div>`);
      else if (l.trim()) out.push(`<div>${inl(l)}</div>`);
      else if (out.length && out[out.length - 1] !== "<div style=\"height:6px\"></div>") out.push(`<div style="height:6px"></div>`);
    }
    while (out.length && out[out.length - 1].includes("height:6px")) out.pop();
    while (out.length && out[0].includes("height:6px")) out.shift();
    return out.join("");
  }).join("");
}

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
  $("ilist").innerHTML = list.length ? list.map(t => `<div class="it ${cls(t)} ${t.done ? 'done' : ''} ${t.id === selId ? 'sel' : ''}" onclick="pick('${t.id}')"><div class="k">${esc(t.kind)}${t.done ? ' · 已处理' : ''}</div><div class="t">${esc(t.title)}</div><div class="f">${esc(name(t.from))} · ${hm(t.at)}</div></div>`).join("") : '<div class="tiny" style="padding:10px">还没有待办</div>';
  const t = S.todos.find(x => x.id === selId);
  if (!t) { $("idetail").innerHTML = `<div class="hd"><div></div><button class="x" onclick="closeInbox()">✕</button></div><div class="empty">没有要你处理的事</div>`; return; }
  const kc = cls(t) ? "var(--bad)" : "var(--wait)";
  $("idetail").innerHTML = `<div class="hd"><div><div class="k" style="color:${kc}">${esc(t.kind)}</div><h2>${esc(t.title)}</h2><div class="f">来自 ${esc(name(t.from))} · ${hm(t.at)}</div></div><button class="x" onclick="closeInbox()" title="Esc">✕</button></div>
   <div class="ct md">${md(t.body)}</div>
   <div class="ft">${t.done ? `<div class="doneNote">你选了：${esc(t.answer)}${t.note ? `（${esc(t.note)}）` : ""}</div>` :
      `<textarea id="note" placeholder="可选：留一句话（选第一项以外的要写理由）"></textarea>` + t.options.map((o, i) => `<button class="${i ? 'p2' : 'p1'}" onclick="decide('${t.id}',${i})">${esc(o)}</button>`).join("")}</div>`;
}
window.pick = id => { selId = id; renderInbox(); };
window.decide = async (id, i) => {
  const t = S.todos.find(x => x.id === id); if (!t || t.done) return;
  const box = $("note"), note = (box?.value || "").trim();
  if (i > 0 && !note && t.options.length > 1) { box.focus(); box.style.borderColor = "var(--bad)"; box.placeholder = "这一项要写一句理由"; return; }
  await fetch("/api/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, choice: i, note }) });
};
$("bInbox").onclick = () => $("ov").classList.contains("show") ? closeInbox() : openInbox();
$("ov").onclick = e => { if (e.target.id === "ov") closeInbox(); };
document.addEventListener("keydown", e => {
  const open = $("ov").classList.contains("show");
  if (!open) { if ((e.key === "i" || e.key === "I") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { openInbox(); e.preventDefault(); } return; }
  if (e.key === "Escape") closeInbox();
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const list = [...pending(), ...S.todos.filter(t => t.done).reverse()], k = list.findIndex(t => t.id === selId);
    const n = list[(k + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]; if (n) { selId = n.id; renderInbox(); } e.preventDefault();
  } else if (e.key === "Enter" && document.activeElement.id !== "note") { const t = S.todos.find(x => x.id === selId); if (t && !t.done) decide(selId, 0); e.preventDefault(); }
});

/* ---------- say ---------- */
async function say() {
  const to = $("sayTo")?.value, text = $("sayIn").value.trim(); if (!to || !text) return;
  $("sayIn").value = "";
  const r = await (await fetch("/api/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from: "user", to, text }) })).json();
  if (!r.ok) { $("sayIn").value = text; $("sayIn").placeholder = r.error || "没发出去"; }
}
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
