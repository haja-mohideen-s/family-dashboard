import { addDays, clampDate, daysUntil, parts, type IsoDate } from './dates';

export type FeeFrequency = 'monthly' | 'termly' | 'yearly' | 'oneoff';
export type PaymentMethod = 'giro' | 'paynow' | 'bank' | 'card';
export type FeeState = 'overdue' | 'awaiting' | 'duesoon' | 'upcoming' | 'closed';

export interface Fee {
	id: number;
	payee: string;
	purpose: string;
	childTagId: number | null;
	amountCents: number;
	frequency: FeeFrequency;
	/** Monthly: day of month 1–31, clamped to short months. */
	dueDay: number | null;
	/** Yearly and one-off: the date. */
	dueDate: IsoDate | null;
	method: PaymentMethod;
	isAutoDebit: boolean;
	lastPaidDate: IsoDate | null;
	/** Due date of the open cycle; null when closed. */
	currentDue: IsoDate | null;
	askAgainOn: IsoDate | null;
	notes: string | null;
	isArchived: boolean;
	paymentsEventId: string | null;
}

export interface FeePayment {
	id?: number;
	feeId: number;
	cycleDue: IsoDate;
	amountCents: number;
	paidOn: IsoDate;
	confirmedById: number;
}

export const METHOD_NAMES: Record<PaymentMethod, string> = {
	giro: 'GIRO',
	paynow: 'PayNow',
	bank: 'Bank transfer',
	card: 'Card'
};

export const FREQUENCY_NAMES: Record<FeeFrequency, string> = {
	monthly: 'Monthly',
	termly: 'Termly',
	yearly: 'Yearly',
	oneoff: 'One-off'
};

export const STATE_NAMES: Record<FeeState, string> = {
	overdue: 'Overdue',
	awaiting: 'Did it go through?',
	duesoon: 'Due soon',
	upcoming: 'Upcoming',
	closed: 'Paid'
};

/** First date on or after `from` falling on `day` of a month (clamped). */
export function monthlyOnOrAfter(day: number, from: IsoDate): IsoDate {
	const [y, m] = parts(from);
	const here = clampDate(y, m, day);
	if (here >= from) return here;
	return m === 12 ? clampDate(y + 1, 1, day) : clampDate(y, m + 1, day);
}

/** First anniversary of `date` (29 Feb → 28 Feb in common years) on or after `from`. */
export function yearlyOnOrAfter(date: IsoDate, from: IsoDate): IsoDate {
	const [, m, d] = parts(date);
	const [fy] = parts(from);
	const here = clampDate(fy, m, d);
	return here >= from ? here : clampDate(fy + 1, m, d);
}

type FeeRule = Pick<Fee, 'frequency' | 'dueDay' | 'dueDate'>;

export function firstDue(fee: FeeRule, from: IsoDate, terms: IsoDate[]): IsoDate | null {
	switch (fee.frequency) {
		case 'monthly':
			return monthlyOnOrAfter(fee.dueDay ?? 1, from);
		case 'yearly':
			return fee.dueDate ? yearlyOnOrAfter(fee.dueDate, from) : null;
		case 'termly':
			return terms.find((t) => t >= from) ?? null;
		case 'oneoff':
			return fee.dueDate;
	}
}

export function nextAfter(fee: FeeRule, due: IsoDate, terms: IsoDate[]): IsoDate | null {
	switch (fee.frequency) {
		case 'monthly': {
			const [y, m, d] = parts(due);
			const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
			return monthlyOnOrAfter(fee.dueDay ?? d, next);
		}
		case 'yearly':
			return yearlyOnOrAfter(fee.dueDate ?? due, addDays(due, 1));
		case 'termly':
			return terms.find((t) => t > due) ?? null;
		default:
			return null;
	}
}

export function markPaid(fee: Fee, today: IsoDate, confirmedById: number, terms: IsoDate[]): FeePayment {
	if (!fee.currentDue) throw new Error('This fee has no open payment.');
	const payment: FeePayment = {
		feeId: fee.id,
		cycleDue: fee.currentDue,
		amountCents: fee.amountCents,
		paidOn: today,
		confirmedById
	};
	fee.lastPaidDate = today;
	fee.currentDue = nextAfter(fee, fee.currentDue, terms);
	fee.askAgainOn = null;
	return payment;
}

export function undoPaid(fee: Fee, payment: FeePayment, previousLastPaid: IsoDate | null): void {
	fee.currentDue = payment.cycleDue;
	fee.lastPaidDate = previousLastPaid;
}

export function feeState(fee: Pick<Fee, 'currentDue' | 'isAutoDebit' | 'askAgainOn'>, today: IsoDate): FeeState {
	const due = fee.currentDue;
	if (!due) return 'closed';
	const days = daysUntil(today, due);
	if (fee.isAutoDebit) {
		if (due > today) return days <= 7 ? 'duesoon' : 'upcoming';
		return fee.askAgainOn && fee.askAgainOn > today ? 'upcoming' : 'awaiting';
	}
	if (due < today) return 'overdue';
	return days <= 7 ? 'duesoon' : 'upcoming';
}

/** Open due dates from the current cycle up to `to`. */
export function openDueDates(fee: Fee, to: IsoDate, terms: IsoDate[]): IsoDate[] {
	const out: IsoDate[] = [];
	let d = fee.currentDue;
	let guard = 0;
	while (d && d <= to && guard++ < 500) {
		out.push(d);
		d = nextAfter(fee, d, terms);
	}
	return out;
}

export interface FeeTotals {
	monthCents: number;
	monthPaidCents: number;
	next30Cents: number;
}

export function feeTotals(fees: Fee[], payments: FeePayment[], today: IsoDate, terms: IsoDate[]): FeeTotals {
	const month = today.slice(0, 7);
	const [y, m] = parts(today);
	const monthEnd = clampDate(y, m, 31);
	const horizon = addDays(today, 29);
	let monthCents = 0;
	let monthPaidCents = 0;
	let next30Cents = 0;
	for (const p of payments) {
		if (p.cycleDue.slice(0, 7) === month) monthCents += p.amountCents;
		if (p.paidOn.slice(0, 7) === month) monthPaidCents += p.amountCents;
	}
	for (const f of fees) {
		if (f.isArchived) continue;
		const last = horizon > monthEnd ? horizon : monthEnd;
		for (const d of openDueDates(f, last, terms)) {
			if (d.slice(0, 7) === month) monthCents += f.amountCents;
			if (d <= horizon) next30Cents += f.amountCents;
		}
	}
	return { monthCents, monthPaidCents, next30Cents };
}

/** 'S$ 1,180.00'. */
export function money(cents: number): string {
	const sign = cents < 0 ? '-' : '';
	const abs = Math.abs(Math.round(cents));
	const dollars = Math.floor(abs / 100).toLocaleString('en-US');
	return `${sign}S$ ${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

/** '1,180.50' or '1180.5' → 118050; null when not a number. */
export function parseMoney(text: string | number | null | undefined): number | null {
	if (text === null || text === undefined) return null;
	const s = String(text).replace(/[S$,\s]/gi, '');
	if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
	return Math.round(parseFloat(s) * 100);
}
