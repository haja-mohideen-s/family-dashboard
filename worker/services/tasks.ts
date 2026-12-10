import { isIsoDate, isTime, sgToUtc } from '../../src/lib/core/dates';
import { nextOccurrence, orderTasks, type RepeatRule, type Task } from '../../src/lib/core/tasks';
import { syncTask } from '../calendar/writer';
import { all, first, insert, run, update } from '../db';
import { logChange, requireMember, type Ctx } from '../context';
import { bool, ensureNotSensitive, int, notFound, oneOf, optInt, optStr, str, UserError, type Body } from '../http';

const REPEATS: RepeatRule[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];

/** Open tasks, plus tasks done in the last 14 days. */
export async function listTasks(ctx: Ctx): Promise<Task[]> {
	const since = new Date(Date.parse(ctx.nowIso) - 14 * 86_400_000).toISOString();
	const list = await all<Task>(ctx.db, 'SELECT * FROM tasks WHERE done_at IS NULL OR done_at > ?', since);
	return orderTasks(list, ctx.nowIso);
}

export async function tasksForTrip(ctx: Ctx, tripId: number): Promise<Task[]> {
	return orderTasks(await all<Task>(ctx.db, 'SELECT * FROM tasks WHERE trip_id = ?', tripId), ctx.nowIso);
}

const getTask = (ctx: Ctx, id: number) => first<Task>(ctx.db, 'SELECT * FROM tasks WHERE id = ?', id);

async function writeEvent(ctx: Ctx, t: Task): Promise<void> {
	const id = await syncTask(ctx.cal, t);
	if (id !== t.familyEventId) {
		t.familyEventId = id;
		await update(ctx.db, 'tasks', t.id, { familyEventId: id });
	}
}

/** Body: title, assigneeId, childTagId?, dueDate?, dueTime?, repeat, isImportant, notes?, tripId? */
export async function saveTask(ctx: Ctx, id: number | null, b: Body): Promise<Task> {
	const title = str(b, 'title', 200);
	if (!title) throw new UserError('Give the task a title.', 400, 'title');
	const notes = optStr(b, 'notes');
	ensureNotSensitive(title, 'title');
	ensureNotSensitive(notes, 'notes');
	const assigneeId = int(b, 'assigneeId');
	const assignee = await first<{ role: string }>(ctx.db, 'SELECT role FROM members WHERE id = ?', assigneeId);
	if (assignee?.role !== 'adult') throw new UserError('Assign the task to one of the adults.');
	const dueDateIn = b.dueDate ? String(b.dueDate) : null;
	if (dueDateIn && !isIsoDate(dueDateIn)) throw new UserError('Pick a valid due date.');
	const time = b.dueTime ? String(b.dueTime) : null;
	if (time && !isTime(time)) throw new UserError('Pick a valid time.');
	const repeat = oneOf(b, 'repeat', REPEATS, 'none');
	if (repeat !== 'none' && !dueDateIn) throw new UserError('A repeating task needs a due date.');

	const fields = {
		title,
		assigneeId,
		childTagId: optInt(b, 'childTagId'),
		dueAt: dueDateIn ? sgToUtc(dueDateIn, time ?? '09:00') : null,
		dueAllDay: !!dueDateIn && !time,
		repeat,
		isImportant: bool(b, 'isImportant'),
		notes,
		tripId: optInt(b, 'tripId')
	};

	let taskId: number;
	if (id === null) {
		taskId = await insert(ctx.db, 'tasks', { ...fields, createdAt: ctx.nowIso });
	} else {
		if (!(await getTask(ctx, id))) throw notFound('task');
		await update(ctx.db, 'tasks', id, fields);
		taskId = id;
	}
	const task = (await getTask(ctx, taskId))!;
	await writeEvent(ctx, task);
	await logChange(ctx, 'tasks', `${id === null ? 'added' : 'changed'} “${task.title}”`);
	return task;
}

/** Done or not done. Done on a repeating task creates the next one. */
export async function toggleDone(ctx: Ctx, id: number): Promise<{ isDone: boolean; createdNextId: number | null }> {
	const me = requireMember(ctx);
	const task = await getTask(ctx, id);
	if (!task) throw notFound('task');
	let createdNextId: number | null = null;
	if (task.doneAt) {
		task.doneAt = null;
		task.doneById = null;
	} else {
		task.doneAt = ctx.nowIso;
		task.doneById = me.id;
		const next = nextOccurrence(task, ctx.nowIso);
		if (next) {
			createdNextId = await insert(ctx.db, 'tasks', { ...next });
			await writeEvent(ctx, (await getTask(ctx, createdNextId))!);
		}
	}
	await update(ctx.db, 'tasks', id, { doneAt: task.doneAt, doneById: task.doneById });
	await writeEvent(ctx, task);
	await logChange(ctx, 'tasks', `${task.doneAt ? 'ticked off' : 'reopened'} “${task.title}”`);
	return { isDone: !!task.doneAt, createdNextId };
}

/** Undo of "done": reopens the task and removes the repeat it made. */
export async function undoDone(ctx: Ctx, id: number, createdNextId: number | null): Promise<void> {
	if (createdNextId) await deleteTask(ctx, createdNextId, false);
	const task = await getTask(ctx, id);
	if (!task || !task.doneAt) return;
	task.doneAt = null;
	task.doneById = null;
	await update(ctx.db, 'tasks', id, { doneAt: null, doneById: null });
	await writeEvent(ctx, task);
	await logChange(ctx, 'tasks');
}

export async function deleteTask(ctx: Ctx, id: number, log = true): Promise<void> {
	const task = await getTask(ctx, id);
	if (!task) return;
	if (task.familyEventId) await syncTask(ctx.cal, { ...task, isImportant: false });
	await run(ctx.db, 'DELETE FROM tasks WHERE id = ?', id);
	if (log) await logChange(ctx, 'tasks', `deleted “${task.title}”`);
}
