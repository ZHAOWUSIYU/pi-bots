// The window to add a bot or change one: basics on the left, the prompt / tools / skills as tabs on the right.
/* global $, esc, post, S, setFilter, initial */
let CAT = null, ED = null;
const COMM = ["bot_state", "task_progress", "project_room", "send_to_bot", "tell_user", "wait_reply", "ask_human"];
const BASIC = ["read", "bash", "edit", "write", "grep", "find", "ls"];
const TEAMT = ["run_gate", "create_bot", "update_bot", "remove_bot", "list_bots"];
const SWATCH = ["#3a9e8f", "#4a7bea", "#d98b3a", "#c25a8a", "#6b8f3a", "#3a8ab0", "#7c5cd6", "#8a6d3b"];
const slug = s => String(s || "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").replace(/^(\d)/, "b$1").slice(0, 24);

window.editBot = async n => {
  const [d, c] = await Promise.all([fetch("/api/def?name=" + encodeURIComponent(n || "")).then(r => r.json()), fetch("/api/catalog").then(r => r.json())]);
  CAT = c; const def = d.def || {};
  // the colour it already has on the page; a new bot gets one no other bot uses
  const used = new Set(S.bots.map(b => b.color || color(b.role)));
  const shown = n ? color(n) : "";
  const col = def.color || (/^#/.test(shown) ? shown : "") || SWATCH.find(x => !used.has(x)) || SWATCH[0];
  ED = { fresh: !n, name: n || "", nameTouched: !!n, label: def.label || "", note: def.note || "", goal: def.goal || "", model: def.model || "", color: col,
    tools: def.tools ? [...def.tools] : null, skills: def.skills ? [...def.skills] : n ? null : [], prompt: def.prompt || "", tab: "prompt", q: "" };
  drawEditor(); $("ed").classList.add("show"); setTimeout(() => $(n ? "edPrompt" : "edLabel")?.focus(), 50);
};
$("bAdd").onclick = () => editBot("");
function closeEd() { $("ed").classList.remove("show"); ED = null; }
window.closeEd = closeEd;
$("ed").onclick = e => { if (e.target.id === "ed") closeEd(); };

function keepFields() {
  if (!ED) return;
  for (const k of ["name", "label", "note", "goal", "model", "prompt"]) { const el = $("ed" + k[0].toUpperCase() + k.slice(1)); if (el) ED[k] = el.value; }
  const q = $("edQ"); if (q) ED.q = q.value;
}
window.edTab = t => { keepFields(); ED.tab = t; drawEditor(); };
window.edMode = (k, custom) => { keepFields(); ED[k] = custom ? (k === "tools" ? toolItems().filter(t => BASIC.includes(t.name)).map(t => t.name) : []) : null; drawEditor(); };
window.edPick = (k, n, on) => { keepFields(); const l = ED[k] || []; ED[k] = on ? [...new Set([...l, n])] : l.filter(x => x !== n); drawEditor(); };
window.edColor = c => { keepFields(); ED.color = c; drawEditor(); };
window.edLabelInput = el => {   // the name follows the shown name until you type a name yourself
  ED.label = el.value;
  if (ED.fresh && !ED.nameTouched) { ED.name = slug(el.value); const n = $("edName"); if (n) n.value = ED.name; }
  const av = $("edAv"); if (av) av.textContent = avatarText();
};
window.edNameInput = el => { ED.nameTouched = true; ED.name = el.value; };
window.edFilter = el => { ED.q = el.value; const box = $("edList"); if (box) box.innerHTML = listHTML(); };

function avatarText() { const n = ED.label || ED.name || "?"; return /^[\u4e00-\u9fff]/.test(n) ? n[0] : (n.replace(/^[a-z]+-/i, "") || n).toUpperCase().slice(0, 2); }
// the built-in bot tools: always on for a bot, listed (locked) so you see them; the host may not report them
const COMM_DESC = { project_room: "项目讨论与定向通知", bot_state: "查询身份、当前会话和任务", task_progress: "查询和汇报任务进度", send_to_bot: "给别的 bot 发消息", tell_user: "在网页上告诉你一件事（不用你决定）", wait_reply: "等别人回复", ask_human: "把要你决定的事放进收件箱，等你回答" };
function commItems() { return COMM.map(n => (CAT.tools || []).find(t => t.name === n) || { name: n, description: COMM_DESC[n] }); }
function toolItems() { return (CAT.tools || []).filter(t => !COMM.includes(t.name)); }
function toolGroup(t) { const m = t.name.match(/^mcp__([^_]+(?:_[^_]+)*?)__/); return COMM.includes(t.name) ? "内置（总是开着）" : BASIC.includes(t.name) || t.name === "powershell" ? "基本" : TEAMT.includes(t.name) ? "团队" : m ? "MCP · " + m[1] : "其他"; }
function firstLine(s) { return String(s || "").split(/(?<=[.。])\s|\n/)[0]; }

function listHTML() {
  const k = ED.tab, sel = ED[k], all = sel === null, q = (ED.q || "").toLowerCase();
  const items = (k === "tools" ? [...commItems(), ...toolItems()] : (CAT.skills || [])).filter(x => !q || x.name.toLowerCase().includes(q) || String(x.description || "").toLowerCase().includes(q));
  const groupOf = k === "tools" ? toolGroup : x => (x.extra ? "dv-skills" : "pi 加载的");
  const groups = [...new Set(items.map(groupOf))];
  const order = k === "tools" ? ["内置（总是开着）", "基本", "团队", ...groups.filter(g => g.startsWith("MCP")).sort(), "其他"] : ["pi 加载的", "dv-skills"];
  if (!items.length) return `<div class="nil">${q ? "没有匹配的" : k === "tools" ? "还不知道有哪些工具：在 pi 里 /bot on 一次" : "没有找到 skills"}</div>`;
  return order.map(g => {
    const xs = items.filter(x => groupOf(x) === g); if (!xs.length) return "";
    return `<div class="lg">${g}</div>` + xs.map(x => {
      const fixed = k === "tools" && COMM.includes(x.name);
      const on = fixed || (all ? (k === "skills" ? !x.extra : true) : sel.includes(x.name));
      const ro = all || fixed;
      return `<label class="li ${on ? "on" : ""} ${ro ? "ro" : ""}" ${fixed ? 'title="bot 都有，关不掉"' : ""}><input type="checkbox" ${on ? "checked" : ""} ${ro ? "disabled" : ""} onchange="edPick('${k}','${x.name}',this.checked)"><span class="sw"></span>
        <span class="nm">${esc(x.name.replace(/^mcp__.*?__/, ""))}</span><span class="ds" title="${esc(x.description || "")}">${esc(firstLine(x.description))}</span></label>`;
    }).join("");
  }).join("");
}

function countOf(k) { const v = ED[k]; return v === null ? (k === "tools" ? "默认" : "全部") : String(k === "tools" ? new Set([...v, ...COMM]).size : v.length); }

function panelHTML() {
  const e = ED;
  if (e.tab === "prompt") return `<div class="pp"><textarea id="edPrompt" spellcheck="false" placeholder="它是谁、做什么、守什么规矩">${esc(e.prompt)}</textarea>
    <div class="hint">可用占位：<code>{label}</code> 显示名 · <code>{role}</code> 名字 · <code>{hub}</code> hub 目录 · <code>{dvSkills}</code> dv-skills 目录</div></div>`;
  const k = e.tab, custom = e[k] !== null;
  const seg = `<div class="seg"><button class="${custom ? "" : "on"}" onclick="edMode('${k}',false)">${k === "tools" ? "跟 pi 默认一样" : "pi 加载的全部"}</button><button class="${custom ? "on" : ""}" onclick="edMode('${k}',true)">自己选</button></div>`;
  const lock = k === "tools" ? "" : `<div class="lock">只给它工作要用的；dv-skills 的要自己选才有</div>`;
  return `<div class="pl"><div class="bar2">${seg}<input id="edQ" class="q" placeholder="搜索" value="${esc(e.q || "")}" oninput="edFilter(this)"></div>${lock}<div class="list" id="edList">${listHTML()}</div></div>`;
}

function drawEditor() {
  const e = ED, models = CAT.models || [];
  const keepScroll = $("edList")?.scrollTop || 0;
  const col = e.color || SWATCH[0];
  $("edm").innerHTML = `
  <div class="ehd"><div><h2>${e.fresh ? "添加 bot" : "设置 · " + esc(e.label || e.name)}</h2>
    <div class="f">${e.fresh ? "加好后 pi 窗口里会多一个会话，它就是这个 bot" : "改了从它的下一轮开始生效，对话不断"}</div></div>
    <button class="x" onclick="closeEd()" title="Esc">✕</button></div>
  <div class="ebody">
    <aside class="eside">
      <div class="who"><div class="av big" id="edAv" style="background:${col}">${esc(avatarText())}</div>
        <div class="sws">${SWATCH.map(c => `<button class="swc ${c === col ? "on" : ""}" style="background:${c}" onclick="edColor('${c}')" title="颜色"></button>`).join("")}</div></div>
      <label>显示名<input id="edLabel" value="${esc(e.label)}" placeholder="DV-B" oninput="edLabelInput(this)"></label>
      <label>名字 <span class="tiny">发消息时用，小写字母、数字、-</span><input id="edName" value="${esc(e.name)}" ${e.fresh ? "" : "disabled"} placeholder="dv-b" oninput="edNameInput(this)"></label>
      <label>长期目标<input id="edGoal" value="${esc(e.goal)}" placeholder="可选，跨会话保留"></label>
      <label>一句话说明<input id="edNote" value="${esc(e.note)}" placeholder="写 case / 看波形 …"></label>
      <label>模型<select id="edModel"><option value="">跟 pi 当前的${CAT.current ? "（" + esc(CAT.current.split("/").pop()) + "）" : ""}</option>
        ${[...new Set([...(e.model ? [e.model] : []), ...models])].map(m => `<option value="${esc(m)}" ${m === e.model ? "selected" : ""}>${esc(m)}</option>`).join("")}</select></label>
    </aside>
    <section class="emain">
      <div class="etabs">
        <button class="${e.tab === "prompt" ? "on" : ""}" onclick="edTab('prompt')">系统提示词</button>
        <button class="${e.tab === "tools" ? "on" : ""}" onclick="edTab('tools')">工具 <i>${countOf("tools")}</i></button>
        <button class="${e.tab === "skills" ? "on" : ""}" onclick="edTab('skills')">Skills <i>${countOf("skills")}</i></button>
      </div>
      ${panelHTML()}
    </section>
  </div>
  <div class="eft"><span class="err" id="edErr"></span>${e.fresh ? "" : `<button class="p3" onclick="removeBot()">删除</button>`}<span style="flex:1"></span>
    <button class="p2" onclick="closeEd()">取消</button><button class="p1" onclick="saveBot()">${e.fresh ? "添加并打开会话" : "保存"}</button></div>`;
  const l = $("edList"); if (l) l.scrollTop = keepScroll;
}

window.saveBot = async () => {
  keepFields(); const e = ED;
  const b = { name: e.name.trim().toLowerCase(), label: e.label.trim(), note: e.note.trim(), goal: e.goal.trim(), model: e.model.trim(), color: e.color, prompt: e.prompt, tools: e.tools, skills: e.skills };
  if (!b.name) { $("edErr").textContent = "先填显示名或名字"; return; }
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
