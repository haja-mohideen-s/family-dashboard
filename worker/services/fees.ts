import { addDays, isIsoDate } from '../../src/lib/core/dates';
import { feeState, feeTotals, firstDue, markPaid, parseMoney, undoPaid, type Fee, type FeeFrequency, type FeePayment, type FeeState, type FeeTotals, type PaymentMethod } from '../../src/lib/core/fees';
import { termStarts, type SchoolPeriod } from '../../src/lib/core/school';
import { syncFee } from '../calendar/writer';
import { all, first, insert, run, update } from '../db';
import { logChange, requireMember, type Ctx } from '../context';
import { bool, ensureNotSensitive, notFound, oneOf, optInt, optStr, str, UserError, type Body } from '../http';

const FREQUENCIES: FeeFrequency[] = ['monthly', 'termly', 'yearly', 'oneoff'];
const METHODS: PaymentMethod[] = ['giro', 'paynow', 'bank', 'card'];

export interface FeeRow extends Fee {
	state: FeeState;
}
export interface FeeBoard {
	fees: FeeRow[];
	payments: FeePayment[];
	totals: FeeTotals;
}

export async function termStartDates(ctx: Ctx): Promise<string[]> {
	return termStarts(await all<SchoolPeriod>(ctx.db, 'SELECT * FROM school_periods'));
}

const getFee = (ctx: Ctx, id: number) => first<Fee>(ctx.db, 'SELECT * FROM fees WHERE id = ?', id);

export async function feeBoard(ctx: Ctx): Promise<FeeBoard> {
	const [fees, payments, terms] = await Promise.all([
		all<Fee>(ctx.db, 'SELECT * FROM fees WHERE is_archived = 0'),
		all<FeePayment>(ctx.db, 'SELECT * FROM fee_payments WHERE paid_on >= ? OR cycle_due >= ? ORDER BY paid_on DESC, id DESC', addDays(ctx.today, -120), ctx.today.slice(0, 7) + '-01'),
		termStartDates(ctx)
	]);
	const totals = feeTotals(fees, payments, ctx.today, terms);
	const rows = fees
		.map((f) => ({ ...f, state: feeState(f, ctx.today) }))
		.sort((a, b) => (a.currentDue ?? '9999') < (b.currentDue ?? '9999') ? -1 : (a.currentDue ?? '9999') > (b.currentDue ?? '9999') ? 1 : a.payee.localeCompare(b.payee));
	return { fees: rows, payments, totals };
}

async function writeEvent(ctx: Ctx, f: Fee): Promise<void> {
	const id = await syncFee(ctx.cal, f);
	if (id !== f.paymentsEventId) {
		f.paymentsEventId = id;
		await update(ctx.db, 'fees', f.id, { paymentsEventId: id });
	}
}

/** Body: payee, purpose, childTagId?, amount (text or number), frequency, dueDay?, dueDate?, method, isAutoDebit, notes? */
export async function saveFee(ctx: Ctx, id: number | null, b: Body): Promise<Fee> {
	const payee = str(b, 'payee', 80);
	const purpose = str(b, 'purpose', 120);
	const notes = optStr(b, 'notes', 500);
	if (!payee) throw new UserError('Who is the fee paid to?', 400, 'payee');
	ensureNotSensitive(payee, 'payee');
	ensureNotSensitive(purpose, 'purpose');
	ensureNotSensitive(notes, 'notes');
	const amountCents = parseMoney(b.amount as string | number);
	if (!amountCents || amountCents <= 0) throw new UserError('Enter the amount in SGD.', 400, 'amount');
	const frequency = oneOf(b, 'frequency', FREQUENCIES);
	const method = oneOf(b, 'method', METHODS);
	const dueDay = frequency === 'monthly' ? optInt(b, 'dueDay') : null;
	if (frequency === 'monthly' && (dueDay === null || dueDay < 1 || dueDay > 31)) throw new UserError("Pick the day of the month it's due.");
	const dueDate = frequency === 'yearly' || frequency === 'oneoff' ? (b.dueDate as string) : null;
	if ((frequency === 'yearly' || frequency === 'oneoff') && !isIsoDate(dueDate)) throw new UserError('Pick the due date.');

	const fields = {
		payee,
		purpose,
		childTagId: optInt(b, 'childTagId'),
		amountCents,
		frequency,
		dueDay,
		dueDate,
		method,
		isAutoDebit: bool(b, 'isAutoDebit'),
		notes
	};
	const old = id === null ? null : await getFee(ctx, id);
	if (id !== null && !old) throw notFound('fee');
	const scheduleChanged = !old || old.frequency !== frequency || old.dueDay !== dueDay || old.dueDate !== dueDate;
	let currentDue = old?.currentDue ?? null;
	if (scheduleChanged) {
		const terms = await termStartDates(ctx);
		const from = old?.lastPaidDate && old.lastPaidDate >= ctx.today ? addDays(old.lastPaidDate, 1) : ctx.today;
		currentDue = frequency === 'oneoff' ? dueDate : firstDue(fields, from, terms);
	}
	let feeId: number;
	if (old) {
		await update(ctx.db, 'fees', old.id, { ...fields, currentDue });
		feeId = old.id;
	} else {
		feeId = await insert(ctx.db, 'fees', { ...fields, currentDue, isArchived: false });
	}
	const fee = (await getFee(ctx, feeId))!;
	await writeEvent(ctx, fee);
	await logChange(ctx, 'fees', `${old ? 'changed' : 'added'} ${fee.payee}`);
	return fee;
}

/** "Mark paid" or "Yes, it went through". Returns the payment id for undo. */
export async function payFee(ctx: Ctx, id: number): Promise<{ paymentId: number }> {
	const me = requireMember(ctx);
	const fee = await getFee(ctx, id);
	if (!fee) throw notFound('fee');
	if (!fee.currentDue) throw new UserError('This fee has nothing left to pay.');
	const p = markPaid(fee, ctx.today, me.id, await termStartDates(ctx));
	const paymentId = await insert(ctx.db, 'fee_payments', { ...p });
	await update(ctx.db, 'fees', id, { lastPaidDate: fee.lastPaidDate, currentDue: fee.currentDue, askAgainOn: null });
	await writeEvent(ctx, fee);
	await logChange(ctx, 'fees', `paid ${fee.payee}`);
	return { paymentId };
}

export async function undoPayment(ctx: Ctx, paymentId: number): Promise<void> {
	const p = await first<FeePayment & { id: number }>(ctx.db, 'SELECT * FROM fee_payments WHERE id = ?', paymentId);
	if (!p) return;
	const fee = await getFee(ctx, p.feeId);
	if (!fee) return;
	const prev = await first<{ paidOn: string }>(ctx.db, 'SELECT paid_on FROM fee_payments WHERE fee_id = ? AND id <> ? ORDER BY paid_on DESC LIMIT 1', fee.id, paymentId);
	undoPaid(fee, p, prev?.paidOn ?? null);
	await run(ctx.db, 'DELETE FROM fee_payments WHERE id = ?', paymentId);
	await update(ctx.db, 'fees', fee.id, { currentDue: fee.currentDue, lastPaidDate: fee.lastPaidDate });
	await writeEvent(ctx, fee);
	await logChange(ctx, 'fees', `undid the payment for ${fee.payee}`);
}

/** "Not yet" on an auto-debit: ask again tomorrow. */
export async function notYet(ctx: Ctx, id: number): Promise<void> {
	await update(ctx.db, 'fees', id, { askAgainOn: addDays(ctx.today, 1) });
	await logChange(ctx, 'fees');
}

export async function archiveFee(ctx: Ctx, id: number): Promise<void> {
	const fee = await getFee(ctx, id);
	if (!fee) return;
	fee.isArchived = true;
	await update(ctx.db, 'fees', id, { isArchived: true });
	await writeEvent(ctx, fee);
	await logChange(ctx, 'fees', `archived ${fee.payee}`);
}
