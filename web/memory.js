// Single-Bot memory float. Lists are fetched only when opened and never streamed to other pages.
(() => {
  const modal = $('memory'), list = $('memoryRows'), search = $('memorySearch');
  const labels = { name: '称呼', timezone: '时区' };
  const kinds = { memory: '记住的事', lesson: '工作经验' };
  let role = '', rows = [], tab = 'memory', editing = null, expanded = null, searchOpen = false, generation = 0, busy = false;
  const btn = (action, label, cls = '') => `<button type="button" data-mem="${action}" class="${cls}">${label}</button>`;
  const shared = r => r.scope === 'shared';
  const privateRows = kind => rows.filter(r => !shared(r) && r.kind === kind);
  const dateOf = t => new Date(t).toLocaleDateString('zh-CN');
  const sourceOf = r => r.source === 'bot' ? name(role) + ' 整理' : r.source === 'user' ? '你告诉它的' : '你添加的';
  function changed() {
    window.dispatchEvent(new CustomEvent('memory-changed', { detail: { role } }));
  }
  function openMemory(target) {
    if (!target || !getBot(target)) return;
    if (typeof clearNotice === 'function') clearNotice();
    generation++;
    if (modal.open) modal.close();
    role = target; rows = []; tab = 'memory'; editing = null; expanded = null; searchOpen = false; search.value = '';
    $('memoryFace').innerHTML = face(getBot(role), 29);
    $('memoryOwner').textContent = name(role);
    $('memoryError').textContent = '';
    paint(); $('memoryRows').innerHTML = '<div class="m-empty">正在读取…</div>';
    modal.showModal(); load();
  }
  async function load() {
    const epoch = generation;
    busy = true; $('memoryError').textContent = '';
    const r = await post('/api/memory', { role, action: 'list' });
    if (epoch !== generation) return;
    busy = false;
    if (!r.ok) { $('memoryError').textContent = r.error || '暂时无法读取记忆'; return; }
    rows = r.rows || []; editing = null; expanded = null; paint();
  }
  function paintTabs() {
    $('memoryTabs').innerHTML = Object.entries(kinds).map(([k, label]) =>
      `<button type="button" role="tab" data-mem="${k}" aria-pressed="${tab === k && tab !== 'profile'}">${label}<span>${privateRows(k).length}</span></button>`).join('');
  }
  function paint() {
    paintTabs();
    const profile = tab === 'profile';
    $('memoryFind').hidden = profile || !searchOpen;
    document.querySelector('#memory [data-mem=add]').hidden = profile;
    const profileBtn = document.querySelector('#memory [data-mem=profile]');
    profileBtn.textContent = profile ? '返回记忆' : '共享称呼和时区';
    $('memoryHint').textContent = profile ? '只有称呼和时区跨 Bot 共享' : `只对 ${name(role)} 生效`;
    const err = $('memoryError'); if (!profile) err.textContent = '';
    if (profile) return paintProfile();
    $('memoryFind').placeholder = '搜索' + kinds[tab];
    const q = search.value.trim().toLowerCase();
    const visible = privateRows(tab).filter(r => !q || r.text.toLowerCase().includes(q));
    const rowsHtml = visible.map(r => {
      const open = r.id === expanded, inEdit = open && editing === r.id;
      const details = `<div class="m-more"><div class="line">${btn('edit:' + r.id, ic('edit', 14) + '修改')}${btn('forget:' + r.id, '忘记', 'm-forget')}</div></div>`;
      return `<div class="m-row ${open ? 'm-expanded' : ''}">${inEdit ? editor(r) : `<button type="button" class="m-read" data-mem="row:${r.id}" aria-expanded="${open}"><span><span class="m-text">${esc(r.text)}</span><small>${esc(sourceOf(r))}<i>·</i>${esc(dateOf(r.at))}</small></span>${ic('next', 16)}</button>${open ? details : ''}`}</div>`;
    }).join('');
    const empty = q ? '没有找到匹配的条目' : tab === 'memory' ? `还没有记忆。试着对 ${name(role)} 说「记住：早报只写变化」。` : '还没有工作经验。可以在聊天里说「记住经验：……」。';
    list.innerHTML = (editing === 'add' ? editor(null) : '') + (rowsHtml || (!editing ? `<div class="m-empty">${empty}</div>` : ''));
    if (editing) {
      const form = $('m-form');
      form.onsubmit = saveNote;
      $('m-body').focus(); $('m-body').setSelectionRange($('m-body').value.length, $('m-body').value.length);
    }
  }
  function editor(row) {
    const prompt = tab === 'lesson' ? '下次遇到类似的事，应该怎么做？' : '希望它记住什么？';
    return `<form id="m-form"><textarea id="m-body" maxlength="500" rows="3" required aria-label="${prompt}" placeholder="${prompt}">${esc(row?.text || '')}</textarea><div class="line"><small class="error" id="m-local-error"></small>${btn('cancel', '取消', 'push')}<button type="submit" class="black">保存</button></div></form>`;
  }
  async function saveNote(e) {
    e.preventDefault();
    const text = $('m-body').value.trim();
    if (!text) { $('m-local-error').textContent = '请先写下内容'; return; }
    if (privateRows(tab).some(r => r.id !== editing && r.text.trim() === text)) { $('m-local-error').textContent = '已经记过这条了'; return; }
    const row = rows.find(r => r.id === editing);
    const body = { role, action: row ? 'edit' : 'add', kind: tab, text };
    if (row) { body.id = row.id; body.version = row.version; }
    const r = await post('/api/memory', body);
    if (!r.ok) { $('m-local-error').textContent = r.error || '保存失败'; return; }
    await load(); changed();
  }
  function paintProfile() {
    const profile = rows.filter(shared);
    list.innerHTML = `<div class="m-empty profileIntro">只有称呼和时区可以共享。保存后，所有个人 Bot（包括以后新建的）都能使用。其他记忆和工作经验不会共享。</div>` +
      Object.entries(labels).map(([kind, title]) => {
        const r = profile.find(x => x.kind === kind);
        return `<form class="memProfile" data-kind="${kind}"><label>${title}<input name="value" required maxlength="${kind === 'name' ? 40 : 64}" placeholder="${kind === 'name' ? '希望怎样称呼你' : '例如 Asia/Shanghai'}" value="${esc(r?.text || '')}"></label><button type="submit" class="memSave">保存共享</button>${r ? btn('forgetShared:' + r.id, '停止共享') : ''}</form>`;
      }).join('');
    list.querySelectorAll('form').forEach(form => form.onsubmit = async e => {
      e.preventDefault();
      const kind = form.dataset.kind, value = String(new FormData(form).get('value') || '').trim();
      if (!value) return;
      if (kind === 'timezone' && !confirm(`把时区「${value}」共享给所有个人 Bot？`)) return;
      const r = profile.find(x => x.kind === kind);
      const res = await post('/api/memory', { role, action: 'profile', kind, id: r?.id, version: r?.version || 0, text: value, confirmAll: true });
      if (!res.ok) { $('memoryError').textContent = res.error || '保存失败'; return; }
      await load(); changed();
    });
  }
  search.oninput = () => { if (tab !== 'profile' && !editing) paint(); };
  modal.onclose = () => { generation++; role = ''; rows = []; editing = null; expanded = null; list.replaceChildren(); search.value = ''; };
  modal.onclick = async e => {
    if (e.target === modal) {
      const box = modal.getBoundingClientRect();
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) modal.close();
      return;
    }
    const el = e.target.closest('[data-mem]'); if (!el) return;
    const [action, id] = el.dataset.mem.split(':');
    if (action === 'close') return modal.close();
    if (busy) return;
    $('memoryError').textContent = '';
    if (action === 'memory' || action === 'lesson') {
      tab = action; editing = null; expanded = null; search.value = ''; paint(); $('memoryRows').scrollTop = 0; return;
    }
    if (action === 'search') {
      if (tab === 'profile') { tab = 'memory'; searchOpen = true; paint(); search.focus(); return; }
      searchOpen = !searchOpen; if (!searchOpen) search.value = ''; paint(); if (searchOpen) search.focus();
      return;
    }
    if (action === 'add') { tab = tab === 'profile' ? 'memory' : tab; search.value = ''; editing = 'add'; expanded = null; paint(); return; }
    if (action === 'row') { expanded = id === expanded ? null : id; editing = null; paint(); return; }
    if (action === 'edit') { expanded = id; editing = id; paint(); return; }
    if (action === 'cancel') { editing = null; paint(); return; }
    if (action === 'forget') {
      const row = rows.find(r => r.id === id);
      if (!row || !confirm(`让 ${name(role)} 忘记这条内容？原聊天记录不会被删除。`)) return;
      const r = await post('/api/memory', { role, action: 'forget', id: row.id, version: row.version });
      if (!r.ok) { $('memoryError').textContent = r.error || '没有删除成功'; return; }
      editing = null; expanded = null; await load(); changed(); return;
    }
    if (action === 'profile') { editing = null; expanded = null; search.value = ''; tab = tab === 'profile' ? 'memory' : 'profile'; paint(); return; }
    if (action === 'forgetShared') {
      const row = rows.find(r => r.id === id);
      if (!row || !confirm(`从所有 Bot 的共享资料中移除「${row.text}」？`)) return;
      const r = await post('/api/memory', { role, action: 'forget', id: row.id, version: row.version, confirmAll: true });
      if (!r.ok) { $('memoryError').textContent = r.error || '没有移除成功'; return; }
      await load(); changed();
    }
  };
  window.openMemory = openMemory;
  window.botMemoryResult = (target, result) => {
    if (result.open) { openMemory(target); return; }
    if (typeof showNotice !== 'function') return;
    const message = result.ok ? `${name(target)} · ${result.message || '已保存'}` : (result.error || '没有保存');
    showNotice(`<span>${esc(message)}</span>${result.ok ? `<button type="button" data-open-memory="${esc(target)}">查看记忆</button>` : ''}`, !result.ok);
    if (result.ok) changed();
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-open-memory]');
    if (el) openMemory(el.dataset.openMemory);
  });
  const init = () => {
    const closeBtn = document.querySelector('#memory [data-mem=close]');
    const searchBtn = document.querySelector('#memory [data-mem=search]');
    if (closeBtn) closeBtn.innerHTML = ic('close', 20);
    if (searchBtn) searchBtn.innerHTML = ic('find', 18);
  };
  init();
})();
