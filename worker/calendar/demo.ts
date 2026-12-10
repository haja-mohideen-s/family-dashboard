import type { CalendarEvent, CalendarKind } from '../../src/lib/core/calendar';
import { addDays, addMonths, addYears, clampDate, parts, sgToUtc, utcToSgDate, utcToSgTime, type IsoDate } from '../../src/lib/core/dates';
import type { CalendarGateway } from './gateway';

/**
 * Demo mode: the calendar kept in D1. Understands the repeat rules the app writes
 * (monthly by day, monthly last-day, yearly, weekly, daily).
 */
export class DemoCalendarGateway implements CalendarGateway {
	constructor(private db: D1Database) {}

	async list(from: IsoDate, to: IsoDate, kinds: CalendarKind[]): Promise<CalendarEvent[]> {
		if (kinds.length === 0) return [];
		const rows = await this.db
			.prepare(`SELECT json FROM demo_events WHERE calendar IN (${kinds.map(() => '?').join(',')})`)
			.bind(...kinds)
			.all<{ json: string }>();
		const out: CalendarEvent[] = [];
		const lo = sgToUtc(from);
		const hi = sgToUtc(to);
		for (const r of rows.results) {
			const ev = JSON.parse(r.json) as CalendarEvent;
			if (ev.recurrence?.length) out.push(...expand(ev, ev.recurrence[0], from, to));
			else if (overlaps(ev, from, to, lo, hi)) out.push(ev);
		}
		return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)));
	}

	async get(_kind: CalendarKind, id: string): Promise<CalendarEvent | null> {
		const r = await this.db.prepare('SELECT json FROM demo_events WHERE id = ?').bind(seriesId(id)).first<{ json: string }>();
		return r ? (JSON.parse(r.json) as CalendarEvent) : null;
	}

	async upsert(ev: CalendarEvent): Promise<CalendarEvent> {
		const stored = { ...ev, id: ev.id ? seriesId(ev.id) : `demo${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}` };
		await this.db
			.prepare('INSERT INTO demo_events (id, calendar, json) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET calendar = excluded.calendar, json = excluded.json')
			.bind(stored.id, stored.calendar, JSON.stringify(stored))
			.run();
		return stored;
	}

	async delete(_kind: CalendarKind, id: string): Promise<void> {
		await this.db.prepare('DELETE FROM demo_events WHERE id = ?').bind(seriesId(id)).run();
	}

	async setMembers(kind: CalendarKind, id: string, memberIds: number[]): Promise<void> {
		const ev = await this.get(kind, id);
		if (ev) await this.upsert({ ...ev, memberIds });
	}

	async canReach(): Promise<boolean> {
		return true;
	}
}

const seriesId = (id: string) => id.split('_')[0];

function overlaps(ev: CalendarEvent, from: IsoDate, to: IsoDate, lo: string, hi: string): boolean {
	return ev.allDay ? ev.start < to && ev.end > from : ev.start < hi && ev.end > lo;
}

function expand(ev: CalendarEvent, rule: string, from: IsoDate, to: IsoDate): CalendarEvent[] {
	const p = Object.fromEntries(
		rule
			.replace('RRULE:', '')
			.split(';')
			.map((x) => x.split('='))
			.filter((x) => x.length === 2)
	) as Record<string, string>;
	const wanted = p.BYMONTHDAY ? Math.max(...p.BYMONTHDAY.split(',').map(Number)) : null;
	const out: CalendarEvent[] = [];
	// Work in Singapore dates; for timed events keep the clock time and the length.
	const startDate = ev.allDay ? ev.start : utcToSgDate(ev.start);
	const time = ev.allDay ? '' : utcToSgTime(ev.start);
	const lengthDays = ev.allDay ? Math.round((Date.parse(ev.end) - Date.parse(ev.start)) / 86_400_000) : 0;
	const lengthMs = Date.parse(ev.end) - Date.parse(ev.start);
	let cursor = startDate;
	const day = wanted ?? parts(startDate)[2];
	for (let i = 0; i < 400 && cursor < to; i++) {
		const endDate = ev.allDay ? addDays(cursor, lengthDays) : utcToSgDate(new Date(Date.parse(sgToUtc(cursor, time)) + lengthMs).toISOString());
		if (endDate >= from) {
			const start = ev.allDay ? cursor : sgToUtc(cursor, time);
			const end = ev.allDay ? endDate : new Date(Date.parse(start) + lengthMs).toISOString();
			if (ev.allDay ? end > from : true) {
				out.push({ ...ev, id: `${ev.id}_${cursor.replace(/-/g, '')}`, start, end, recurringEventId: ev.id, recurrence: null });
			}
		}
		switch (p.FREQ) {
			case 'YEARLY':
				cursor = addYears(cursor, 1);
				break;
			case 'WEEKLY':
				cursor = addDays(cursor, 7);
				break;
			case 'DAILY':
				cursor = addDays(cursor, 1);
				break;
			default: {
				const [y, m] = parts(addMonths(cursor.slice(0, 8) + '01', 1));
				cursor = clampDate(y, m, day);
			}
		}
	}
	return out;
}
