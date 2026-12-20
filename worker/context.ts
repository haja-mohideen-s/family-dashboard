import { sgToday, type IsoDate } from '../src/lib/core/dates';
import type { Member } from '../src/lib/core/members';
import { DemoCalendarGateway } from './calendar/demo';
import type { CalendarGateway } from './calendar/gateway';
import { GoogleCalendarGateway } from './calendar/google';
import { isDemo, type Env } from './env';

/** What every service needs for one request. */
export interface Ctx {
	env: Env;
	db: D1Database;
	cal: CalendarGateway;
	nowIso: string;
	today: IsoDate;
	/** The signed-in adult, when there is one. */
	member: Member | null;
	/** Work to finish after the response is sent (calendar writes). */
	waitUntil: (p: Promise<unknown>) => void;
}

export function makeCtx(env: Env, waitUntil: (p: Promise<unknown>) => void, now = new Date()): Ctx {
	return {
		env,
		db: env.DB,
		cal: isDemo(env) ? new DemoCalendarGateway(env.DB) : new GoogleCalendarGateway(env),
		nowIso: now.toISOString(),
		today: sgToday(now),
		member: null,
		waitUntil
	};
}

export type Topic = 'tasks' | 'grocery' | 'fees' | 'goals' | 'trips' | 'calendar' | 'members' | 'spending';

/** Adds a row to the changes feed that open screens poll. */
export async function logChange(ctx: Ctx, topic: Topic, summary: string | null = null): Promise<void> {
	await ctx.db
		.prepare('INSERT INTO changes (topic, by_member_id, summary, at) VALUES (?, ?, ?, ?)')
		.bind(topic, ctx.member?.id ?? null, summary, ctx.nowIso)
		.run();
}

export function requireMember(ctx: Ctx): Member {
	if (!ctx.member) throw new Error('Not signed in');
	return ctx.member;
}
