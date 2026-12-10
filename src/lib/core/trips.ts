import { dayNumber, type IsoDate } from './dates';

export type TripStatus = 'idea' | 'planning' | 'booked' | 'done';
export const TRIP_STATUSES: TripStatus[] = ['idea', 'planning', 'booked', 'done'];
export const TRIP_STATUS_NAMES: Record<TripStatus, string> = {
	idea: 'Idea',
	planning: 'Planning',
	booked: 'Booked',
	done: 'Done'
};

export interface Booking {
	id: number;
	tripId: number;
	type: string;
	provider: string;
	note: string | null;
	date: IsoDate | null;
	costCents: number | null;
}

export interface PackingItem {
	id: number;
	tripId: number | null;
	name: string;
	isPacked: boolean;
	sortOrder: number;
}

export interface Trip {
	id: number;
	name: string;
	destination: string;
	start: IsoDate | null;
	end: IsoDate | null;
	status: TripStatus;
	budgetCents: number | null;
	familyEventId: string | null;
	travellerIds: number[];
}

export interface PreTripTemplate {
	id: number;
	title: string;
	daysBefore: number;
	defaultAssigneeId: number | null;
}

export function nights(t: Pick<Trip, 'start' | 'end'>): number | null {
	return t.start && t.end ? dayNumber(t.end) - dayNumber(t.start) : null;
}

export function bookedCost(bookings: Pick<Booking, 'costCents'>[]): number {
	return bookings.reduce((s, b) => s + (b.costCents ?? 0), 0);
}

const isPast = (t: Trip, today: IsoDate) => t.status === 'done' || (t.end !== null && t.end < today);

/** Upcoming booked trips (soonest first), ideas and plans, and past trips (latest first). */
export function groupTrips<T extends Trip>(trips: T[], today: IsoDate): { upcoming: T[]; ideas: T[]; past: T[] } {
	const by = (f: (t: T) => string, dir = 1) => (a: T, b: T) => (f(a) < f(b) ? -dir : f(a) > f(b) ? dir : 0);
	const past = trips.filter((t) => isPast(t, today)).sort(by((t) => t.start ?? '', -1));
	const upcoming = trips.filter((t) => !isPast(t, today) && t.status === 'booked').sort(by((t) => t.start ?? ''));
	const ideas = trips
		.filter((t) => !isPast(t, today) && (t.status === 'idea' || t.status === 'planning'))
		.sort(by((t) => t.start ?? '9999-12-31'));
	return { upcoming, ideas, past };
}
