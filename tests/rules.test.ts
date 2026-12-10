import { describe, expect, it } from 'vitest';
import { addDays, countdown, clock, sgToUtc, shortDate } from '../src/lib/core/dates';
import { feeState, feeTotals, firstDue, markPaid, money, nextAfter, parseMoney, undoPaid, type Fee } from '../src/lib/core/fees';
import { isOverdue, nextDue, nextOccurrence, orderTasks, type Task } from '../src/lib/core/tasks';
import { guessCategory, parseGrocery } from '../src/lib/core/grocery';
import { goalProgress, nextMilestone, nextReview, type Milestone } from '../src/lib/core/goals';
import { countSchoolDays, isSchoolDay, moe2027, termStarts } from '../src/lib/core/school';
import { looksSensitive } from '../src/lib/core/guard';
import { formatMemberTags, parseMemberTags } from '../src/lib/core/tags';
import { tint } from '../src/lib/core/members';
import { groupTrips, type Trip } from '../src/lib/core/trips';

const terms = termStarts(moe2027());

function fee(over: Partial<Fee>): Fee {
	return {
		id: 1, payee: '', purpose: '', childTagId: null, amountCents: 0, frequency: 'monthly', dueDay: null, dueDate: null,
		method: 'giro', isAutoDebit: false, lastPaidDate: null, currentDue: null, askAgainOn: null, notes: null,
		isArchived: false, paymentsEventId: null, ...over
	};
}

describe('fee schedule', () => {
	it('puts a monthly fee on the 31st on the last day of short months', () => {
		const f = fee({ frequency: 'monthly', dueDay: 31 });
		expect(nextAfter(f, '2027-01-31', terms)).toBe('2027-02-28');
		expect(nextAfter(f, '2027-02-28', terms)).toBe('2027-03-31');
		expect(nextAfter(f, '2027-03-31', terms)).toBe('2027-04-30');
	});

	it('finds the first due of a monthly fee this month or next', () => {
		const f = fee({ frequency: 'monthly', dueDay: 14 });
		expect(firstDue(f, '2026-12-10', terms)).toBe('2026-12-14');
		expect(firstDue(f, '2026-12-15', terms)).toBe('2027-01-14');
	});

	it('moves a yearly fee on 29 February to 28 February in common years', () => {
		const f = fee({ frequency: 'yearly', dueDate: '2028-02-29' });
		expect(firstDue(f, '2026-12-10', terms)).toBe('2027-02-28');
		expect(nextAfter(f, '2027-02-28', terms)).toBe('2028-02-29');
	});

	it('follows term start dates for a termly fee', () => {
		const f = fee({ frequency: 'termly' });
		expect(firstDue(f, '2026-12-10', terms)).toBe('2027-01-04');
		expect(nextAfter(f, '2027-01-04', terms)).toBe('2027-03-22');
		expect(nextAfter(f, '2027-09-13', terms)).toBeNull();
	});

	it('closes only the current cycle when marked paid, and undo restores it', () => {
		const f = fee({ frequency: 'monthly', dueDay: 14, amountCents: 24000, currentDue: '2026-12-14' });
		const p = markPaid(f, '2026-12-10', 1, terms);
		expect(p.cycleDue).toBe('2026-12-14');
		expect(f.currentDue).toBe('2027-01-14');
		expect(f.lastPaidDate).toBe('2026-12-10');
		undoPaid(f, p, null);
		expect(f.currentDue).toBe('2026-12-14');
		expect(f.lastPaidDate).toBeNull();
	});

	it('closes a one-off fee for good when paid', () => {
		const f = fee({ frequency: 'oneoff', dueDate: '2026-12-18', currentDue: '2026-12-18', amountCents: 2500 });
		markPaid(f, '2026-12-10', 1, terms);
		expect(f.currentDue).toBeNull();
		expect(feeState(f, '2026-12-10')).toBe('closed');
	});

	it('asks about an auto-debit on the day and not again after "not yet"', () => {
		const today = '2026-12-10';
		const f = fee({ frequency: 'monthly', dueDay: 9, isAutoDebit: true, currentDue: '2026-12-09' });
		expect(feeState(f, today)).toBe('awaiting');
		f.askAgainOn = addDays(today, 1);
		expect(feeState(f, today)).toBe('upcoming');
		expect(feeState(f, addDays(today, 1))).toBe('awaiting');
	});

	it('marks a manual fee overdue after its date and due soon within 7 days', () => {
		expect(feeState(fee({ currentDue: '2026-12-09' }), '2026-12-10')).toBe('overdue');
		expect(feeState(fee({ currentDue: '2026-12-17' }), '2026-12-10')).toBe('duesoon');
		expect(feeState(fee({ currentDue: '2026-12-18' }), '2026-12-10')).toBe('upcoming');
	});

	it('totals the month and the next 30 days', () => {
		const tuition = fee({ id: 1, dueDay: 1, amountCents: 32000, currentDue: '2027-01-01' });
		const piano = fee({ id: 2, dueDay: 14, amountCents: 24000, currentDue: '2026-12-14' });
		const insurance = fee({ id: 3, frequency: 'yearly', dueDate: '2027-01-23', amountCents: 118000, currentDue: '2027-01-23' });
		const paid = [{ feeId: 1, cycleDue: '2026-12-01', amountCents: 32000, paidOn: '2026-12-01', confirmedById: 1 }];
		const t = feeTotals([tuition, piano, insurance], paid, '2026-12-10', terms);
		expect(t.monthCents).toBe(56000);
		expect(t.monthPaidCents).toBe(32000);
		expect(t.next30Cents).toBe(56000);
	});

	it('still counts a late open cycle in the next 30 days', () => {
		const giro = fee({ dueDay: 9, amountCents: 1300, isAutoDebit: true, currentDue: '2026-12-09' });
		expect(feeTotals([giro], [], '2026-12-10', terms).next30Cents).toBe(1300);
	});

	it('formats and parses money', () => {
		expect(money(118050)).toBe('S$ 1,180.50');
		expect(money(0)).toBe('S$ 0.00');
		expect(parseMoney('1,180.5')).toBe(118050);
		expect(parseMoney('S$ 25')).toBe(2500);
		expect(parseMoney('abc')).toBeNull();
		expect(parseMoney('1.234')).toBeNull();
	});
});

const utc = (date: string, time = '00:00') => sgToUtc(date, time);
const NOW = utc('2026-12-10', '11:40');

function task(over: Partial<Task>): Task {
	return {
		id: 1, title: '', assigneeId: 1, childTagId: null, dueAt: null, dueAllDay: false, reminderAt: null, repeat: 'none',
		isImportant: false, notes: null, doneById: null, doneAt: null, tripId: null, familyEventId: null, createdAt: NOW, ...over
	};
}

describe('tasks', () => {
	it('orders overdue first, then by due, then undated, then done', () => {
		const list = [
			task({ id: 1, title: 'undated' }),
			task({ id: 2, title: 'later', dueAt: utc('2026-12-16', '09:00') }),
			task({ id: 3, title: 'overdue', dueAt: utc('2026-12-09', '09:00') }),
			task({ id: 4, title: 'today', dueAt: utc('2026-12-10', '17:00') }),
			task({ id: 5, title: 'done', dueAt: utc('2026-12-01'), doneAt: NOW })
		];
		expect(orderTasks(list, NOW).map((t) => t.title)).toEqual(['overdue', 'today', 'later', 'undated', 'done']);
	});

	it('does not make an all-day task due today overdue until tomorrow', () => {
		const t = task({ dueAt: utc('2026-12-10'), dueAllDay: true });
		expect(isOverdue(t, utc('2026-12-10', '23:59'))).toBe(false);
		expect(isOverdue(t, utc('2026-12-11', '00:01'))).toBe(true);
	});

	it('moves a repeating task from its due date, not the done date', () => {
		const t = task({ title: 'Water plants', dueAt: utc('2026-12-05', '09:00'), reminderAt: utc('2026-12-05', '08:00'), repeat: 'weekly' });
		const next = nextOccurrence(t, NOW)!;
		expect(next.dueAt).toBe(utc('2026-12-12', '09:00'));
		expect(next.reminderAt).toBe(utc('2026-12-12', '08:00'));
		expect(next.doneAt).toBeNull();
	});

	it('skips the weekend for a weekday repeat', () => {
		expect(nextDue(task({ dueAt: utc('2026-12-11', '07:00'), repeat: 'weekdays' }))).toBe(utc('2026-12-14', '07:00'));
	});

	it('keeps a monthly repeat on the last day of short months', () => {
		expect(nextDue(task({ dueAt: utc('2027-01-31', '09:00'), repeat: 'monthly' }))).toBe(utc('2027-02-28', '09:00'));
	});
});

describe('dates', () => {
	it('reads countdowns in whole days', () => {
		expect(countdown('2026-12-10', '2026-12-10')).toBe('Today');
		expect(countdown('2026-12-10', '2026-12-11')).toBe('Tomorrow');
		expect(countdown('2026-12-10', '2026-12-16')).toBe('6 days');
		expect(countdown('2026-12-10', '2026-12-09')).toBe('Yesterday');
		expect(countdown('2026-12-10', '2026-12-07')).toBe('3 days ago');
	});

	it('formats clock times and short dates', () => {
		expect(clock('07:45')).toBe('7:45 am');
		expect(clock('14:00')).toBe('2:00 pm');
		expect(clock('00:05')).toBe('12:05 am');
		expect(clock('12:30')).toBe('12:30 pm');
		expect(shortDate('2026-12-10')).toBe('Thu 10 Dec');
	});

	it('converts Singapore time to UTC', () => {
		expect(sgToUtc('2026-12-10', '07:45')).toBe('2026-12-09T23:45:00.000Z');
	});
});

describe('grocery', () => {
	it.each([
		['2 x milk', 'Milk', '2'],
		['eggs 1 tray', 'Eggs', '1 tray'],
		['bananas', 'Bananas', ''],
		['1.5kg chicken thighs', 'Chicken thighs', '1.5kg'],
		['kitchen towels x6', 'Kitchen towels', '6']
	])('parses %s', (input, name, quantity) => {
		expect(parseGrocery(input)).toEqual({ name, quantity });
	});

	it.each([
		['Fresh milk', 'Dairy and eggs'],
		['Kai lan', 'Produce'],
		['Dishwashing liquid', 'Household'],
		['Jasmine rice', 'Pantry']
	])('guesses %s is %s', (name, cat) => {
		expect(guessCategory(name)).toBe(cat);
	});
});

describe('goals', () => {
	const m = (title: string, targetDate: string, isDone = false, sortOrder = 0): Milestone => ({ id: 0, goalId: 1, title, targetDate, isDone, doneAt: null, sortOrder });

	it('shows progress as done over total and the earliest undone milestone next', () => {
		const g = { milestones: [m('Stage 1', '2026-07-01', true), m('Stage 4', '2027-02-01'), m('Stage 3', '2026-12-19'), m('Stage 2', '2026-10-01', true)] };
		expect(goalProgress(g)).toBe(0.5);
		expect(nextMilestone(g)?.title).toBe('Stage 3');
		expect(goalProgress({ milestones: [] })).toBeNull();
	});

	it('reviews at the next quarter start', () => {
		expect(nextReview('2026-12-10')).toBe('2027-01-01');
		expect(nextReview('2027-01-01')).toBe('2027-04-01');
	});
});

describe('school calendar', () => {
	const periods = moe2027();

	it('counts no school days for a trip inside the June holidays', () => {
		expect(countSchoolDays(periods, '2027-06-07', '2027-06-13')).toBe(0);
	});

	it('counts weekdays only for a trip running into term III', () => {
		expect(countSchoolDays(periods, '2027-06-21', '2027-07-04')).toBe(5);
	});

	it('does not count public holidays as school days', () => {
		const ph = new Set(['2027-03-26']);
		expect(isSchoolDay(periods, '2027-03-26', ph)).toBe(false);
		expect(isSchoolDay(periods, '2027-03-25', ph)).toBe(true);
	});
});

describe('safety', () => {
	it.each([
		['Card 4111 1111 1111 1111', true],
		['acct 123-456789-0', true],
		['Ref ABC123, seat 14A', false],
		['Call 9123 4567', false],
		['Due 2026-12-10', false],
		[null, false]
	])('checks %s', (text, sensitive) => {
		expect(looksSensitive(text)).toBe(sensitive);
	});
});

describe('event tags and colours', () => {
	it('round-trips member tags and ignores junk', () => {
		expect(formatMemberTags([3, 1])).toBe('1,3');
		expect(parseMemberTags('3, 1, x, 3')).toEqual([3, 1]);
		expect(parseMemberTags(null)).toEqual([]);
	});

	it('tints a colour', () => {
		expect(tint('#2B59C3')).toBe('#E6EBF8');
		expect(tint('nope')).toBe('#F3F4F6');
	});
});

describe('trips', () => {
	const trip = (id: number, status: Trip['status'], start: string | null, end: string | null): Trip => ({
		id, name: String(id), destination: '', start, end, status, budgetCents: null, familyEventId: null, travellerIds: []
	});

	it('groups booked trips as upcoming, plans as ideas, and finished trips as past', () => {
		const g = groupTrips([trip(1, 'booked', '2026-12-20', '2026-12-24'), trip(2, 'idea', null, null), trip(3, 'booked', '2026-06-01', '2026-06-05'), trip(4, 'planning', '2027-06-01', '2027-06-05')], '2026-12-10');
		expect(g.upcoming.map((t) => t.id)).toEqual([1]);
		expect(g.ideas.map((t) => t.id)).toEqual([4, 2]);
		expect(g.past.map((t) => t.id)).toEqual([3]);
	});
});
