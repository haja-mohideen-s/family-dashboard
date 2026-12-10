import { CALENDAR_KINDS, compareEvents, eventCovers, type CalendarEvent, type CalendarKind } from '../../src/lib/core/calendar';
import { addDays, isIsoDate, isTime, sgToUtc, type IsoDate } from '../../src/lib/core/dates';
import type { SchoolPeriod } from '../../src/lib/core/school';
import { newEvent } from '../calendar/gateway';
import { GoogleCalendarGateway } from '../calendar/google';
import { syncSchoolPeriod } from '../calendar/writer';
import { all, update } from '../db';
import { isDemo } from '../env';
import { logChange, type Ctx } from '../context';
import { ensureNotSensitive, intList, oneOf, optStr, str, UserError, type Body } from '../http';

export interface CalendarView {
	events: CalendarEvent[];
	reachable: boolean;
	/** When Google can't be reached: the time of the copy shown. */
	staleSince: string | null;
}

/** All four calendars for [from, to), falling back to the last good copy. */
export async function calendarRange(ctx: Ctx, from: IsoDate, to: IsoDate, kinds: CalendarKind[] = CALENDAR_KINDS): Promise<CalendarView> {
	try {
		const events = await ctx.cal.list(from, to, kinds);
		return { events: events.sort(compareEvents), reachable: true, staleSince: null };
	} catch (e) {
		console.warn('Calendar read failed', e instanceof Error ? e.message : e);
		const last = isDemo(ctx.env) ? { events: [], at: null } : GoogleCalendarGateway.lastGood(from, to, kinds);
		return { events: last.events, reachable: false, staleSince: last.at ? new Date(last.at).toISOString() : null };
	}
}

export function eventsOn(events: CalendarEvent[], day: IsoDate): CalendarEvent[] {
	return events.filter((e) => eventCovers(e, day));
}

/** Body: calendar ('family' or 'school'), title, date, endDate?, allDay, startTime?, endTime?, location?, description?, memberIds */
export async function addEvent(ctx: Ctx, b: Body): Promise<CalendarEvent> {
	const calendar = oneOf(b, 'calendar', ['family', 'school'] as const, 'family');
	const title = str(b, 'title', 200);
	if (!title) throw new UserError('Give the event a title.', 400, 'title');
	const description = optStr(b, 'description', 2000);
	const location = optStr(b, 'location', 200);
	ensureNotSensitive(title, 'title');
	ensureNotSensitive(description, 'description');
	const date = b.date;
	if (!isIsoDate(date)) throw new UserError('Pick a date.');
	const allDay = b.allDay === true || !b.startTime;
	let start: string;
	let end: string;
	if (allDay) {
		const last = isIsoDate(b.endDate) && b.endDate >= date ? b.endDate : date;
		start = date;
		end = addDays(last, 1);
	} else {
		if (!isTime(b.startTime)) throw new UserError('Pick a start time.');
		start = sgToUtc(date, b.startTime);
		end = isTime(b.endTime) && b.endTime > b.startTime ? sgToUtc(date, b.endTime) : new Date(Date.parse(start) + 3600_000).toISOString();
	}
	const saved = await ctx.cal.upsert(newEvent({ calendar, title, allDay, start, end, location, description, memberIds: intList(b, 'memberIds') }));
	await logChange(ctx, 'calendar', `added “${title}”`);
	return saved;
}

/** Changes who an event is for. For a repeating event the whole series is tagged. */
export async function tagEvent(ctx: Ctx, kind: CalendarKind, id: string, memberIds: number[]): Promise<void> {
	if (kind === 'holidays') throw new UserError("Public holidays can't be tagged.");
	await ctx.cal.setMembers(kind, id, memberIds);
	await logChange(ctx, 'calendar');
}

export async function deleteEvent(ctx: Ctx, kind: CalendarKind, id: string): Promise<void> {
	if (kind === 'holidays') throw new UserError("Public holidays can't be deleted.");
	const ev = await ctx.cal.get(kind, id);
	if (!ev) return;
	if (ev.source) throw new UserError('This event belongs to a task, fee, trip or the school year. Change it there.');
	await ctx.cal.delete(kind, id);
	await logChange(ctx, 'calendar', `deleted “${ev.title}”`);
}

export async function calendarStatus(ctx: Ctx): Promise<Record<CalendarKind, boolean>> {
	const results = await Promise.all(CALENDAR_KINDS.map((k) => ctx.cal.canReach(k)));
	return Object.fromEntries(CALENDAR_KINDS.map((k, i) => [k, results[i]])) as Record<CalendarKind, boolean>;
}

export function schoolPeriods(ctx: Ctx): Promise<SchoolPeriod[]> {
	return all<SchoolPeriod>(ctx.db, 'SELECT * FROM school_periods ORDER BY start');
}

/** Writes a year's terms and holidays to the School calendar. Safe to run again. */
export async function importSchoolYear(ctx: Ctx, year: number): Promise<number> {
	const periods = (await schoolPeriods(ctx)).filter((p) => p.year === year);
	let written = 0;
	for (const p of periods) {
		const id = await syncSchoolPeriod(ctx.cal, p);
		if (id) {
			written++;
			if (id !== p.schoolEventId) await update(ctx.db, 'school_periods', p.id!, { schoolEventId: id });
		}
	}
	await logChange(ctx, 'calendar', `added the ${year} school terms`);
	return written;
}

/** Public holiday dates in a range, for the trip date picker. */
export async function publicHolidays(ctx: Ctx, from: IsoDate, to: IsoDate): Promise<{ date: IsoDate; name: string }[]> {
	const view = await calendarRange(ctx, from, to, ['holidays']);
	return view.events.map((e) => ({ date: e.start.slice(0, 10), name: e.title }));
}
