// Small, inspectable Bot profiles. Not a transcript index or a memory-rag adapter.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const labels = new Map([['name', '称呼'], ['timezone', '时区']]);
const kinds = ['memory', 'lesson'];
const fail = error => ({ ok: false, error });
const normalize = text => text.trim().replace(/[。.!！]+$/u, '').trim();

// Only unambiguous requests from the human chat composer are handled locally.
// Do not interpret forwarded text, task instructions or other agents' messages.
export function memoryRequest(input) {
	if (typeof input !== 'string') return null;
	const text = input.trim();
	if (/^(?:你(?:都|还)?记得(?:关于我(?:的)?)?(?:哪些事(?:情)?|什么)|你(?:都|还)?记住了什么|查看记忆)[?？。]?$/.test(text)) return { action: 'list' };
	const edit = text.match(/^(?:请)?(?:修改记忆|把记忆)[：:,，\s]+(.+?)\s*改[成为]\s*(.+)$/);
	if (edit) return { action: 'editText', previous: edit[1], text: edit[2] };
	const m = text.match(/^(?:请)?(?:帮我)?(记住这条经验|记住经验|记住|记一下|忘记|忘掉)[：:,，\s]+([\s\S]+)$/);
	if (!m) return null;
	if (m[1].startsWith('忘')) return { action: 'forgetText', text: m[2] };
	return { action: 'add', kind: m[1].endsWith('经验') ? 'lesson' : 'memory', text: m[2] };
}

function validProfile(key, value) {
	if (key === 'name') return /^[\p{L}\p{M}\p{N} .·_-]{1,40}$/u.test(value);
	if (key !== 'timezone' || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(value)) return false;
	try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
}

export function openBotMemory(dir) {
	const file = path.join(dir, 'bot-profiles-v1.json');
	// Fail closed on unreadable data. Never replace a damaged file with an empty one.
	const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
	let rows = Array.isArray(saved) ? saved : saved.rows;
	let receipts = new Map(Array.isArray(saved) ? [] : saved.receipts || []);
	let staged = null;
	if (!Array.isArray(rows) || rows.some(r => !r?.id || typeof r.text !== 'string' ||
		!(r.scope === 'shared' ? validProfile(r.kind, r.text) : r.scope === 'private' && kinds.includes(r.kind) && r.role))) {
		throw Error('Invalid Bot profiles file');
	}
	function commit(next, nextReceipts = receipts) {
		if (staged) { staged.rows = next; return; }
		const tmp = file + '.tmp';
		fs.writeFileSync(tmp, JSON.stringify(nextReceipts.size ? {rows:next,receipts:[...nextReceipts]} : next), { mode: 0o600 });
		fs.renameSync(tmp, file);
		rows = next; receipts = nextReceipts;
	}
	function list(role) {
		return rows.filter(r => r.scope === 'private' && r.role === role || r.scope === 'shared');
	}
	function change(role, data, source = 'user') {
		const { action, kind, id, version } = data;
		const text = typeof data.text === 'string' ? data.text.trim() : '';
		const mine = list(role);
		if (source === 'bot' && action !== 'add') return fail('Bot 只能添加自己的记忆');
		if (action === 'list') return { ok: true, rows: mine };
		if (action === 'forgetText' || action === 'editText') {
			const wanted = action === 'editText' ? data.previous : text;
			const matches = typeof wanted === 'string' ? mine.filter(r => r.scope === 'private' && normalize(r.text) === normalize(wanted)) : [];
			if (matches.length !== 1) return fail('没有唯一匹配，未改动。请打开「记忆」查看。');
			return change(role, { action: action === 'editText' ? 'edit' : 'forget', id: matches[0].id, version: matches[0].version, text });
		}
		const shared = action === 'profile';
		const old = shared ? mine.find(r => r.scope === 'shared' && r.kind === kind) : mine.find(r => r.id === id);
		if (['edit','forget'].includes(action) || shared) {
			if ((!shared && !old) || (shared && old && old.id !== id) || (old?.version ?? 0) !== version) return fail('记录已变更，请重新打开记忆后再试');
			if ((shared || old?.scope === 'shared') && data.confirmAll !== true) return fail('请确认影响所有 Bot');
			if (action === 'forget') {
				commit(rows.filter(r => r !== old));
				return { ok: true, message: '已忘记' };
			}
			if (!shared && old.scope === 'shared') return fail('请通过共享信息修改');
		} else if (action !== 'add' || id !== undefined) return fail('无效操作');
		if (!normalize(text) || text.length > 500) return fail('请输入 1–500 字的内容');
		if (shared && !validProfile(kind, text)) return fail('仅支持称呼或有效时区，如 Asia/Shanghai');
		const type = old?.kind ?? kind;
		if (!shared && !kinds.includes(type)) return fail('未知记忆类型');
		if (!shared && mine.some(r => r !== old && r.scope === 'private' && normalize(r.text) === normalize(text))) {
			return old ? fail('已有相同的记忆') : { ok: true, message: '已经记过了' };
		}
		const item = { id: old?.id ?? randomUUID(), version: (old?.version || 0) + 1, at: Date.now(),
			scope: shared ? 'shared' : 'private', ...(shared ? {} : { role }), kind: type, text, source };
		commit([item, ...rows.filter(r => r !== old)]);
		return { ok: true, message: shared ? '已对所有 Bot 生效' : old ? '已修改' : '已记住' };
	}
	// Bound each turn's context. Shared fields are always present; favor matching
	// records, then recent ones. Never let one long note crowd out the profile.
	function context(role, prompt = '') {
		const mine = list(role);
		const tokens = s => {
			const out = new Set(s.toLowerCase().match(/[a-z0-9_-]{3,}/g) || []);
			for (const m of s.matchAll(/(?=([\u3400-\u9fff]{2}))/g)) out.add(m[1]);
			return out;
		};
		const query = tokens(prompt.slice(0, 2000));
		const profile = Object.fromEntries(mine.filter(r => r.scope === 'shared').map(r => [labels.get(r.kind), r.text]));
		const ranked = mine.filter(r => r.scope === 'private').map(r => ({ r,
			score: [...tokens(r.text)].filter(t => query.has(t)).length })).sort((a,b) => b.score - a.score);
		const notes = [];
		let budget = 1800;
		for (const { r } of ranked) {
			if (notes.length === 10) break;
			if (r.text.length > budget) continue;
			notes.push({ kind: r.kind, text: r.text });
			budget -= r.text.length;
		}
		return { profile, notes };
	}
	function chat(role, data, request) {
		if(!request)return data.action==='list'?{ok:true,open:true}:change(role,data);
		const prior=receipts.get(request.id);
		if(prior) return prior.digest===request.digest ? {...prior.result,duplicate:true} : fail('请求标识已用于另一条记忆操作');
		staged={rows};
		let result,next;
		try { result=data.action==='list'?{ok:true,open:true}:change(role,data);next=staged.rows; }
		finally { staged=null; }
		if(result.ok)commit(next,new Map(receipts).set(request.id,{digest:request.digest,result}));
		return result;
	}
	return { change, context, chat, hasRequest: id=>receipts.has(id) };
}
