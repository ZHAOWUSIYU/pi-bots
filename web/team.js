// Secondary owner tools (tasks, approvals, projects, routines) kept out of the conversation-first surface.
(() => {
  const dialog = $('teamDialog'), body = $('teamBody');
  let tab = 'todos', selectedProject = '';
  const taskLabels = { queued: '已派发', received: '已接收，等待进度', running: '执行中', blocked: '受阻', review: '待验收', done: '已验收' };
  const projectName = id => S.team?.projects?.find(p => p.id === id)?.name || '';
  const state = () => window.PB?.state?.() || {};
  const roleOptions = (selected = '') => botList().map(b => `<option value="${esc(b.role)}" ${b.role === selected ? 'selected' : ''}>${esc(name(b.role))}</option>`).join('');
  const projectOptions = (selected = '') => (S.team?.projects || []).map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('');

  function openTeam(which = 'todos') {
    if (!['todos', 'tasks', 'projects', 'schedules', 'removed'].includes(which)) which = 'todos';
    if (which === 'removed' && !S.bots.some(b => b.removed)) which = 'todos';
    tab = which;
    if (!selectedProject) selectedProject = S.team?.projects?.[0]?.id || '';
    dialog.showModal(); renderTeam();
  }
  function renderTeam() {
    if (!dialog.open) return;
    const pending = S.todos.filter(t => !t.done).length;
    const active = S.tasks.filter(t => t.status !== 'done').length;
    const removed = S.bots.filter(b => b.removed).length;
    if (tab === 'removed' && !removed) tab = 'todos';
    $('todoCount').textContent = pending ? pending : '';
    $('taskCount').textContent = active ? active : '';
    $('removedCount').textContent = removed || '';
    $('removedTab').hidden = !removed;
    for (const b of dialog.querySelectorAll('[data-tab]')) b.classList.toggle('on', b.dataset.tab === tab);
    const keepScroll = body.scrollTop;
    if (tab === 'todos') renderTodos();
    else if (tab === 'tasks') renderTasks();
    else if (tab === 'projects') renderProjects();
    else if (tab === 'removed') renderRemoved();
    else renderSchedules();
    if (tab !== 'tasks') body.scrollTop = keepScroll;
  }

  function todoCard(t) {
    const images = t.images?.length ? `<div class="imgs">${t.images.map(i => `<img class="zoom" src="${esc(i.url)}" alt="${esc(i.name || '')}">`).join('')}</div>` : '';
    let foot;
    if (t.done) foot = `<div class="explain" style="margin-top:10px"><b>你选了：${esc(t.answer)}</b>${t.note ? `<p>${esc(t.note)}</p>` : ''}${t.result ? `<p>${esc(t.result)}</p>` : ''}</div>`;
    else {
      foot = `<textarea class="answer" data-note-id="${esc(t.id)}" maxlength="4000" placeholder="可选：留一句话；选择建议以外的选项时要写理由"></textarea><div class="teamChoices">${t.options.map((o, i) => `<button type="button" data-todo-choice="${esc(t.id)}:${i}" class="${i ? '' : 'primary'}">${esc(o)}</button>`).join('')}</div>`;
    }
    return `<article class="teamItem"><small>${esc(t.kind || '问题')} · 来自 ${esc(name(t.from))} · ${esc(dateLabel(t.at))}</small><strong>${esc(t.title || '')}</strong><div class="md">${renderMD(t.body || '')}</div>${images}${foot}</article>`;
  }
  function renderTodos() {
    const pending = S.todos.filter(t => !t.done), done = S.todos.filter(t => t.done).slice(-8).reverse();
    body.innerHTML = `<h3>需要你决定</h3>` + (pending.length ? `<p class="muted">Bot 遇到需要你授权的问题时会停在这里，直到收到你的答复。</p><div class="teamList">${pending.map(todoCard).join('')}</div>` : `<div class="teamItem"><p class="muted">暂时没有待处理的事项。</p></div>`) +
      (done.length ? `<h4>最近处理</h4><div class="teamList">${done.map(todoCard).join('')}</div>` : '');
    hydrate(body);
  }
  function renderTasks(keep = {}) {
    const old = {};
    for (const key of ['projectId', 'role', 'goal', 'criteria']) old[key] = keep[key] ?? (tab === 'tasks' ? body.querySelector(`[name="${key}"]`)?.value || '' : '');
    const tasks = [...S.tasks].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const rows = tasks.map(t => {
      const owner = S.bots.find(b => b.role === t.role && b.activeSids?.includes(t.ownerSid));
      const uncertain = ['received', 'running'].includes(t.status) && !owner;
      const last = ['review', 'done'].includes(t.status);
      const btn = (action, label, primary = false) => `<button type="button" class="${primary ? 'primary' : ''}" data-task-action="${action}:${t.id}:${t.revision}">${label}</button>`;
      return `<article class="teamItem"><small>${esc(projectName(t.projectId) || '未关联项目')}${t.parentId ? ' · 子任务 · ' + esc(S.tasks.find(x => x.id === t.parentId)?.goal || '') : ''}</small>
        <small>${esc(name(t.role))} · ${esc(uncertain ? '需核对' : taskLabels[t.status] || t.status)} · ${new Date(t.updatedAt || t.createdAt || t.at || Date.now()).toLocaleString()}</small>
        <strong>${esc(t.goal)}</strong><p>验收标准 · ${esc(t.criteria)}</p>${t.checkpoint ? `<p>检查点 · ${esc(t.checkpoint)}</p>` : ''}${last ? `<p>交付物 · ${esc(t.artifact || '—')}</p><p>验证记录 · ${esc(t.evidence || '—')}</p>` : ''}
        ${uncertain ? `<p style="color:#a3562e">原执行会话未检测到。请先检查已有产物和外部操作结果，再决定是否继续。</p>` : ''}
        ${t.history?.length ? `<details><summary>进度记录 (${t.history.length})</summary>${t.history.map(h => `<p>${esc(hm(h.at))} · ${esc(taskLabels[h.status] || h.status)} · ${esc(h.checkpoint || '')}</p>`).join('')}</details>` : ''}
        <div class="actions">${t.status === 'review' ? btn('accept', '确认验收', true) : ''}${t.status !== 'done' ? btn('resume', '从检查点继续') : ''}${t.status === 'running' && owner?.sid ? `<button type="button" data-interrupt="${esc(owner.sid)}">中断当前执行</button>` : ''}</div></article>`;
    }).join('');
    body.innerHTML = `<h3>任务</h3><form id="taskForm" class="teamForm">
      <label>负责的 Bot<select id="taskRole" name="role" required>${roleOptions(old.role)}</select></label>
      <label>所属项目<select id="taskProject" name="projectId"><option value="">不关联项目</option>${projectOptions(old.projectId)}</select></label>
      <label class="full">要完成什么<input name="goal" maxlength="4000" required placeholder="明确的目标" value="${esc(old.goal)}"></label>
      <label class="full">怎样确认完成<input name="criteria" maxlength="4000" required placeholder="可验证的验收标准" value="${esc(old.criteria)}"></label>
      <button type="submit" id="createTask" class="full">创建并派发</button></form>
      <div id="taskError" class="error"></div>
      <h4>全部任务</h4><div id="taskList" class="teamList">${rows || '<div class="teamItem"><p class="muted">还没有任务。创建后 Bot 会收到目标、验收标准和工作目录。</p></div>'}</div>`;
    $('taskForm').onsubmit = async e => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const btn = $('createTask'); btn.disabled = true; $('taskError').textContent = '';
      const r = await post('/api/tasks', { action: 'create', ...data });
      btn.disabled = false;
      if (!r.ok) { $('taskError').textContent = r.error || '创建失败'; return; }
      e.target.reset(); await refreshState(); renderTeam();
    };
  }
  async function taskAction(action, id, revision) {
    if (action === 'resume' && !confirm('请确认原执行已停止。将要求 Bot 核对已有产物再继续。')) return;
    const r = await post('/api/tasks', { action, id, revision });
    if (!r.ok) { alert(r.error || '操作失败'); return; }
    await refreshState(); renderTeam();
  }

  function renderProjects() {
    const projects = S.team?.projects || [];
    if (selectedProject && !projects.some(p => p.id === selectedProject)) selectedProject = '';
    if (!selectedProject) selectedProject = projects[0]?.id || '';
    const p = projects.find(x => x.id === selectedProject);
    const create = `<details style="margin-bottom:15px"><summary style="cursor:pointer;font-size:14px;color:#555">＋ 新建项目</summary><form id="projectForm" class="teamForm"><label class="full">项目名称<input name="name" required maxlength="80" placeholder="例如：桌面端发布"></label><label class="full">目标、范围、背景<textarea name="brief" required maxlength="4000"></textarea></label><div class="full"><span class="muted">参与成员</span><div class="checkline">${botList().map(b => `<label><input type="checkbox" name="roles" value="${esc(b.role)}" checked>${esc(name(b.role))}</label>`).join('')}</div></div><button class="full">创建项目</button></form></details>`;
    if (!projects.length) { body.innerHTML = `<h3>项目</h3>${create}<div class="teamItem"><p class="muted">还没有项目。项目用于共享背景、成员讨论和关联任务，不改变聊天入口。</p></div>`; bindProjectForm(); return; }
    const messages = [...(p.messages || [])].sort((a, b) => a.at - b.at);
    const tasks = S.tasks.filter(t => t.projectId === p.id);
    body.innerHTML = `<h3>项目</h3>${create}<div class="teamTwo"><div class="teamSide">${projects.map(x => `<button type="button" class="${x.id === p.id ? 'sel' : ''}" data-project-id="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div><div>
      <h4 style="margin-top:0">${esc(p.name)}</h4><p>${esc(p.brief)}</p><small class="muted">成员 · ${p.roles.map(name).join('、')}</small>
      <h4>项目任务</h4>${tasks.length ? tasks.map(t => `<div class="discussion"><small>${esc(name(t.role))} · ${esc(taskLabels[t.status] || t.status)}</small><p>${esc(t.goal)}</p></div>`).join('') : '<p class="muted">没有关联任务。</p>'}
      <h4>讨论</h4><div>${messages.length ? messages.map(m => `<div class="discussion"><small>${esc(name(m.from))} · ${new Date(m.at).toLocaleString()}${m.target ? ' · 通知 ' + esc(name(m.target)) : ''}</small><p>${esc(m.text)}</p></div>`).join('') : '<p class="muted">还没有讨论。</p>'}</div>
      <form id="discussionForm" class="teamForm"><label class="full">发布讨论<textarea name="text" required maxlength="4000" placeholder="分享进展，或指定一位成员参与讨论"></textarea></label><label>通知成员<select name="target"><option value="">仅记录，不唤醒成员</option>${roleOptions('')}</select></label><button>发布</button></form>
    </div></div>`;
    bindProjectForm();
    $('discussionForm').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      const r = await post('/api/team', { action: 'post', id: p.id, text: f.text, target: f.target || '' });
      if (!r.ok) { alert(r.error || '发布失败'); return; }
      await refreshState(); renderTeam();
    };
  }
  function bindProjectForm() {
    const form = $('projectForm'); if (!form) return;
    form.onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(form);
      const r = await post('/api/team', { action: 'project', name: f.get('name'), brief: f.get('brief'), roles: f.getAll('roles') });
      if (!r.ok) { alert(r.error || '创建失败'); return; }
      selectedProject = r.project?.id || selectedProject;
      await refreshState(); renderTeam();
    };
  }
  function renderRemoved() {
    const list = S.bots.filter(b => b.removed);
    body.innerHTML = `<h3>已删除的 Bot</h3><p class="muted">删除只关闭会话；定义、对话和记忆都保留。恢复后继续使用原来的身份。</p><div class="teamList">${list.map(b => `<article class="teamItem"><strong>${esc(b.label || b.role)}</strong><small>${esc(b.note || '个人助理')} · ${esc(b.role)}</small><div class="actions"><button type="button" class="primary" data-restore="${esc(b.role)}">恢复</button></div></article>`).join('')}</div>`;
  }
  function renderSchedules() {
    const rules = S.team?.schedules || [];
    const rows = rules.map(s => {
      const done = s.runs >= s.limit;
      const when = s.after ? `任务验收后 · ${S.tasks.find(t => t.id === s.after)?.goal || ''}` : s.minutes ? `每 ${s.minutes} 分钟` : '单次';
      return `<article class="teamItem"><strong>${esc(s.goal)}</strong><p>${esc(name(s.role))} · ${esc(when)} · 已派发 ${s.runs}/${s.limit}</p><p>${done ? '已结束' : s.paused ? '已暂停' : '最早 ' + new Date(s.nextAt).toLocaleString()}</p><div class="actions">${done ? '' : `<button type="button" data-schedule-op="${esc(s.id)}:${s.paused ? 'enable' : 'pause'}">${s.paused ? '启用' : '暂停'}</button>`}<button type="button" data-schedule-op="${esc(s.id)}:delete">移除规则</button></div></article>`;
    }).join('');
    const activeTasks = (S.tasks || []).filter(t => t.status !== 'done');
    const now = new Date(Date.now() + 5 * 60_000); const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    body.innerHTML = `<h3>自动任务</h3><p class="muted">Hub 运行期间生效。上一轮验收后才会派发下一轮；暂停或移除规则不会中断已派发任务。</p>
      <form id="scheduleForm" class="teamForm">
        <label>执行成员<select name="role" required>${roleOptions('')}</select></label>
        <label>关联项目<select name="projectId"><option value="">不关联项目</option>${projectOptions('')}</select></label>
        <label class="full">要执行的任务<textarea name="goal" required maxlength="4000"></textarea></label>
        <label class="full">验收标准<input name="criteria" required maxlength="4000"></label>
        <label>最早执行时间（本地）<input name="start" type="datetime-local" value="${local}" required></label>
        <label>间隔分钟（0 为单次）<input name="minutes" type="number" min="0" max="525600" value="0" required></label>
        <label>最多执行次数<input name="limit" type="number" min="1" max="100" value="1" required></label>
        <label>前置条件（可选）<select name="after"><option value="">按时间触发</option>${activeTasks.map(t => `<option value="${esc(t.id)}">验收后 · ${esc(t.goal.slice(0, 40))}</option>`).join('')}</select></label>
        <button class="full">保存并启用</button>
      </form><div id="scheduleError" class="error"></div>
      <h4>已保存规则</h4><div class="teamList">${rows || '<div class="teamItem"><p class="muted">还没有规则。可以先完成一次任务，再把可靠的流程交给自动任务。</p></div>'}</div>`;
    $('scheduleForm').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      const after = f.after || ''; const nextAt = after ? Date.now() : new Date(f.start).getTime();
      if (!after && !(nextAt > 0)) { $('scheduleError').textContent = '请填写有效的执行时间'; return; }
      const r = await post('/api/team', { action: 'schedule', role: f.role, projectId: f.projectId || '', goal: f.goal, criteria: f.criteria, nextAt, minutes: Number(f.minutes), limit: Number(f.limit), after });
      if (!r.ok) { $('scheduleError').textContent = r.error || '保存失败'; return; }
      await refreshState(); renderTeam();
    };
  }

  dialog.addEventListener('click', async e => {
    if (e.target === dialog) { dialog.close(); return; }
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { tab = tabBtn.dataset.tab; renderTeam(); return; }
    if (e.target.closest('[data-team=close]')) { dialog.close(); return; }
    const choice = e.target.closest('[data-todo-choice]');
    if (choice) {
      const [id, i] = choice.dataset.todoChoice.split(':');
      const t = S.todos.find(x => x.id === id); if (!t || t.done) return;
      const noteEl = [...body.querySelectorAll('[data-note-id]')].find(x => x.dataset.noteId === id);
      const note = (noteEl?.value || '').trim();
      if (Number(i) > 0 && !note && t.options.length > 1) { noteEl?.focus(); noteEl.style.borderColor = '#c25b47'; return; }
      const r = await post('/api/answer', { id, choice: Number(i), note });
      if (!r.ok) { alert(r.error || '没有提交成功'); return; }
      await refreshState(); renderTeam(); return;
    }
    const taskBtn = e.target.closest('[data-task-action]');
    if (taskBtn) {
      const [action, id, revision] = taskBtn.dataset.taskAction.split(':');
      await taskAction(action, id, Number(revision)); return;
    }
    const interrupt = e.target.closest('[data-interrupt]');
    if (interrupt) {
      if (!confirm('请求停止当前轮次？已执行的操作不会撤销，后续排队消息仍会处理。')) return;
      const r = await post('/api/interrupt', { sid: interrupt.dataset.interrupt });
      alert(r.ok ? '已发送中断请求，请核对执行结果。' : (r.error || '请求失败')); return;
    }
    const projectBtn = e.target.closest('[data-project-id]');
    if (projectBtn) { selectedProject = projectBtn.dataset.projectId; renderTeam(); return; }
    const restore = e.target.closest('[data-restore]');
    if (restore) {
      const r = await post('/api/bot/open', { name: restore.dataset.restore });
      if (!r.ok) { alert(r.error || '恢复失败'); return; }
      await refreshState(); renderTeam(); return;
    }
    const scheduleBtn = e.target.closest('[data-schedule-op]');
    if (scheduleBtn) {
      const [id, op] = scheduleBtn.dataset.scheduleOp.split(':');
      if (op === 'delete' && !confirm('移除这条规则？')) return;
      const r = await post('/api/team', { action: op, id });
      if (!r.ok) { alert(r.error || '操作失败'); return; }
      await refreshState(); renderTeam();
    }
  });
  dialog.addEventListener('cancel', e => { /* Escape closes natively */ });
  window.openTeam = openTeam;
  window.renderTeam = renderTeam;
})();
