import { isIsoDate } from '../../src/lib/core/dates';
import { GOAL_CATEGORIES, goalProgress, nextMilestone, type Goal, type Milestone } from '../../src/lib/core/goals';
import { all, first, insertStmt, run, update, updateStmt } from '../db';
import { logChange, type Ctx } from '../context';
import { ensureNotSensitive, notFound, oneOf, optInt, str, UserError, type Body } from '../http';

export async function listGoals(ctx: Ctx): Promise<Goal[]> {
	const [goals, ms] = await Promise.all([
		all<Omit<Goal, 'milestones'>>(ctx.db, 'SELECT * FROM goals'),
		all<Milestone>(ctx.db, 'SELECT * FROM milestones ORDER BY sort_order, target_date')
	]);
	const list: Goal[] = goals.map((g) => ({ ...g, milestones: ms.filter((m) => m.goalId === g.id) }));
	const key = (g: Goal) => [goalProgress(g) === 1 ? 1 : 0, nextMilestone(g)?.targetDate ?? '9999-12-31'] as const;
	return list.sort((a, b) => {
		const ka = key(a);
		const kb = key(b);
		return ka[0] - kb[0] || (ka[1] < kb[1] ? -1 : ka[1] > kb[1] ? 1 : 0);
	});
}

const date = (v: unknown) => (isIsoDate(v) ? v : null);

/** Body: title, ownerMemberId?, category, targetDate?, why, milestones: [{id?, title, targetDate?, isDone}] */
export async function saveGoal(ctx: Ctx, id: number | null, b: Body): Promise<number> {
	const title = str(b, 'title', 120);
	if (!title) throw new UserError('Give the goal a title.', 400, 'title');
	const why = str(b, 'why', 500);
	ensureNotSensitive(title, 'title');
	ensureNotSensitive(why, 'why');
	const fields = {
		title,
		ownerMemberId: optInt(b, 'ownerMemberId'),
		category: oneOf(b, 'category', GOAL_CATEGORIES, 'family'),
		targetDate: date(b.targetDate),
		why
	};
	let goalId: number;
	if (id === null) {
		const r = await insertStmt(ctx.db, 'goals', fields).run();
		goalId = r.meta.last_row_id as number;
	} else {
		if (!(await first(ctx.db, 'SELECT id FROM goals WHERE id = ?', id))) throw notFound('goal');
		await update(ctx.db, 'goals', id, fields);
		goalId = id;
	}
	const incoming = (Array.isArray(b.milestones) ? (b.milestones as Body[]) : []).filter((m) => typeof m.title === 'string' && m.title.trim()).slice(0, 30);
	const existing = await all<Milestone>(ctx.db, 'SELECT * FROM milestones WHERE goal_id = ?', goalId);
	const keepIds = new Set(incoming.map((m) => m.id).filter((x) => typeof x === 'number'));
	const stmts: D1PreparedStatement[] = existing.filter((m) => !keepIds.has(m.id)).map((m) => ctx.db.prepare('DELETE FROM milestones WHERE id = ?').bind(m.id));
	incoming.forEach((m, i) => {
		const t = str(m, 'title', 120);
		ensureNotSensitive(t, 'milestone');
		const isDone = m.isDone === true;
		const old = existing.find((e) => e.id === m.id);
		const doneAt = isDone ? (old?.isDone ? old.doneAt : ctx.nowIso) : null;
		const row = { goalId, title: t, targetDate: date(m.targetDate), isDone, doneAt, sortOrder: i };
		stmts.push(old ? updateStmt(ctx.db, 'milestones', old.id, row) : insertStmt(ctx.db, 'milestones', row));
	});
	if (stmts.length) await ctx.db.batch(stmts);
	await logChange(ctx, 'goals', `${id === null ? 'added' : 'changed'} the goal “${title}”`);
	return goalId;
}

export async function toggleMilestone(ctx: Ctx, id: number): Promise<void> {
	const m = await first<Milestone>(ctx.db, 'SELECT * FROM milestones WHERE id = ?', id);
	if (!m) return;
	await update(ctx.db, 'milestones', id, { isDone: !m.isDone, doneAt: m.isDone ? null : ctx.nowIso });
	await logChange(ctx, 'goals', `${m.isDone ? 'reopened' : 'ticked off'} “${m.title}”`);
}

export async function deleteGoal(ctx: Ctx, id: number): Promise<void> {
	await ctx.db.batch([ctx.db.prepare('DELETE FROM milestones WHERE goal_id = ?').bind(id), ctx.db.prepare('DELETE FROM goals WHERE id = ?').bind(id)]);
	await logChange(ctx, 'goals');
}
