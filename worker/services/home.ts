import { addDays, utcToSgTime } from '../../src/lib/core/dates';
import { nextMilestone, type Goal, type Milestone } from '../../src/lib/core/goals';
import type { Member } from '../../src/lib/core/members';
import { holidayOn, nextTermAfter, type SchoolPeriod } from '../../src/lib/core/school';
import { shortDate } from '../../src/lib/core/dates';
import { dueDate, isDueTodayOrOverdue, type Task } from '../../src/lib/core/tasks';
import { groupTrips } from '../../src/lib/core/trips';
import type { CalendarEvent } from '../../src/lib/core/calendar';
import type { Ctx } from '../context';
import { calendarRange, eventsOn, schoolPeriods } from './calendar';
import { feeBoard, type FeeRow } from './fees';
import { listGoals } from './goals';
import { listMembers } from './members';
import { listTasks } from './tasks';
import { listTrips, type TripSummary } from './trips';

export interface HomeModel {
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

export function schoolLine(periods: SchoolPeriod[], today: string): string | null {
	const holiday = holidayOn(periods, today);
	if (!holiday) return null;
	const next = nextTermAfter(periods, today);
	return next ? `${holiday.name}. School reopens ${shortDate(next.start)}.` : holiday.name;
}

/** Everything Home and the wall show, in one read. */
export async function buildHome(ctx: Ctx): Promise<HomeModel> {
	const today = ctx.today;
	const [members, view, periods, tasks, board, goals, trips] = await Promise.all([
		listMembers(ctx),
		calendarRange(ctx, today, addDays(today, 2)),
		schoolPeriods(ctx),
		listTasks(ctx),
		feeBoard(ctx),
		listGoals(ctx),
		listTrips(ctx)
	]);
	const todays = eventsOn(view.events, today);
	const step = goals
		.map((g) => ({ g, m: nextMilestone(g) }))
		.filter((x): x is { g: Goal; m: Milestone } => !!x.m)
		.sort((a, b) => ((a.m.targetDate ?? '9999') < (b.m.targetDate ?? '9999') ? -1 : 1))[0];
	const next = groupTrips(trips, today).upcoming[0];
	const openTasks = next ? tasks.filter((t) => t.tripId === next.id && !t.doneAt).length : 0;
	const weekEnd = addDays(today, 7);
	return {
		today,
		nowTime: utcToSgTime(ctx.nowIso),
		schoolLine: schoolLine(periods, today),
		members,
		allDay: todays.filter((e) => e.allDay),
		timed: todays.filter((e) => !e.allDay),
		tomorrow: eventsOn(view.events, addDays(today, 1)),
		dueTasks: tasks.filter((t) => isDueTodayOrOverdue(t, ctx.nowIso)),
		deadlines: tasks
			.filter((t) => t.isImportant && !t.doneAt && (dueDate(t) ?? '') >= today)
			.sort((a, b) => ((a.dueAt ?? '') < (b.dueAt ?? '') ? -1 : 1))
			.slice(0, 3),
		fees: board.fees.filter((f) => f.state === 'awaiting' || f.state === 'overdue' || (f.state === 'duesoon' && (f.currentDue ?? '') <= weekEnd)),
		nextStep: step ? { goal: { id: step.g.id, title: step.g.title, ownerMemberId: step.g.ownerMemberId }, milestone: step.m } : null,
		nextTrip: next ? { ...next, openTasks } : null,
		calendarReachable: view.reachable,
		staleSince: view.staleSince
	};
}
