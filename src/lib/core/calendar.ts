import { addDays, utcToSgDate, type IsoDate } from './dates';

export type CalendarKind = 'family' | 'school' | 'payments' | 'holidays';
export const CALENDAR_KINDS: CalendarKind[] = ['family', 'school', 'payments', 'holidays'];
export const CALENDAR_NAMES: Record<CalendarKind, string> = {
	family: 'Family',
	school: 'School',
	payments: 'Payments',
	holidays: 'Public holidays'
};

/**
 * An event as the app sees it. All-day events use `startDate`/`endDate` (end exclusive);
 * timed events use UTC ISO `start`/`end`.
 */
export interface CalendarEvent {
	id: string | null;
	calendar: CalendarKind;
	title: string;
	allDay: boolean;
	start: string;
	end: string;
	location: string | null;
	description: string | null;
	memberIds: number[];
	source: string | null;
	recurrence: string[] | null;
	recurringEventId: string | null;
}

/** First Singapore date of the event. */
export function eventStartDate(e: Pick<CalendarEvent, 'allDay' | 'start'>): IsoDate {
	return e.allDay ? e.start.slice(0, 10) : utcToSgDate(e.start);
}

/** Last Singapore date the event covers. */
export function eventLastDate(e: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>): IsoDate {
	if (e.allDay) return addDays(e.end.slice(0, 10), -1);
	return utcToSgDate(new Date(Date.parse(e.end) - 1).toISOString());
}

export function eventCovers(e: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>, day: IsoDate): boolean {
	return day >= eventStartDate(e) && day <= eventLastDate(e);
}

/** Order for a day: all-day first, then by start. */
export function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
	if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
	return a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title);
}
