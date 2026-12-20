import type { CalendarEvent } from './core/calendar';
import type { Fee, FeePayment, FeeState, FeeTotals } from './core/fees';
import type { Goal, Milestone } from './core/goals';
import type { Member } from './core/members';
import type { SchoolPeriod } from './core/school';
import type { Task } from './core/tasks';
import type { Booking, PackingItem, PreTripTemplate, Trip } from './core/trips';

export interface Me {
	member: Member | null;
	wall: boolean;
	setupEmail: string | null;
	demo: boolean;
	demoAdults?: { id: number; name: string; colour: string }[];
}

export interface FeeRow extends Fee {
	state: FeeState;
}

export interface FeeBoard {
	fees: FeeRow[];
	payments: (FeePayment & { id: number })[];
	totals: FeeTotals;
}

export interface TripSummary extends Trip {
	bookedCents: number;
	packed: number;
	packingTotal: number;
}

export interface TripDetail {
	trip: Trip;
	bookings: Booking[];
	packing: PackingItem[];
	tasks: Task[];
	bookedCents: number;
}

export interface Home {
	today: string;
	nowTime: string;
	schoolLine: string | null;
	members: Member[];
	allDay: CalendarEvent[];
	timed: CalendarEvent[];
	tomorrow: CalendarEvent[];
	dueTasks: Task[];
	deadlines: Task[];
	fees: FeeRow[];
	nextStep: { goal: Pick<Goal, 'id' | 'title' | 'ownerMemberId'>; milestone: Milestone } | null;
	nextTrip: (TripSummary & { openTasks: number }) | null;
	calendarReachable: boolean;
	staleSince: string | null;
}

export interface CalendarView {
	events: CalendarEvent[];
	reachable: boolean;
	staleSince: string | null;
}

export interface Settings {
	calendarStatus: Record<string, boolean>;
	devices: { id: number; name: string; createdAt: string; lastSeenAt: string | null }[];
	packing: PackingItem[];
	templates: PreTripTemplate[];
	periods: SchoolPeriod[];
	demo: boolean;
}

export interface SchoolInfo {
	periods: SchoolPeriod[];
	holidays: { date: string; name: string }[];
}

export interface SpendingData {
	since: string;
	tags: (import('./core/spending').SpendTag & { count: number })[];
	transactions: import('./core/spending').Txn[];
	rules: import('./core/spending').Rule[];
	imports: { id: number; fileName: string; account: string; added: number; duplicates: number; byMemberId: number | null; at: string }[];
	formats: { signature: string; mapping: import('./core/spending').Mapping | null }[];
	/** Workers AI is set up (false in demo mode: the keyword list is used). */
	ai: boolean;
}
