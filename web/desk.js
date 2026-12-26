(() => {
  let page = "home", replyTo = "";
  const projects = () => S.team?.projects || [];
  const room = id => projects().find(p => p.id === id);
  const bots = () => order(S.bots).filter(b => b.defined);
  const empty = text => `<p class="quiet">${text}</p>`;
  const opt = (id, label) => `<option value="${esc(id)}">${esc(label)}</option>`;
  function options(id, html) {
    const select = $(id), value = select.value;
    if (select.dataset.last === html) return;
    select.innerHTML = html;
    select.dataset.last = html;
    if ([...select.options].some(o => o.value === value)) select.value = value;
  }
  const projectOptions = () => projects().map(p => opt(p.id, p.name)).join("");
  const roleOptions = id => bots().filter(b => !id || room(id)?.roles.includes(b.role))
    .map(b => opt(b.role, name(b.role))).join("");
  window.prepareTask = () => {
    options("taskProject", opt("", "不关联项目") + projectOptions());
    $("taskProject").value = page === "projects" ? $("room").value : "";
    $("taskProject").onchange();
  };
  $("taskProject").onchange = () => options("taskRole", roleOptions($("taskProject").value));
  $("autoProject").onchange = () => options("autoRole", roleOptions($("autoProject").value));
  $("after").onchange = () => {
    $("frequency").hidden = !!$("after").value;
    for (const input of $("frequency").querySelectorAll("input")) input.disabled = $("frequency").hidden;
  };
  const row = t => `<button class="lineItem" data-job="${t.id}"><span>${esc(t.goal)}<small>${esc(name(t.role))} · ${esc(t.status === "done" ? t.artifact : t.checkpoint || t.criteria)}</small></span><b>${taskLabels[t.status]}</b></button>`;
  function renderRoom() {
    const p = room($("room").value);
    $("roomBody").hidden = !p;
    if (!p) return;
    $("brief").textContent = p.brief + "\n成员 · " + p.roles.map(name).join("、");
    $("roomTasks").innerHTML = S.tasks.filter(t => t.projectId === p.id).map(row).join("");
    options("target", opt("", "仅记录，不唤醒成员") + roleOptions(p.id));
    const messages = new Map(p.messages.map(m => [m.id,m]));
    const threads = new Map();
    for (const m of messages.values()) {
      if (!threads.has(m.thread)) threads.set(m.thread, []);
      threads.get(m.thread).push(m);
    }
    $("messages").innerHTML = [...threads.values()].reverse().map(thread => thread.map(m =>
      `<div class="discussion ${m.replyTo ? "nested" : ""}"><small>${esc(name(m.from))} · ${new Date(m.at).toLocaleString()} ${m.target ? "通知 " + esc(name(m.target)) : ""}</small>
       <button data-reply="${m.id}">回复</button><p>${esc(m.text)}</p></div>`).join("")).join("") || empty("还没有讨论");
    $("replying").hidden = !messages.has(replyTo);
    $("replying").textContent = "回复 " + (messages.get(replyTo)?.text || "").slice(0, 25) + " ×";
  }
  $("replying").onclick = () => { replyTo = ""; renderRoom(); };
  $("room").onchange = () => { $("discuss").reset(); $("replying").click(); };
  window.drawDesk = () => {
    if (!S.team) return;
    const all = S.tasks, active = all.filter(t => t.status !== "done");
    const check = t => ["review","blocked"].includes(t.status) ||
      (["running","received"].includes(t.status) && !bots().some(b => b.activeSids?.includes(t.ownerSid)));
    const online = bots().filter(b => b.alive).length;
    const missing = bots().some(b => b.alive && b.runtimeModel === null);
    $("summary").textContent = `${online} / ${bots().length} 在线　·　${active.length} 项未完成　·　${projects().length} 个项目` + (!online ? "　成员离线，任务会排队" : missing ? "　有成员未配置模型，请在 Pi 中 /login 后重启" : "");
    $("attention").innerHTML = (pending().map(t => `<button class="lineItem" data-decision="${esc(t.id)}">${esc(t.title)}<b>去决定</b></button>`).join("") +
      active.filter(check).map(row).join("")) || empty("暂时没有待决策事项");
    $("working").innerHTML = active.filter(t => !check(t)).map(row).join("") || empty("从右上角派发第一个目标，写明验收标准。");
    $("outcomes").innerHTML = all.filter(t => t.status === "done").slice(0,6).map(row).join("") || empty("验收后的成果会显示在这里");
    $("roster").innerHTML = bots().map(b => `<button class="lineItem" data-talk="${esc(b.role)}"><span>${esc(name(b.role))}<small>${esc(b.note)}</small><small>${esc(b.runtimeModel || "")} ${b.alive && b.activeTools ? b.activeTools.some(t => t.name === "memory_search") ? "· 记忆可用" : "· 未加载记忆" : ""}</small></span><b>${b.alive ? b.runtimeModel === null ? "待配置" : b.state !== "idle" ? "工作中" : "在线" : "离线"}</b></button>${b.alive && b.state !== "idle" ? `<button data-interrupt="${esc(b.sid)}">中断当前执行</button>` : ""}`).join("");
    $("projectLinks").innerHTML = projects().map(p => `<button class="lineItem" data-room="${p.id}">${esc(p.name)}<b>${p.roles.length} 人</b></button>`).join("") || empty("新建项目，共享目标和讨论");
    const key = JSON.stringify(bots().map(b => [b.role,b.label]));
    if ($("members").dataset.key !== key) {
      const chosen = new Set(new FormData($("makeRoom")).getAll("roles"));
      $("members").innerHTML = bots().map(b => `<label><input type="checkbox" name="roles" value="${esc(b.role)}" ${!chosen.size || chosen.has(b.role) ? "checked" : ""}> ${esc(name(b.role))}</label>`).join("");
      $("members").dataset.key = key;
    }
    options("room", projectOptions() || opt("", "请先创建项目"));
    renderRoom();
    options("autoProject", opt("", "不关联项目") + projectOptions());
    $("autoProject").onchange();
    options("after", opt("", "按时间触发") + active.map(t => opt(t.id,"验收后 · " + t.goal)).join(""));
    $("after").onchange();
    $("rules").innerHTML = S.team.schedules.map(s => {
      const done = s.runs >= s.limit;
      const when = s.after ? "验收后 · " + esc(all.find(t => t.id === s.after)?.goal) : s.minutes ? "每 " + s.minutes + " 分钟" : "单次";
      return `<div class="discussion"><strong>${esc(s.goal)}</strong><p>${esc(name(s.role))} · ${when} · 已派发 ${s.runs}/${s.limit}</p>
      ${done ? "已结束" : `<p>${s.paused ? "已暂停" : "最早 " + new Date(s.nextAt).toLocaleString()}</p><button data-rule="${s.id}" data-op="${s.paused ? "enable" : "pause"}">${s.paused ? "启用" : "暂停"}</button>`}
      <button data-rule="${s.id}" data-op="delete">移除规则</button></div>`;
    }).join("") || empty("还没有规则。可以定时派发，也可以等某项任务验收后再启动。");
  };
  function navigate(to) {
    page = to;
    $("desk").hidden = to === "chat";
    document.querySelector("main").hidden = to !== "chat";
    for (const id of ["home","auto","projects"]) $(id).hidden = to !== id;
    for (const b of $("views").children) b.classList.toggle("chosen", b.dataset.page === to);
    if (to === "chat") scroll(true);
    $("desk").scrollTop = 0;
  }
  async function submit(data) {
    const result = await post("/api/team", data);
    if (!result.ok) throw Error(result.error);
    if (result.project) {
      if (!room(result.project.id)) S.team.projects.unshift(result.project);
      drawDesk();
      $("room").value = result.project.id;
      $("room").onchange();
    }
  }
  document.addEventListener("click", e => {
    const d = e.target.closest("button")?.dataset;
    if (!d) return;
    if (d.page) navigate(d.page);
    if (d.interrupt && confirm("请求停止当前轮次？已执行的操作不会撤销，后续排队消息仍会处理。"))
      post("/api/interrupt", {sid:d.interrupt}).then(r => alert(r.ok ? "已发送中断请求，请核对执行结果。" : r.error)).catch(e => alert(e.message));
    if (d.talk) { navigate("chat"); setFilter(d.talk); $("sayTo").value = d.talk; $("sayIn").focus(); }
    if (d.room) { navigate("projects"); $("room").value = d.room; $("room").onchange(); }
    if (d.decision) openInbox(d.decision);
    if ("new" in d || d.job) { $("bTasks").click(); if (d.job) $("job-"+d.job)?.scrollIntoView(); }
    if (d.reply) { replyTo = d.reply; renderRoom(); $("discuss").elements.text.focus(); }
    if (d.rule && (d.op !== "delete" || confirm("移除这条规则？"))) submit({id:d.rule,action:d.op}).catch(err => alert(err.message));
  });
  for (const [id,action] of Object.entries({makeRoom:"project", discuss:"post", schedule:"schedule"})) {
    const form = $(id);
    form.onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(form), data = {action,...Object.fromEntries(f)};
      if (id === "makeRoom") data.roles = f.getAll("roles");
      if (id === "discuss") Object.assign(data,{id:$("room").value,replyTo});
      if (id === "schedule") Object.assign(data,{nextAt:new Date(data.start).getTime(),minutes:data.minutes || 0,limit:data.limit || 1});
      const button = form.querySelector("button:not([type=button])");
      button.disabled = true;
      try {
        await submit(data);
        form.reset();
        if (id === "discuss") replyTo = "";
        drawDesk();
      } catch (err) { alert(err.message); } finally { button.disabled = false; }
    };
  }
  navigate("home");
  drawDesk();
})();
