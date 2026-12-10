import type { CalendarEvent, CalendarKind } from '../../src/lib/core/calendar';
import type { IsoDate } from '../../src/lib/core/dates';

/** The family's calendars: Google in production, D1 in demo mode. */
export interface CalendarGateway {
	/** Events overlapping [from, to) in Singapore dates; repeating events are expanded. */
	list(from: IsoDate, to: IsoDate, kinds: CalendarKind[]): Promise<CalendarEvent[]>;
	get(kind: CalendarKind, id: string): Promise<CalendarEvent | null>;
	upsert(ev: CalendarEvent): Promise<CalendarEvent>;
	delete(kind: CalendarKind, id: string): Promise<void>;
	setMembers(kind: CalendarKind, id: string, memberIds: number[]): Promise<void>;
	canReach(kind: CalendarKind): Promise<boolean>;
}

export function newEvent(over: Partial<CalendarEvent> & Pick<CalendarEvent, 'calendar' | 'title' | 'start' | 'end'>): CalendarEvent {
	return {
		id: null,
		allDay: false,
		location: null,
		description: null,
		memberIds: [],
		source: null,
		recurrence: null,
		recurringEventId: null,
		...over
	};
}
