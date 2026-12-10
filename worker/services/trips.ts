import { addDays, isIsoDate, maxDate, sgToUtc } from '../../src/lib/core/dates';
import { parseMoney } from '../../src/lib/core/fees';
import { bookedCost, TRIP_STATUSES, type Booking, type PackingItem, type PreTripTemplate, type Trip, type TripStatus } from '../../src/lib/core/trips';
import type { Task } from '../../src/lib/core/tasks';
import { syncTrip } from '../calendar/writer';
import { all, first, insert, insertStmt, run, update } from '../db';
import { logChange, requireMember, type Ctx } from '../context';
import { ensureNotSensitive, intList, notFound, oneOf, str, UserError, type Body } from '../http';
import { tasksForTrip } from './tasks';

type TripRow = Omit<Trip, 'travellerIds'>;

export interface TripSummary extends Trip {
	bookedCents: number;
	packed: number;
	packingTotal: number;
}

async function travellers(ctx: Ctx): Promise<Map<number, number[]>> {
	const rows = await all<{ tripId: number; memberId: number }>(ctx.db, 'SELECT * FROM trip_travellers');
	const m = new Map<number, number[]>();
	for (const r of rows) m.set(r.tripId, [...(m.get(r.tripId) ?? []), r.memberId]);
	return m;
}

export async function listTrips(ctx: Ctx): Promise<TripSummary[]> {
	const [trips, who, costs, packing] = await Promise.all([
		all<TripRow>(ctx.db, 'SELECT * FROM trips'),
		travellers(ctx),
		all<{ tripId: number; cents: number }>(ctx.db, 'SELECT trip_id, SUM(cost_cents) AS cents FROM bookings GROUP BY trip_id'),
		all<{ tripId: number; packed: number; total: number }>(ctx.db, 'SELECT trip_id, SUM(is_packed) AS packed, COUNT(*) AS total FROM packing_items WHERE trip_id IS NOT NULL GROUP BY trip_id')
	]);
	return trips.map((t) => ({
		...t,
		travellerIds: who.get(t.id) ?? [],
		bookedCents: costs.find((c) => c.tripId === t.id)?.cents ?? 0,
		packed: packing.find((p) => p.tripId === t.id)?.packed ?? 0,
		packingTotal: packing.find((p) => p.tripId === t.id)?.total ?? 0
	}));
}

export async function getTrip(ctx: Ctx, id: number): Promise<Trip | null> {
	const t = await first<TripRow>(ctx.db, 'SELECT * FROM trips WHERE id = ?', id);
	if (!t) return null;
	const who = await all<{ memberId: number }>(ctx.db, 'SELECT member_id FROM trip_travellers WHERE trip_id = ?', id);
	return { ...t, travellerIds: who.map((w) => w.memberId) };
}

export async function tripDetail(ctx: Ctx, id: number) {
	const trip = await getTrip(ctx, id);
	if (!trip) throw notFound('trip');
	const [bookings, packing, tasks] = await Promise.all([
		all<Booking>(ctx.db, "SELECT * FROM bookings WHERE trip_id = ? ORDER BY coalesce(date, '9999'), id", id),
		all<PackingItem>(ctx.db, 'SELECT * FROM packing_items WHERE trip_id = ? ORDER BY sort_order, id', id),
		tasksForTrip(ctx, id)
	]);
	return { trip, bookings, packing, tasks, bookedCents: bookedCost(bookings) };
}

function readTrip(b: Body) {
	const name = str(b, 'name', 80);
	if (!name) throw new UserError('Give the trip a name.', 400, 'name');
	const destination = str(b, 'destination', 120);
	ensureNotSensitive(name, 'name');
	ensureNotSensitive(destination, 'destination');
	const start = isIsoDate(b.start) ? b.start : null;
	const end = isIsoDate(b.end) ? b.end : null;
	if (start && end && end < start) throw new UserError('The trip ends before it starts.');
	const status = oneOf(b, 'status', TRIP_STATUSES, 'idea');
	if (status === 'booked' && (!start || !end)) throw new UserError('Pick the trip dates before marking it booked.');
	const budgetCents = b.budget === null || b.budget === undefined || b.budget === '' ? null : parseMoney(b.budget as string);
	if (b.budget && budgetCents === null) throw new UserError('Enter the budget in SGD.');
	return { name, destination, start, end, status, budgetCents };
}

async function writeEvent(ctx: Ctx, t: Trip): Promise<void> {
	const id = await syncTrip(ctx.cal, t);
	if (id !== t.familyEventId) {
		t.familyEventId = id;
		await update(ctx.db, 'trips', t.id, { familyEventId: id });
	}
}

async function setTravellers(ctx: Ctx, tripId: number, ids: number[]) {
	await ctx.db.batch([
		ctx.db.prepare('DELETE FROM trip_travellers WHERE trip_id = ?').bind(tripId),
		...ids.map((m) => ctx.db.prepare('INSERT INTO trip_travellers (trip_id, member_id) VALUES (?, ?)').bind(tripId, m))
	]);
}

/** Creates a trip, copying the master packing list and the pre-trip tasks. */
export async function createTrip(ctx: Ctx, b: Body): Promise<number> {
	const me = requireMember(ctx);
	const fields = readTrip(b);
	const id = await insert(ctx.db, 'trips', fields);
	await setTravellers(ctx, id, intList(b, 'travellerIds'));
	const template = await all<PackingItem>(ctx.db, 'SELECT * FROM packing_items WHERE trip_id IS NULL ORDER BY sort_order');
	const stmts = template.map((p) => insertStmt(ctx.db, 'packing_items', { tripId: id, name: p.name, sortOrder: p.sortOrder, isPacked: false }));
	if (fields.start) {
		const adults = await all<{ id: number }>(ctx.db, "SELECT id FROM members WHERE role = 'adult' ORDER BY sort_order");
		const fallback = adults.some((a) => a.id === me.id) ? me.id : adults[0]?.id;
		for (const t of await all<PreTripTemplate>(ctx.db, 'SELECT * FROM pre_trip_templates')) {
			const due = maxDate(addDays(fields.start, -Math.max(t.daysBefore, 0)), ctx.today);
			stmts.push(
				insertStmt(ctx.db, 'tasks', {
					title: `${t.title} (${fields.name})`,
					assigneeId: t.defaultAssigneeId ?? fallback,
					dueAt: sgToUtc(due, '09:00'),
					dueAllDay: true,
					repeat: 'none',
					isImportant: false,
					tripId: id,
					createdAt: ctx.nowIso
				})
			);
		}
	}
	if (stmts.length) await ctx.db.batch(stmts);
	await writeEvent(ctx, (await getTrip(ctx, id))!);
	await logChange(ctx, 'trips', `added the trip ${fields.name}`);
	await logChange(ctx, 'tasks');
	return id;
}

export async function updateTrip(ctx: Ctx, id: number, b: Body): Promise<void> {
	if (!(await getTrip(ctx, id))) throw notFound('trip');
	const fields = readTrip(b);
	await update(ctx.db, 'trips', id, fields);
	await setTravellers(ctx, id, intList(b, 'travellerIds'));
	await writeEvent(ctx, (await getTrip(ctx, id))!);
	await logChange(ctx, 'trips', `changed the trip ${fields.name}`);
}

export async function setTripStatus(ctx: Ctx, id: number, status: TripStatus): Promise<void> {
	const t = await getTrip(ctx, id);
	if (!t) throw notFound('trip');
	if (status === 'booked' && (!t.start || !t.end)) throw new UserError('Pick the trip dates before marking it booked.');
	t.status = status;
	await update(ctx.db, 'trips', id, { status });
	await writeEvent(ctx, t);
	await logChange(ctx, 'trips', `marked ${t.name} ${status}`);
}

export async function deleteTrip(ctx: Ctx, id: number): Promise<void> {
	const t = await getTrip(ctx, id);
	if (!t) return;
	if (t.familyEventId) await syncTrip(ctx.cal, { ...t, status: 'idea' });
	await ctx.db.batch([
		ctx.db.prepare('DELETE FROM tasks WHERE trip_id = ? AND done_at IS NULL').bind(id),
		ctx.db.prepare('DELETE FROM trips WHERE id = ?').bind(id)
	]);
	await logChange(ctx, 'trips', `deleted the trip ${t.name}`);
	await logChange(ctx, 'tasks');
}

export async function togglePacked(ctx: Ctx, itemId: number): Promise<void> {
	await run(ctx.db, 'UPDATE packing_items SET is_packed = 1 - is_packed WHERE id = ?', itemId);
	await logChange(ctx, 'trips');
}

/** Adds to a trip's packing list, or to the master list when tripId is null. */
export async function addPacking(ctx: Ctx, tripId: number | null, name: string): Promise<void> {
	const n = String(name ?? '').trim().slice(0, 80);
	if (!n) return;
	ensureNotSensitive(n, 'name');
	const max = await first<{ m: number | null }>(ctx.db, 'SELECT MAX(sort_order) AS m FROM packing_items WHERE trip_id IS ?', tripId);
	await insert(ctx.db, 'packing_items', { tripId, name: n, sortOrder: (max?.m ?? 0) + 1, isPacked: false });
	await logChange(ctx, 'trips');
}

export async function removePacking(ctx: Ctx, itemId: number): Promise<void> {
	await run(ctx.db, 'DELETE FROM packing_items WHERE id = ?', itemId);
	await logChange(ctx, 'trips');
}

export function packingTemplate(ctx: Ctx): Promise<PackingItem[]> {
	return all<PackingItem>(ctx.db, 'SELECT * FROM packing_items WHERE trip_id IS NULL ORDER BY sort_order');
}

export function preTripTemplates(ctx: Ctx): Promise<PreTripTemplate[]> {
	return all<PreTripTemplate>(ctx.db, 'SELECT * FROM pre_trip_templates ORDER BY days_before DESC');
}

export async function addPreTripTemplate(ctx: Ctx, b: Body): Promise<void> {
	const title = str(b, 'title', 120);
	if (!title) throw new UserError('Say what needs doing.');
	ensureNotSensitive(title, 'title');
	const days = Math.min(365, Math.max(0, Number(b.daysBefore) || 0));
	await insert(ctx.db, 'pre_trip_templates', { title, daysBefore: Math.round(days) });
}

export async function removePreTripTemplate(ctx: Ctx, id: number): Promise<void> {
	await run(ctx.db, 'DELETE FROM pre_trip_templates WHERE id = ?', id);
}

/** Body: type, provider, note?, date?, cost? */
export async function addBooking(ctx: Ctx, tripId: number, b: Body): Promise<void> {
	if (!(await getTrip(ctx, tripId))) throw notFound('trip');
	const type = str(b, 'type', 40);
	const provider = str(b, 'provider', 80);
	const note = str(b, 'note', 300) || null;
	if (!type && !provider) throw new UserError('Say what was booked.');
	ensureNotSensitive(provider, 'provider');
	ensureNotSensitive(note, 'note');
	const costCents = b.cost === null || b.cost === undefined || b.cost === '' ? null : parseMoney(b.cost as string);
	if (b.cost && costCents === null) throw new UserError('Enter the cost in SGD.');
	await insert(ctx.db, 'bookings', { tripId, type, provider, note, date: isIsoDate(b.date) ? b.date : null, costCents });
	await logChange(ctx, 'trips', `added a booking: ${provider || type}`);
}

export async function removeBooking(ctx: Ctx, id: number): Promise<void> {
	await run(ctx.db, 'DELETE FROM bookings WHERE id = ?', id);
	await logChange(ctx, 'trips');
}

export type { Task };
