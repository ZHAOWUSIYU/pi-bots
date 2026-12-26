// The Markdown basename is the durable key. A display label or Pi session may change.
export function registerSession(member, bot) {
	const previous = member.sessions || [];
	const record = { sid: bot.sid, cwd: bot.cwd || null, connectedAt: bot.lastSeen };
	member.sessions = [record, ...previous.filter(s => s.sid !== bot.sid)].slice(0, 20);
	if (bot.sessionFile) member.sessionFile = bot.sessionFile;
	member.opening = false;
}

export function botState(bot, def, member, team, tasks, pending, todos) {
	const { role, sid } = bot;
	const open = tasks.filter(t => t.role === role && t.status !== "done");
	return {
		identity: { id: role, label: def.label, responsibilities: def.note || null, goal: def.goal || null,
			configuredModel: def.model || null, configuredTools: def.tools ?? null, configuredSkills: def.skills ?? null },
		session: { sid, cwd: bot.cwd || null, state: bot.state, detail: bot.detail || null },
		recentSessions: (member?.sessions || []).filter(s => s.sid !== sid).slice(0, 5),
		pendingMessages: pending.filter(e => e.role === role).length,
		pendingDecisions: todos.filter(t => t.from === role && !t.done).length,
		availableBots: team.filter(b => b.role !== role && !b.removed && b.alive).map(b => b.role),
		budgetRemaining: null,
		openTaskCount: open.length,
		tasks: open.slice(0, 5).map(t => ({
			id: t.id, parentId: t.parentId, projectId: t.projectId, scheduleId: t.scheduleId, revision: t.revision, status: t.status, goal: t.goal.slice(0, 500),
			criteria: t.criteria.slice(0, 500), checkpoint: t.checkpoint?.slice(0, 500) || null,
			requiresHandover: !!t.ownerSid && t.ownerSid !== sid,
			truncated: [t.goal, t.criteria, t.checkpoint].some(v => v?.length > 500)
		}))
	};
}
