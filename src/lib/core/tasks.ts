import { addDays, addMonths, addYears, dayOfWeek, sgToUtc, utcToSgDate, utcToSgTime, type IsoDate } from './dates';

export type RepeatRule = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';

export interface Task {
	id: number;
	title: string;
	assigneeId: number;
	childTagId: number | null;
	/** UTC ISO; null = no due date. */
	dueAt: string | null;
	dueAllDay: boolean;
	reminderAt: string | null;
	repeat: RepeatRule;
	isImportant: boolean;
	notes: string | null;
	doneById: number | null;
	doneAt: string | null;
	tripId: number | null;
	familyEventId: string | null;
	createdAt: string;
}

export const REPEAT_NAMES: Record<RepeatRule, string> = {
	none: 'Does not repeat',
	daily: 'Every day',
	weekdays: 'Weekdays',
	weekly: 'Weekly',
	monthly: 'Monthly',
	yearly: 'Yearly'
};

type Due = Pick<Task, 'dueAt' | 'dueAllDay' | 'doneAt'>;

export function dueDate(t: Pick<Task, 'dueAt'>): IsoDate | null {
	return t.dueAt ? utcToSgDate(t.dueAt) : null;
}

export function isOverdue(t: Due, nowIso: string): boolean {
	if (t.doneAt || !t.dueAt) return false;
	return t.dueAllDay ? utcToSgDate(t.dueAt) < utcToSgDate(nowIso) : t.dueAt < nowIso;
}

export function isDueTodayOrOverdue(t: Due, nowIso: string): boolean {
	if (t.doneAt || !t.dueAt) return false;
	return isOverdue(t, nowIso) || utcToSgDate(t.dueAt) === utcToSgDate(nowIso);
}

/** Overdue first, then by due time, undated last; done tasks last, latest first. */
export function orderTasks<T extends Task>(tasks: T[], nowIso: string): T[] {
	const key = (t: T) => [t.doneAt ? 1 : 0, isOverdue(t, nowIso) ? 0 : 1, t.dueAt ? 0 : 1] as const;
	return [...tasks].sort((a, b) => {
		const ka = key(a);
		const kb = key(b);
		for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
		if ((a.dueAt ?? '') !== (b.dueAt ?? '')) return (a.dueAt ?? '') < (b.dueAt ?? '') ? -1 : 1;
		if ((a.doneAt ?? '') !== (b.doneAt ?? '')) return (a.doneAt ?? '') > (b.doneAt ?? '') ? -1 : 1;
		return a.id - b.id;
	});
}

/** Next due of a repeating task, counted from its due date, not the day it was done. */
export function nextDue(t: Pick<Task, 'dueAt' | 'repeat'>): string | null {
	if (t.repeat === 'none' || !t.dueAt) return null;
	const date = utcToSgDate(t.dueAt);
	const time = utcToSgTime(t.dueAt);
	let next: IsoDate;
	switch (t.repeat) {
		case 'daily':
			next = addDays(date, 1);
			break;
		case 'weekdays': {
			const dow = dayOfWeek(date);
			next = addDays(date, dow === 5 ? 3 : dow === 6 ? 2 : 1);
			break;
		}
		case 'weekly':
			next = addDays(date, 7);
			break;
		case 'monthly':
			next = addMonths(date, 1);
			break;
		case 'yearly':
			next = addYears(date, 1);
			break;
	}
	return sgToUtc(next, time);
}

/** The copy made when a repeating task is done, or null. */
export function nextOccurrence<T extends Task>(t: T, nowIso: string): Omit<T, 'id'> | null {
	const due = nextDue(t);
	if (!due || !t.dueAt) return null;
	const shift = Date.parse(due) - Date.parse(t.dueAt);
	const { id: _id, ...rest } = t;
	return {
		...rest,
		dueAt: due,
		reminderAt: t.reminderAt ? new Date(Date.parse(t.reminderAt) + shift).toISOString() : null,
		doneAt: null,
		doneById: null,
		familyEventId: null,
		createdAt: nowIso
	};
}
