import { addDays, type IsoDate } from '../../src/lib/core/dates';
import { METHOD_NAMES, money, type Fee } from '../../src/lib/core/fees';
import type { SchoolPeriod } from '../../src/lib/core/school';
import { dueDate, type Task } from '../../src/lib/core/tasks';
import type { Trip } from '../../src/lib/core/trips';
import type { CalendarGateway } from './gateway';
import { newEvent } from './gateway';

/**
 * Writes the events the app owns: deadlines and booked trips (Family), fee due dates (Payments),
 * quarterly goal reviews (Family) and school terms (School). A failure never reaches the user:
 * the id stays empty and the cron catch-up tries again. Each function returns the event id to keep.
 */

async function safely<T>(what: string, fallback: T, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (e) {
		console.warn(`Could not write ${what}:`, e instanceof Error ? e.message : e);
		return fallback;
	}
}

/** An important open task with a date is an all-day event on Family; anything else has none. */
export function syncTask(cal: CalendarGateway, t: Task): Promise<string | null> {
	return safely(`the deadline for task ${t.id}`, t.familyEventId, async () => {
		const date = dueDate(t);
		if (!t.isImportant || t.doneAt || !date) {
			if (t.familyEventId) await cal.delete('family', t.familyEventId);
			return null;
		}
		const saved = await cal.upsert(
			newEvent({
				id: t.familyEventId,
				calendar: 'family',
				title: 'Deadline: ' + t.title,
				allDay: true,
				start: date,
				end: addDays(date, 1),
				memberIds: t.childTagId ? [t.assigneeId, t.childTagId] : [t.assigneeId],
				source: `task:${t.id}`,
				description: t.notes
			})
		);
		return saved.id;
	});
}

export function recurrenceFor(f: Fee): string[] | null {
	if (f.frequency === 'monthly') {
		const day = f.dueDay ?? 1;
		if (day >= 29) {
			// The largest day available up to the due day: 31 → the last day of every month.
			const days = Array.from({ length: day - 27 }, (_, i) => 28 + i).join(',');
			return [`RRULE:FREQ=MONTHLY;BYMONTHDAY=${days};BYSETPOS=-1`];
		}
		return [`RRULE:FREQ=MONTHLY;BYMONTHDAY=${day}`];
	}
	if (f.frequency === 'yearly') return ['RRULE:FREQ=YEARLY'];
	return null;
}

/**
 * One event per fee on Payments, from the open cycle. Monthly and yearly fees are a series;
 * termly and one-off fees are a single event for the next due date, rewritten when paid.
 */
export function syncFee(cal: CalendarGateway, f: Fee): Promise<string | null> {
	return safely(`the Payments event for fee ${f.id}`, f.paymentsEventId, async () => {
		if (f.isArchived || !f.currentDue) {
			if (f.paymentsEventId) await cal.delete('payments', f.paymentsEventId);
			return null;
		}
		const saved = await cal.upsert(
			newEvent({
				id: f.paymentsEventId,
				calendar: 'payments',
				title: `${f.payee}: ${money(f.amountCents)} (${METHOD_NAMES[f.method]}${f.isAutoDebit ? ', auto-debit' : ''})`,
				allDay: true,
				start: f.currentDue,
				end: addDays(f.currentDue, 1),
				memberIds: f.childTagId ? [f.childTagId] : [],
				source: `fee:${f.id}`,
				description: f.purpose || null,
				recurrence: recurrenceFor(f)
			})
		);
		return saved.id;
	});
}

/** A booked trip is a multi-day event on Family. */
export function syncTrip(cal: CalendarGateway, t: Trip): Promise<string | null> {
	return safely(`the event for trip ${t.id}`, t.familyEventId, async () => {
		if (t.status !== 'booked' || !t.start || !t.end) {
			// A finished trip keeps its event as a record.
			if (t.familyEventId && t.status !== 'done') {
				await cal.delete('family', t.familyEventId);
				return null;
			}
			return t.familyEventId;
		}
		const saved = await cal.upsert(
			newEvent({
				id: t.familyEventId,
				calendar: 'family',
				title: `Trip: ${t.name}`,
				location: t.destination || null,
				allDay: true,
				start: t.start,
				end: addDays(t.end, 1),
				memberIds: t.travellerIds,
				source: `trip:${t.id}`
			})
		);
		return saved.id;
	});
}

export function writeGoalReview(cal: CalendarGateway, date: IsoDate): Promise<string | null> {
	return safely(`the goal review for ${date}`, null, async () => {
		const saved = await cal.upsert(
			newEvent({
				calendar: 'family',
				title: 'Family goals review',
				description: "Open Goals in the Family Dashboard and tick off what's done.",
				allDay: true,
				start: date,
				end: addDays(date, 1),
				source: `goal-review:${date}`
			})
		);
		return saved.id;
	});
}

export function syncSchoolPeriod(cal: CalendarGateway, p: SchoolPeriod): Promise<string | null> {
	return safely(`school period ${p.name}`, null, async () => {
		const saved = await cal.upsert(
			newEvent({
				id: p.schoolEventId ?? null,
				calendar: 'school',
				title: p.name,
				allDay: true,
				start: p.start,
				end: addDays(p.end, 1),
				source: `school:${p.year}:${p.name}`
			})
		);
		return saved.id;
	});
}
