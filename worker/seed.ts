import { addDays, addMonths, parts, sgToUtc, ymd, type IsoDate } from '../src/lib/core/dates';
import { firstDue, type FeeFrequency, type PaymentMethod } from '../src/lib/core/fees';
import { guessCategory } from '../src/lib/core/grocery';
import type { RepeatRule } from '../src/lib/core/tasks';
import { newEvent } from './calendar/gateway';
import { first, insert, insertStmt } from './db';
import type { Ctx } from './context';
import { importSchoolYear, schoolPeriods } from './services/calendar';
import { termStartDates } from './services/fees';
import { calendarCatchUp } from './jobs';
import { seedSpending } from './seedSpending';

/** Demo mode: a believable family and week, dated around today so the screens look alive. */
export async function seedDemo(ctx: Ctx): Promise<void> {
	if (await first(ctx.db, 'SELECT id FROM members LIMIT 1')) return;
	const today = ctx.today;
	const at = (days: number, time = '09:00') => sgToUtc(addDays(today, days), time);
	const now = ctx.nowIso;

	const member = (name: string, colour: string, role: 'adult' | 'child', email: string | null, level: string | null, sortOrder: number) =>
		insert(ctx.db, 'members', { name, colour, role, googleEmail: email, schoolLevel: level, sortOrder });
	const haja = await member('Haja', '#2B59C3', 'adult', 'parent1@example.com', null, 0);
	const mira = await member('Mira', '#8A3FB8', 'adult', 'parent2@example.com', null, 1);
	const zara = await member('Zara', '#D6336C', 'child', null, 'P5', 2);
	const ilyas = await member('Ilyas', '#13896F', 'child', null, 'P3', 3);

	type T = { title: string; assigneeId: number; childTagId?: number; dueAt?: string; dueAllDay?: boolean; repeat?: RepeatRule; isImportant?: boolean; doneAt?: string; doneById?: number; tripId?: number };
	const task = (t: T) =>
		insertStmt(ctx.db, 'tasks', { childTagId: null, dueAt: null, dueAllDay: false, repeat: 'none', isImportant: false, doneAt: null, doneById: null, tripId: null, ...t, createdAt: now });
	await ctx.db.batch([
		task({ title: "Return Zara's CCA consent form", assigneeId: haja, childTagId: zara, dueAt: at(-1, '09:00') }),
		task({ title: 'Book aircon servicing', assigneeId: haja, dueAt: at(0, '17:00') }),
		task({ title: 'Buy swim goggles for Ilyas', assigneeId: mira, childTagId: ilyas, dueAt: at(0, '18:00') }),
		task({ title: 'Order P5 and P3 books', assigneeId: mira, dueAt: at(6), dueAllDay: true, isImportant: true }),
		task({ title: 'Renew road tax', assigneeId: haja, dueAt: at(13), dueAllDay: true, isImportant: true }),
		task({ title: 'Student care form for next year', assigneeId: mira, childTagId: ilyas, dueAt: at(21), dueAllDay: true, isImportant: true }),
		task({ title: 'Water the plants', assigneeId: mira, dueAt: at(2), repeat: 'weekly' }),
		task({ title: 'Pick up school uniforms', assigneeId: mira, childTagId: zara, dueAt: at(-2, '12:00'), doneAt: at(-2, '11:00'), doneById: mira }),
		task({ title: 'Pay piano deposit', assigneeId: haja, dueAt: at(-3, '12:00'), doneAt: at(-3, '10:00'), doneById: haja })
	]);

	const terms = await termStartDates(ctx);
	const [y, m] = parts(today);
	const firstOfMonth = ymd(y, m, 1);
	type F = { payee: string; purpose: string; amountCents: number; frequency: FeeFrequency; dueDay?: number | null; dueDate?: IsoDate | null; currentDue: IsoDate | null; method: PaymentMethod; isAutoDebit?: boolean; childTagId?: number | null; lastPaidDate?: IsoDate | null };
	const fee = (f: F) => insert(ctx.db, 'fees', { dueDay: null, dueDate: null, isAutoDebit: false, childTagId: null, lastPaidDate: null, isArchived: false, notes: null, ...f });
	const monthly = (payee: string, purpose: string, amountCents: number, offset: number, method: PaymentMethod, auto: boolean, child: number | null = null) => {
		const due = addDays(today, offset);
		return fee({ payee, purpose, amountCents, frequency: 'monthly', dueDay: parts(due)[2], currentDue: due, method, isAutoDebit: auto, childTagId: child });
	};
	const tuition = await fee({ payee: 'Maths tuition', purpose: 'Zara, weekly class', amountCents: 32000, frequency: 'monthly', dueDay: 1, currentDue: addMonths(firstOfMonth, 1), lastPaidDate: firstOfMonth, method: 'bank', childTagId: zara });
	await monthly('School fees', 'Miscellaneous fees', 1300, -1, 'giro', true, ilyas);
	await monthly('Piano lessons', 'Zara, Monday lessons', 24000, 4, 'paynow', false, zara);
	await monthly('Home internet', 'Fibre plan', 4990, 10, 'giro', true);
	await monthly('Student care', 'Ilyas, after school', 38000, 18, 'giro', true, ilyas);
	await fee({ payee: 'Swim school', purpose: 'Ilyas, term lessons', amountCents: 15000, frequency: 'termly', currentDue: firstDue({ frequency: 'termly', dueDay: null, dueDate: null }, today, terms), method: 'paynow', childTagId: ilyas });
	await fee({ payee: 'Car insurance', purpose: 'Renewal', amountCents: 118000, frequency: 'yearly', dueDate: addDays(today, 44), currentDue: addDays(today, 44), method: 'card' });
	await insert(ctx.db, 'fee_payments', { feeId: tuition, cycleDue: firstOfMonth, amountCents: 32000, paidOn: firstOfMonth, confirmedById: haja });

	const g = (name: string, quantity: string, by: number, isChecked = false, isUsual = false) =>
		insertStmt(ctx.db, 'grocery_items', { name, quantity, category: guessCategory(name), addedById: by, isChecked, checkedAt: isChecked ? at(-2) : null, isUsual, updatedAt: now });
	await ctx.db.batch([
		g('Bananas', '1 bunch', haja), g('Kai lan', '2 packs', mira), g('Fresh milk', '2 L', mira, false, true), g('Greek yoghurt', '1 tub', haja),
		g('Wholemeal bread', '1 loaf', haja, false, true), g('Dishwashing liquid', '1', mira), g('Kitchen towels', '6 rolls', haja),
		g('Jasmine rice', '5 kg', mira, true, true), g('Tomatoes', '', haja, true), g('Cheddar', '', mira, true)
	]);

	const goal = async (title: string, why: string, owner: number | null, category: string, targetDays: number, ms: [string, number, boolean][]) => {
		const id = await insert(ctx.db, 'goals', { title, why, ownerMemberId: owner, category, targetDate: addDays(today, targetDays) });
		await ctx.db.batch(ms.map(([t, d, done], i) => insertStmt(ctx.db, 'milestones', { goalId: id, title: t, targetDate: addDays(today, d), isDone: done, doneAt: done ? at(d) : null, sortOrder: i })));
	};
	await goal('Ilyas swims 50 m on his own', 'So he is safe at any pool or beach.', ilyas, 'health', 100, [['Stage 1 badge', -150, true], ['Stage 2 badge', -60, true], ['Stage 3 test', 9, false], ['Stage 4 test', 60, false], ['50 m swim', 100, false]]);
	await goal('Zara reads 30 books this year', 'Reading for fun before P5 gets busy.', zara, 'education', 21, [['10 books', -240, true], ['20 books', -110, true], ['30 books', 21, false]]);
	await goal("Redo the kids' bedroom", 'Two desks before school starts.', null, 'home', 100, [['Pick a layout', -60, true], ['Get three quotes', -20, true], ['Choose contractor', 36, false], ['Works done', 100, false]]);
	await goal('Six months of expenses set aside', 'A buffer for surprises.', null, 'finance', 190, [['Two months', -300, true], ['Four months', -120, true], ['Six months', 190, false]]);

	const penang = await insert(ctx.db, 'trips', { name: 'Penang', destination: 'Penang, Malaysia', start: addDays(today, 10), end: addDays(today, 14), status: 'booked', budgetCents: 260000 });
	const pack = ['Passports', 'Chargers and adaptor', 'Swimwear', 'Sunscreen', 'Medicines and inhaler', 'Light jackets for the plane', 'Toiletries', 'Snacks for the flight', 'Local cash', 'Books and headphones for the kids'];
	await ctx.db.batch([
		...[haja, mira, zara, ilyas].map((id) => ctx.db.prepare('INSERT INTO trip_travellers (trip_id, member_id) VALUES (?, ?)').bind(penang, id)),
		insertStmt(ctx.db, 'bookings', { tripId: penang, type: 'Flights', provider: 'Scoot', note: '8:10 am, seats together', date: addDays(today, 10), costCents: 96000 }),
		insertStmt(ctx.db, 'bookings', { tripId: penang, type: 'Hotel', provider: 'Gurney Drive', note: '4 nights, family room, breakfast', date: addDays(today, 10), costCents: 88000 }),
		insertStmt(ctx.db, 'bookings', { tripId: penang, type: 'Theme park', provider: 'Escape', note: '4 tickets', date: addDays(today, 12), costCents: 15000 }),
		...pack.map((name, i) => insertStmt(ctx.db, 'packing_items', { tripId: penang, name, sortOrder: i, isPacked: i === 0 || i === 3 })),
		insertStmt(ctx.db, 'trips', { name: 'Hokkaido', destination: 'Japan', start: '2027-06-07', end: '2027-06-14', status: 'idea', budgetCents: 900000 }),
		insertStmt(ctx.db, 'trips', { name: 'Bintan', destination: 'Indonesia', start: '2027-09-05', end: '2027-09-07', status: 'planning', budgetCents: 160000 }),
		insertStmt(ctx.db, 'trips', { name: 'Melaka', destination: 'Malaysia', start: addDays(today, -90), end: addDays(today, -87), status: 'done', budgetCents: null }),
		task({ title: 'Check passports (Penang)', assigneeId: haja, tripId: penang, dueAt: at(8), dueAllDay: true }),
		task({ title: 'Buy travel insurance (Penang)', assigneeId: mira, tripId: penang, dueAt: at(5), dueAllDay: true }),
		task({ title: 'Book airport taxi (Penang)', assigneeId: haja, tripId: penang, dueAt: at(-1), dueAllDay: true, doneAt: at(-1, '10:00'), doneById: haja })
	]);

	await seedSpending(ctx, haja);

	// App-owned events, written the same way the real app writes them.
	await calendarCatchUp(ctx);
	for (const year of new Set((await schoolPeriods(ctx)).map((p) => p.year))) await importSchoolYear(ctx, year);

	// Events "added in Google Calendar" by the family.
	const ev = (day: number, time: string, minutes: number, title: string, location: string | null, who: number[]) => {
		const start = sgToUtc(addDays(today, day), time);
		return ctx.cal.upsert(newEvent({ calendar: 'family', title, location, start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString(), memberIds: who }));
	};
	await ev(0, '07:45', 240, 'Holiday swim camp', 'Kallang pool', [ilyas]);
	await ev(0, '10:30', 60, 'Dentist check-up', 'Novena', [haja]);
	await ev(0, '14:00', 60, 'Piano lesson', 'Home, online', [zara]);
	await ev(0, '16:30', 30, 'Collect Ilyas from camp', 'Kallang pool', [mira, ilyas]);
	await ev(0, '19:30', 150, "Dinner at Nana's", 'Tampines', []);
	await ev(-2, '19:00', 60, 'Yoga', null, [mira]);
	await ev(-1, '10:00', 120, 'Art workshop', 'Esplanade', [zara]);
	await ev(1, '20:00', 120, 'Dinner out, just us', null, [haja, mira]);
	await ev(2, '11:00', 180, "Aryan's birthday party", 'Bishan', [ilyas]);
	await ev(3, '08:00', 180, 'Cycling, East Coast', 'East Coast Park', []);
	await ev(5, '09:00', 60, 'Swim stage 3 test', 'Kallang pool', [ilyas]);
	const holiday = (date: IsoDate, title: string) => ctx.cal.upsert(newEvent({ calendar: 'holidays', title, allDay: true, start: date, end: addDays(date, 1) }));
	const seen = new Set<string>();
	for (const [date, title] of [
		[`${y}-12-25`, 'Christmas Day'],
		[`${y + 1}-01-01`, "New Year's Day"],
		['2027-02-06', 'Chinese New Year'],
		['2027-02-07', 'Chinese New Year'],
		['2027-03-10', 'Hari Raya Puasa'],
		['2027-03-26', 'Good Friday'],
		['2027-05-01', 'Labour Day'],
		['2027-05-17', 'Hari Raya Haji'],
		['2027-05-20', 'Vesak Day'],
		['2027-08-09', 'National Day'],
		['2027-10-28', 'Deepavali'],
		['2027-12-25', 'Christmas Day']
	] as const) {
		if (seen.has(date)) continue;
		seen.add(date);
		await holiday(date, title);
	}
}
