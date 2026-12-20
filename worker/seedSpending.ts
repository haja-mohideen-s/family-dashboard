import { addDays, daysInMonth, parts, ymd, type IsoDate } from '../src/lib/core/dates';
import { fingerprint, keptMonths, type Direction, type TagSource } from '../src/lib/core/spending';
import { all, insert } from './db';
import type { Ctx } from './context';

/** Demo mode: a year of believable bank transactions, mostly tagged, with this month's newest left for auto-tagging. */
export async function seedSpending(ctx: Ctx, me: number): Promise<void> {
	const today = ctx.today;
	const tagRows = await all<{ id: number; name: string }>(ctx.db, 'SELECT id, name FROM spend_tags');
	const tag = (name: string) => tagRows.find((t) => t.name === name)?.id;
	const zaraTag = await insert(ctx.db, 'spend_tags', { name: 'Zara', kind: 'tag', role: 'spending', sortOrder: 110 });
	const ilyasTag = await insert(ctx.db, 'spend_tags', { name: 'Ilyas', kind: 'tag', role: 'spending', sortOrder: 111 });

	// A fixed sequence, so the demo looks the same each time.
	let seed = 20261220;
	const rand = () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
	const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

	interface Row {
		date: IsoDate;
		payee: string;
		amountCents: number;
		direction: Direction;
		tags: (number | undefined)[];
	}
	const rows: Row[] = [];
	const add = (date: IsoDate, payee: string, amountCents: number, tags: (number | undefined)[], direction: Direction = 'debit') => {
		if (date <= today) rows.push({ date, payee, amountCents, direction, tags });
	};

	const months = keptMonths(today);
	months.forEach((key, mi) => {
		const [y, m] = key.split('-').map(Number);
		const last = daysInMonth(y, m);
		const day = (d: number) => ymd(y, m, Math.min(d, last));
		const any = () => day(between(1, last));
		const recurring = tag('Recurring');

		add(day(1), 'SALARY ACME PTE LTD GIRO', 820000, [tag('Income')], 'credit');
		add(day(25), 'SALARY HARBOUR LABS', 640000, [tag('Income')], 'credit');
		add(day(2), 'HDB MORTGAGE GIRO', 185000, [tag('Housing'), recurring]);
		add(day(3), 'TOWN COUNCIL S&CC', 9200, [tag('Housing'), recurring]);
		add(day(5), 'SP DIGITAL PTE LTD', between(15500, 21500) + (m >= 4 && m <= 9 ? 2500 : 0), [tag('Utilities & bills'), recurring]);
		add(day(8), 'SINGTEL MOBILE BILL', 8450, [tag('Utilities & bills'), recurring]);
		add(day(10), 'MYREPUBLIC BROADBAND', 4990, [tag('Utilities & bills'), recurring]);
		add(day(12), 'NETFLIX.COM', 2298, [tag('Subscriptions'), recurring]);
		add(day(14), 'SPOTIFY P2F9', 1598, [tag('Subscriptions'), recurring]);
		add(day(15), 'AIA SINGAPORE GIRO', 42000, [tag('Insurance'), recurring]);
		add(day(1), 'MATHS TUITION PAYNOW', 32000, [tag('Education'), zaraTag, recurring]);
		add(day(4), 'PIANO LESSONS PAYNOW', 24000, [tag('Education'), zaraTag]);
		add(day(18), 'STUDENT CARE CENTRE GIRO', 38000, [tag('Education'), ilyasTag, recurring]);
		add(day(20), 'CREDIT CARD PAYMENT', between(180000, 260000), [tag('Transfers')]);

		for (let w = 0; w < 5; w++) add(day(2 + w * 7 + between(0, 2)), pick(['NTUC FAIRPRICE TAMPINES', 'SHENG SIONG', 'COLD STORAGE', 'NTUC FAIRPRICE FINEST']), between(6000, 21000), [tag('Groceries')]);
		const dining = between(8, 13) + (m === 12 ? 4 : 0);
		for (let i = 0; i < dining; i++) add(any(), pick(['GRABFOOD', 'TOAST BOX', 'DIN TAI FUNG', 'KOPITIAM', "MCDONALD'S", 'FOODPANDA', 'YA KUN KAYA TOAST']), between(800, 11000), [tag('Dining out')]);
		for (let i = 0; i < between(6, 10); i++) add(any(), pick(['GRAB RIDES', 'SIMPLYGO BUS/MRT', 'SHELL TAMPINES', 'GOJEK']), between(600, 8500), [tag('Transport')]);
		for (let i = 0; i < between(2, 4); i++) add(any(), pick(['SHOPEE SINGAPORE', 'LAZADA', 'UNIQLO TAMPINES 1', 'DAISO']), between(1500, 15000), [tag('Shopping')]);
		if (rand() < 0.45) add(any(), pick(['GUARDIAN HEALTH', 'RAFFLES MEDICAL']), between(2500, 12000), [tag('Health')]);
		if (rand() < 0.5) add(any(), 'GOLDEN VILLAGE', between(3200, 6400), [tag('Entertainment')]);
		if (rand() < 0.3) add(any(), 'SWIM SCHOOL PAYNOW', 15000, [tag('Kids'), ilyasTag]);
		if (mi === 4) add(day(9), 'SHOPEE REFUND', 4200, [tag('Shopping')], 'credit');
		if (mi === 5) {
			add(day(6), 'SINGAPORE AIRLINES', 286000, [tag('Travel'), tag('One-off')]);
			add(day(7), 'AGODA.COM HOTEL', 142000, [tag('Travel'), tag('One-off')]);
		}
	});
	// This month's trip bookings (the Penang trip on the Trips screen).
	add(addDays(today, -3), 'SCOOT TIGERAIR', 96000, [tag('Travel')]);
	add(addDays(today, -3), 'AGODA.COM GURNEY DRIVE', 88000, [tag('Travel')]);

	// Leave this month's newest everyday transactions untagged, to try Auto-tag on.
	const [ty, tm] = parts(today);
	const thisMonth = `${ty}-${String(tm).padStart(2, '0')}`;
	const untagged = new Set(
		rows
			.map((r, i) => ({ r, i }))
			.filter(({ r }) => r.date.startsWith(thisMonth) && !r.tags.includes(tag('Recurring')) && !r.tags.includes(tag('Transfers')) && r.direction === 'debit')
			.sort((a, b) => (a.r.date < b.r.date ? 1 : -1))
			.slice(0, 14)
			.map(({ i }) => i)
	);

	const importId = await insert(ctx.db, 'spend_imports', { fileName: 'demo-statement.csv', account: 'Joint account', added: rows.length, duplicates: 0, byMemberId: me, at: ctx.nowIso });
	const seen = new Map<string, number>();
	const stmts: D1PreparedStatement[] = [];
	rows.forEach((r, i) => {
		const key = `${r.date}|${r.payee}|${r.amountCents}`;
		const seq = seen.get(key) ?? 0;
		seen.set(key, seq + 1);
		const fp = fingerprint({ ...r, description: '', seq });
		const ids = untagged.has(i) ? [] : r.tags.filter((x): x is number => typeof x === 'number');
		const source: TagSource = ids.length === 0 ? 'none' : ids.includes(zaraTag) || ids.includes(ilyasTag) ? 'manual' : 'keywords';
		stmts.push(
			ctx.db
				.prepare(
					`INSERT OR IGNORE INTO transactions (date, payee, description, amount_cents, direction, account, bank_category, fingerprint, tag_source, import_id, created_at)
					 VALUES (?, ?, '', ?, ?, 'Joint account', '', ?, ?, ?, ?)`
				)
				.bind(r.date, r.payee, r.amountCents, r.direction, fp, source, importId, ctx.nowIso)
		);
		for (const t of ids) stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT id, ? FROM transactions WHERE fingerprint = ?').bind(t, fp));
	});
	stmts.push(
		ctx.db.prepare('INSERT INTO spend_rules (pattern, tag_ids, created_at) VALUES (?, ?, ?)').bind('maths tuition paynow', [tag('Education'), zaraTag, tag('Recurring')].join(','), ctx.nowIso),
		ctx.db.prepare('INSERT INTO spend_rules (pattern, tag_ids, created_at) VALUES (?, ?, ?)').bind('student care centre giro', [tag('Education'), ilyasTag].join(','), ctx.nowIso)
	);
	await ctx.db.batch(stmts);
}
