import { nextReview } from '../src/lib/core/goals';
import type { Fee } from '../src/lib/core/fees';
import type { Task } from '../src/lib/core/tasks';
import { syncFee, syncTask, syncTrip, writeGoalReview } from './calendar/writer';
import { all, first, run, update } from './db';
import type { Ctx } from './context';
import { pruneOld } from './services/spending';
import { getTrip } from './services/trips';

/**
 * Runs every 15 minutes from the Cron Trigger. Each job is safe to run again: calendar work only
 * touches rows without an event id, the goal review records a job run, and spending only keeps
 * the last 12 months.
 */
export async function runJobs(ctx: Ctx): Promise<void> {
	for (const [name, job] of [
		['calendar-catch-up', calendarCatchUp],
		['goal-review', goalReview],
		['tidy', tidy],
		['spending-retention', pruneOld]
	] as const) {
		try {
			await job(ctx);
		} catch (e) {
			console.error(`Job ${name} failed`, e);
		}
	}
}

/** Writes calendar events that failed earlier: deadlines, fees and booked trips without an event id. */
export async function calendarCatchUp(ctx: Ctx): Promise<void> {
	const tasks = await all<Task>(ctx.db, 'SELECT * FROM tasks WHERE is_important = 1 AND done_at IS NULL AND due_at IS NOT NULL AND family_event_id IS NULL LIMIT 10');
	for (const t of tasks) {
		const id = await syncTask(ctx.cal, t);
		if (id) await update(ctx.db, 'tasks', t.id, { familyEventId: id });
	}
	const fees = await all<Fee>(ctx.db, 'SELECT * FROM fees WHERE is_archived = 0 AND current_due IS NOT NULL AND payments_event_id IS NULL LIMIT 10');
	for (const f of fees) {
		const id = await syncFee(ctx.cal, f);
		if (id) await update(ctx.db, 'fees', f.id, { paymentsEventId: id });
	}
	const trips = await all<{ id: number }>(ctx.db, "SELECT id FROM trips WHERE status = 'booked' AND family_event_id IS NULL LIMIT 5");
	for (const { id } of trips) {
		const t = await getTrip(ctx, id);
		if (!t) continue;
		const eventId = await syncTrip(ctx.cal, t);
		if (eventId) await update(ctx.db, 'trips', id, { familyEventId: eventId });
	}
}

/** Makes sure the next quarterly goal review (1 Jan, 1 Apr, 1 Jul, 1 Oct) is on Family. */
export async function goalReview(ctx: Ctx): Promise<void> {
	const next = nextReview(ctx.today);
	if (await first(ctx.db, "SELECT job FROM job_runs WHERE job = 'goal-review' AND period_key = ?", next)) return;
	if (!(await first(ctx.db, 'SELECT id FROM goals LIMIT 1'))) return;
	if (!(await writeGoalReview(ctx.cal, next))) return;
	await run(ctx.db, "INSERT INTO job_runs (job, period_key, at) VALUES ('goal-review', ?, ?)", next, ctx.nowIso);
}

/** Deletes expired codes, OAuth states and pairing attempts, and changes older than 2 days. */
export async function tidy(ctx: Ctx): Promise<void> {
	const twoDays = new Date(Date.parse(ctx.nowIso) - 2 * 86_400_000).toISOString();
	const hour = new Date(Date.parse(ctx.nowIso) - 3600_000).toISOString();
	await ctx.db.batch([
		ctx.db.prepare('DELETE FROM wall_pairing_codes WHERE expires_at < ?').bind(ctx.nowIso),
		ctx.db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(ctx.nowIso),
		ctx.db.prepare('DELETE FROM pair_attempts WHERE at < ?').bind(hour),
		// Keep the newest row so polling ids never go backwards.
		ctx.db.prepare('DELETE FROM changes WHERE at < ? AND id < (SELECT MAX(id) FROM changes)').bind(twoDays)
	]);
}
