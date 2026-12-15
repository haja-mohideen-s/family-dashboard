import type { CalendarEvent } from '../../src/lib/core/calendar';
import { clock, daysUntil, shortDate, utcToSgDate, utcToSgTime } from '../../src/lib/core/dates';
import { money } from '../../src/lib/core/fees';
import type { Member } from '../../src/lib/core/members';
import { dueDate, isOverdue } from '../../src/lib/core/tasks';
import type { Ctx } from '../context';
import { buildHome } from './home';

/** What the iPhone home-screen widget shows: a small, flat summary of Home. Read-only. */
export interface WidgetModel {
	today: string;
	day: string;
	school: string | null;
	events: WidgetEvent[];
	tomorrow: WidgetEvent[];
	tasks: { title: string; who: string; colour: string; overdue: boolean; when: string | null }[];
	deadlines: { title: string; days: number; date: string }[];
	fees: { payee: string; amount: string; due: string; late: boolean }[];
	trip: { name: string; days: number } | null;
	calendarOk: boolean;
}

export interface WidgetEvent {
	title: string;
	/** '7:45 am', or null for all day. */
	time: string | null;
	/** UTC ISO for timed events, so the widget can tell which is next. */
	start: string | null;
	end: string | null;
	who: string;
	colour: string;
}

const INK = '#17212B';

function eventFor(e: CalendarEvent, members: Member[]): WidgetEvent {
	const tagged = members.filter((m) => e.memberIds.includes(m.id));
	const holiday = e.calendar === 'holidays';
	return {
		title: e.title,
		time: e.allDay ? null : clock(utcToSgTime(e.start)),
		start: e.allDay ? null : e.start,
		end: e.allDay ? null : e.end,
		who: holiday ? 'Public holiday' : tagged.length ? tagged.map((m) => m.name).join(' + ') : 'Everyone',
		colour: holiday ? '#C2410C' : (tagged.find((m) => m.role === 'adult') ?? tagged[0])?.colour ?? INK
	};
}

export async function buildWidget(ctx: Ctx): Promise<WidgetModel> {
	const h = await buildHome(ctx);
	const byId = (id: number | null) => h.members.find((m) => m.id === id);
	const timedFirstAllDay = [...h.allDay, ...h.timed];
	return {
		today: h.today,
		day: shortDate(h.today),
		school: h.schoolLine,
		events: timedFirstAllDay.map((e) => eventFor(e, h.members)).slice(0, 12),
		tomorrow: h.tomorrow.map((e) => eventFor(e, h.members)).slice(0, 6),
		tasks: h.dueTasks
			.map((t) => {
				const m = byId(t.assigneeId);
				const overdue = isOverdue(t, ctx.nowIso);
				const date = dueDate(t);
				return {
					title: t.title,
					who: m?.name ?? '',
					colour: m?.colour ?? INK,
					overdue,
					when: overdue && date ? `since ${shortDate(date)}` : t.dueAt && !t.dueAllDay ? clock(utcToSgTime(t.dueAt)) : null
				};
			})
			.sort((a, b) => Number(b.overdue) - Number(a.overdue))
			.slice(0, 12),
		deadlines: h.deadlines.map((t) => {
			const date = t.dueAt ? utcToSgDate(t.dueAt) : h.today;
			return { title: t.title, days: daysUntil(h.today, date), date: shortDate(date) };
		}),
		fees: h.fees.map((f) => ({
			payee: f.payee,
			amount: money(f.amountCents),
			due: f.currentDue ? shortDate(f.currentDue) : '',
			late: f.state === 'overdue' || f.state === 'awaiting'
		})),
		trip: h.nextTrip?.start ? { name: h.nextTrip.name, days: daysUntil(h.today, h.nextTrip.start) } : null,
		calendarOk: h.calendarReachable
	};
}
