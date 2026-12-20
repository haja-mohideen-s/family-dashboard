import { Hono, type Context } from 'hono';
import { CALENDAR_KINDS, type CalendarKind } from '../src/lib/core/calendar';
import { addDays, isIsoDate } from '../src/lib/core/dates';
import { TRIP_STATUSES, type TripStatus } from '../src/lib/core/trips';
import { endSession, googleCallback, googleStart, newPairingCode, pairDevice, pairWall, safeReturn, startSession, whoIs, type Who } from './auth';
import { all, first, run } from './db';
import { isDemo, type Env } from './env';
import { makeCtx, type Ctx } from './context';
import { intList, UserError, type Body } from './http';
import { runJobs } from './jobs';
import { seedDemo } from './seed';
import * as calendar from './services/calendar';
import * as fees from './services/fees';
import * as goals from './services/goals';
import * as grocery from './services/grocery';
import { buildHome } from './services/home';
import * as members from './services/members';
import * as spending from './services/spending';
import * as tasks from './services/tasks';
import * as trips from './services/trips';
import { buildWidget } from './services/widget';

type Vars = { ctx: Ctx; who: Who };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

let demoReady = false;

app.use('*', async (c, next) => {
	const ctx = makeCtx(c.env, (p) => c.executionCtx.waitUntil(p));
	if (isDemo(c.env) && !demoReady) {
		await seedDemo(ctx);
		demoReady = true;
	}
	// Writes must come from this site: JSON bodies plus a matching Origin header.
	// The widget pairing route sets no cookie and sends back a token, so it needs no Origin.
	if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && new URL(c.req.url).pathname !== '/api/widget/pair') {
		const origin = c.req.header('origin');
		if (!origin || origin !== new URL(c.req.url).origin) return c.json({ error: 'This request came from another site.' }, 403);
	}
	const who = await whoIs(c, ctx);
	ctx.member = who.member;
	c.set('ctx', ctx);
	c.set('who', who);
	await next();
	c.header('cache-control', 'no-store');
});

app.onError((err, c) => {
	if (err instanceof UserError) return c.json({ error: err.message, field: err.field }, err.status as 400);
	console.error(err);
	return c.json({ error: 'Something went wrong. Try again in a moment.' }, 500);
});

/** The signed-in adult's context, or a 401. */
function adult(c: C): Ctx {
	const ctx = c.get('ctx');
	if (!ctx.member) throw new UserError('Sign in to continue.', 401);
	return ctx;
}

/** An adult or the paired wall tablet (read-only). */
function viewer(c: C): Ctx {
	const who = c.get('who');
	if (!who.member && !who.wallDeviceId) throw new UserError('Sign in to continue.', 401);
	return c.get('ctx');
}

async function body(c: C): Promise<Body> {
	if (!c.req.header('content-type')?.includes('application/json')) throw new UserError('Send JSON.', 415);
	const b = await c.req.json().catch(() => null);
	if (!b || typeof b !== 'object' || Array.isArray(b)) throw new UserError('Send a JSON object.');
	return b as Body;
}

const id = (c: C, name = 'id') => {
	const n = Number(c.req.param(name));
	if (!Number.isInteger(n) || n <= 0) throw new UserError('Not found.', 404);
	return n;
};

const kind = (c: C): CalendarKind => {
	const k = c.req.param('kind') as CalendarKind;
	if (!CALENDAR_KINDS.includes(k)) throw new UserError('Not found.', 404);
	return k;
};

const ok = (c: C) => c.json({ ok: true });

// --- Sign-in ---

app.get('/auth/google', (c) => googleStart(c, c.get('ctx')));
app.get('/auth/callback', (c) => googleCallback(c, c.get('ctx')));
app.post('/auth/logout', (c) => {
	endSession(c);
	return ok(c);
});

/** Demo mode only: sign in as one of the sample adults. */
app.post('/auth/demo', async (c) => {
	if (!isDemo(c.env)) throw new UserError('Not found.', 404);
	const b = await body(c);
	const m = await first<{ id: number; googleEmail: string }>(c.env.DB, "SELECT * FROM members WHERE id = ? AND role = 'adult'", b.memberId);
	if (!m) throw new UserError('Pick one of the adults.');
	await startSession(c, c.env, m.id, m.googleEmail);
	return c.json({ ok: true, return: safeReturn(typeof b.return === 'string' ? b.return : '/') });
});

app.get('/api/me', async (c) => {
	const who = c.get('who');
	const ctx = c.get('ctx');
	const demo = isDemo(c.env);
	return c.json({
		member: who.member,
		wall: !who.member && !!who.wallDeviceId,
		setupEmail: who.setupEmail,
		demo,
		demoAdults: demo && !who.member ? await all(ctx.db, "SELECT id, name, colour FROM members WHERE role = 'adult' ORDER BY sort_order") : undefined
	});
});

app.post('/api/setup', async (c) => {
	const who = c.get('who');
	const ctx = c.get('ctx');
	if (!who.setupEmail) throw new UserError('Only the admin can set up the family.', 403);
	const b = await body(c);
	await members.setUpFamily(ctx, b.members as Body[]);
	const me = await members.findAdultByEmail(ctx, who.setupEmail);
	if (me) await startSession(c, c.env, me.id, who.setupEmail);
	else endSession(c);
	return c.json({ ok: true, signedIn: !!me });
});

// --- Live lists ---

app.get('/api/changes', async (c) => {
	const ctx = viewer(c);
	const after = Number(c.req.query('after') ?? 0) || 0;
	const last = (await first<{ id: number | null }>(ctx.db, 'SELECT MAX(id) AS id FROM changes'))?.id ?? 0;
	const items =
		after > 0 && last > after
			? await all<{ id: number; topic: string; byMemberId: number | null; summary: string | null }>(ctx.db, 'SELECT id, topic, by_member_id, summary FROM changes WHERE id > ? ORDER BY id LIMIT 50', after)
			: [];
	return c.json({ last, items });
});

// --- Home and calendar ---

app.get('/api/home', async (c) => c.json(await buildHome(viewer(c))));

app.get('/api/members', async (c) => c.json(await members.listMembers(adult(c))));
app.put('/api/members/:id', async (c) => {
	await members.updateMember(adult(c), id(c), await body(c));
	return ok(c);
});

app.get('/api/calendar', async (c) => {
	const ctx = adult(c);
	const from = c.req.query('from');
	const to = c.req.query('to');
	if (!isIsoDate(from) || !isIsoDate(to) || to <= from || to > addDays(from, 62)) throw new UserError('Pick a range of up to 62 days.');
	return c.json(await calendar.calendarRange(ctx, from, to));
});
app.post('/api/calendar/events', async (c) => c.json(await calendar.addEvent(adult(c), await body(c))));
app.put('/api/calendar/:kind/:eventId/members', async (c) => {
	await calendar.tagEvent(adult(c), kind(c), c.req.param('eventId'), intList(await body(c), 'memberIds'));
	return ok(c);
});
app.delete('/api/calendar/:kind/:eventId', async (c) => {
	await calendar.deleteEvent(adult(c), kind(c), c.req.param('eventId'));
	return ok(c);
});

app.get('/api/school', async (c) => {
	const ctx = adult(c);
	const [periods, holidays] = await Promise.all([calendar.schoolPeriods(ctx), calendar.publicHolidays(ctx, addDays(ctx.today, -31), addDays(ctx.today, 62))]);
	return c.json({ periods, holidays });
});
app.get('/api/holidays', async (c) => {
	const ctx = adult(c);
	const from = c.req.query('from');
	if (!isIsoDate(from)) throw new UserError('Pick a month.');
	return c.json(await calendar.publicHolidays(ctx, from, addDays(from, 62)));
});
app.post('/api/school/import', async (c) => {
	const b = await body(c);
	const year = Number(b.year);
	if (!Number.isInteger(year)) throw new UserError('Pick a year.');
	return c.json({ written: await calendar.importSchoolYear(adult(c), year) });
});

// --- Tasks ---

app.get('/api/tasks', async (c) => c.json(await tasks.listTasks(adult(c))));
app.post('/api/tasks', async (c) => c.json(await tasks.saveTask(adult(c), null, await body(c))));
app.put('/api/tasks/:id', async (c) => c.json(await tasks.saveTask(adult(c), id(c), await body(c))));
app.post('/api/tasks/:id/done', async (c) => c.json(await tasks.toggleDone(adult(c), id(c))));
app.post('/api/tasks/:id/undo', async (c) => {
	const b = await body(c);
	await tasks.undoDone(adult(c), id(c), typeof b.createdNextId === 'number' ? b.createdNextId : null);
	return ok(c);
});
app.delete('/api/tasks/:id', async (c) => {
	await tasks.deleteTask(adult(c), id(c));
	return ok(c);
});

// --- Grocery ---

app.get('/api/grocery', async (c) => c.json(await grocery.listGrocery(adult(c))));
app.post('/api/grocery', async (c) => {
	const b = await body(c);
	return c.json(await grocery.addGrocery(adult(c), String(b.text ?? ''), b.category));
});
app.put('/api/grocery/:id', async (c) => {
	await grocery.changeGrocery(adult(c), id(c), await body(c));
	return ok(c);
});
app.post('/api/grocery/clear', async (c) => c.json({ removed: await grocery.clearChecked(adult(c)) }));
app.delete('/api/grocery/:id', async (c) => {
	await grocery.deleteGrocery(adult(c), id(c));
	return ok(c);
});

// --- Fees ---

app.get('/api/fees', async (c) => c.json(await fees.feeBoard(adult(c))));
app.post('/api/fees', async (c) => c.json(await fees.saveFee(adult(c), null, await body(c))));
app.put('/api/fees/:id', async (c) => c.json(await fees.saveFee(adult(c), id(c), await body(c))));
app.post('/api/fees/:id/paid', async (c) => c.json(await fees.payFee(adult(c), id(c))));
app.post('/api/fees/:id/not-yet', async (c) => {
	await fees.notYet(adult(c), id(c));
	return ok(c);
});
app.post('/api/fees/:id/archive', async (c) => {
	await fees.archiveFee(adult(c), id(c));
	return ok(c);
});
app.post('/api/payments/:id/undo', async (c) => {
	await fees.undoPayment(adult(c), id(c));
	return ok(c);
});

// --- Goals ---

app.get('/api/goals', async (c) => c.json(await goals.listGoals(adult(c))));
app.post('/api/goals', async (c) => c.json({ id: await goals.saveGoal(adult(c), null, await body(c)) }));
app.put('/api/goals/:id', async (c) => c.json({ id: await goals.saveGoal(adult(c), id(c), await body(c)) }));
app.delete('/api/goals/:id', async (c) => {
	await goals.deleteGoal(adult(c), id(c));
	return ok(c);
});
app.post('/api/milestones/:id/toggle', async (c) => {
	await goals.toggleMilestone(adult(c), id(c));
	return ok(c);
});

// --- Trips ---

app.get('/api/trips', async (c) => c.json(await trips.listTrips(adult(c))));
app.get('/api/trips/:id', async (c) => c.json(await trips.tripDetail(adult(c), id(c))));
app.post('/api/trips', async (c) => c.json({ id: await trips.createTrip(adult(c), await body(c)) }));
app.put('/api/trips/:id', async (c) => {
	await trips.updateTrip(adult(c), id(c), await body(c));
	return ok(c);
});
app.post('/api/trips/:id/status', async (c) => {
	const b = await body(c);
	if (!TRIP_STATUSES.includes(b.status as TripStatus)) throw new UserError('Pick a status.');
	await trips.setTripStatus(adult(c), id(c), b.status as TripStatus);
	return ok(c);
});
app.delete('/api/trips/:id', async (c) => {
	await trips.deleteTrip(adult(c), id(c));
	return ok(c);
});
app.post('/api/trips/:id/packing', async (c) => {
	await trips.addPacking(adult(c), id(c), String((await body(c)).name ?? ''));
	return ok(c);
});
app.post('/api/trips/:id/bookings', async (c) => {
	await trips.addBooking(adult(c), id(c), await body(c));
	return ok(c);
});
app.delete('/api/bookings/:id', async (c) => {
	await trips.removeBooking(adult(c), id(c));
	return ok(c);
});
app.post('/api/packing/:id/toggle', async (c) => {
	await trips.togglePacked(adult(c), id(c));
	return ok(c);
});
app.delete('/api/packing/:id', async (c) => {
	await trips.removePacking(adult(c), id(c));
	return ok(c);
});

// --- Spending ---

app.get('/api/spending', async (c) => c.json(await spending.spendingData(adult(c))));
app.post('/api/spending/read', async (c) => c.json(await spending.readStatement(adult(c), await body(c))));
app.post('/api/spending/import', async (c) => c.json(await spending.importRows(adult(c), await body(c))));
app.delete('/api/spending/imports/:id', async (c) => c.json({ removed: await spending.undoImport(adult(c), id(c)) }));
app.put('/api/spending/transactions/:id', async (c) => c.json(await spending.tagTransaction(adult(c), id(c), await body(c))));
app.delete('/api/spending/transactions/:id', async (c) => {
	await spending.deleteTransaction(adult(c), id(c));
	return ok(c);
});
app.post('/api/spending/retag', async (c) => c.json(await spending.retag(adult(c), await body(c))));
app.post('/api/spending/auto-tag', async (c) => c.json(await spending.autoTag(adult(c), await body(c))));
app.post('/api/spending/auto-tag/reset', async (c) => c.json(await spending.resetAutoTags(adult(c), await body(c))));
app.post('/api/spending/tags', async (c) => c.json(await spending.createTag(adult(c), await body(c))));
app.put('/api/spending/tags/:id', async (c) => {
	await spending.updateTag(adult(c), id(c), await body(c));
	return ok(c);
});
app.post('/api/spending/tags/:id/merge', async (c) => {
	await spending.mergeTag(adult(c), id(c), await body(c));
	return ok(c);
});
app.delete('/api/spending/tags/:id', async (c) => {
	await spending.deleteTag(adult(c), id(c));
	return ok(c);
});
app.delete('/api/spending/rules/:id', async (c) => {
	await spending.deleteRule(adult(c), id(c));
	return ok(c);
});

// --- Settings ---

app.get('/api/settings', async (c) => {
	const ctx = adult(c);
	const [status, devices, packing, templates, periods] = await Promise.all([
		calendar.calendarStatus(ctx),
		all(ctx.db, 'SELECT id, name, created_at, last_seen_at FROM wall_devices WHERE revoked_at IS NULL ORDER BY created_at'),
		trips.packingTemplate(ctx),
		trips.preTripTemplates(ctx),
		calendar.schoolPeriods(ctx)
	]);
	return c.json({ calendarStatus: status, devices, packing, templates, periods, demo: isDemo(c.env) });
});
app.post('/api/packing-template', async (c) => {
	await trips.addPacking(adult(c), null, String((await body(c)).name ?? ''));
	return ok(c);
});
app.post('/api/pre-trip-templates', async (c) => {
	await trips.addPreTripTemplate(adult(c), await body(c));
	return ok(c);
});
app.delete('/api/pre-trip-templates/:id', async (c) => {
	await trips.removePreTripTemplate(adult(c), id(c));
	return ok(c);
});
app.post('/api/wall/codes', async (c) => {
	const b = await body(c);
	return c.json(await newPairingCode(adult(c), String(b.name ?? '')));
});
app.post('/api/wall/pair', async (c) => {
	const b = await body(c);
	await pairWall(c, c.get('ctx'), String(b.code ?? ''));
	return ok(c);
});
/** The iPhone widget: trade a pairing code for a read-only token, then read the summary with it. */
app.post('/api/widget/pair', async (c) => {
	const b = await body(c);
	return c.json(await pairDevice(c, c.get('ctx'), String(b.code ?? '')));
});
app.get('/api/widget', async (c) => c.json(await buildWidget(viewer(c))));
app.delete('/api/wall/devices/:id', async (c) => {
	const ctx = adult(c);
	await run(ctx.db, 'UPDATE wall_devices SET revoked_at = ? WHERE id = ?', ctx.nowIso, id(c));
	return ok(c);
});

app.get('/api/healthz', (c) => c.json({ ok: true }));
app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

export default {
	fetch: app.fetch,
	async scheduled(_controller: ScheduledController, env: Env, ectx: ExecutionContext) {
		const ctx = makeCtx(env, (p) => ectx.waitUntil(p));
		ectx.waitUntil(runJobs(ctx));
	}
} satisfies ExportedHandler<Env>;
