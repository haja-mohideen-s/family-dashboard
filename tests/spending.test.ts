import { describe, expect, it } from 'vitest';
import {
	applyMapping,
	claudeSummary,
	classify,
	detectDelimiter,
	findRecurring,
	fingerprint,
	guessMapping,
	keptMonths,
	keywordCategory,
	maskNumbers,
	matchRule,
	monthlySpend,
	normalizePayee,
	oneCategory,
	parseAmount,
	parseDate,
	parseDelimited,
	retentionStart,
	totals,
	type SpendTag,
	type Txn,
	countStatementLines,
	fromStatementRows,
	parseStatementLines,
	statementDate,
	statementParts,
	type StatementRow
} from '../src/lib/core/spending';

const TAGS: SpendTag[] = [
	{ id: 1, name: 'Groceries', kind: 'category', role: 'spending', sortOrder: 1 },
	{ id: 2, name: 'Dining out', kind: 'category', role: 'spending', sortOrder: 2 },
	{ id: 3, name: 'Income', kind: 'category', role: 'income', sortOrder: 18 },
	{ id: 4, name: 'Transfers', kind: 'category', role: 'excluded', sortOrder: 19 },
	{ id: 10, name: 'Recurring', kind: 'tag', role: 'spending', sortOrder: 101 },
	{ id: 11, name: 'Zara', kind: 'tag', role: 'spending', sortOrder: 102 }
];
const tagMap = new Map(TAGS.map((t) => [t.id, t]));

let nextId = 1;
function txn(over: Partial<Txn>): Txn {
	return {
		id: nextId++, date: '2026-12-01', payee: 'X', description: '', amountCents: 1000, direction: 'debit',
		account: '', bankCategory: '', tagIds: [], tagSource: 'none', importId: null, ...over
	};
}

describe('reading bank files', () => {
	it('detects the delimiter', () => {
		expect(detectDelimiter('a,b,c\n1,2,3\n4,5,6')).toBe(',');
		expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
		expect(detectDelimiter('Date;Payee;Amount\n01/12/2026;NTUC;-12,30')).toBe(';');
	});

	it('handles quotes, commas inside quotes and CRLF', () => {
		expect(parseDelimited('"A, B","say ""hi""",3\r\nx,y,z\r\n', ',')).toEqual([
			['A, B', 'say "hi"', '3'],
			['x', 'y', 'z']
		]);
	});

	it('reads the date formats banks use', () => {
		expect(parseDate('2026-12-03')).toBe('2026-12-03');
		expect(parseDate('03/12/2026')).toBe('2026-12-03');
		expect(parseDate('03/12/2026', 'mdy')).toBe('2026-03-12');
		expect(parseDate('3-12-26')).toBe('2026-12-03');
		expect(parseDate('03 Dec 2026')).toBe('2026-12-03');
		expect(parseDate('3-Dec-26')).toBe('2026-12-03');
		expect(parseDate('03DEC2026')).toBe('2026-12-03');
		expect(parseDate('Dec 3, 2026')).toBe('2026-12-03');
		expect(parseDate('03/12/2026 14:22')).toBe('2026-12-03');
		expect(parseDate('31/02/2026')).toBeNull();
		expect(parseDate('Balance B/F')).toBeNull();
	});

	it('reads amounts with signs, brackets, currency and CR/DR', () => {
		expect(parseAmount('1,234.50')).toEqual({ cents: 123450, hint: null });
		expect(parseAmount('-12.3')).toEqual({ cents: -1230, hint: null });
		expect(parseAmount('(12.30)')).toEqual({ cents: -1230, hint: null });
		expect(parseAmount('S$ 8.00')).toEqual({ cents: 800, hint: null });
		expect(parseAmount('45.00 CR')).toEqual({ cents: 4500, hint: 'credit' });
		expect(parseAmount('DR 45.00')).toEqual({ cents: 4500, hint: 'debit' });
		expect(parseAmount('12.30-')).toEqual({ cents: -1230, hint: null });
		expect(parseAmount('abc')).toBeNull();
		expect(parseAmount('')).toBeNull();
	});

	it('masks card and account numbers but keeps short numbers', () => {
		expect(maskNumbers('NETS QR 4111 1111 1111 1234 NTUC')).toBe('NETS QR ••••1234 NTUC');
		expect(maskNumbers('FAST to 123-456789-0')).toBe('FAST to ••••7890');
		expect(maskNumbers('Order 12345 on 03/12')).toBe('Order 12345 on 03/12');
	});
});

describe('guessing columns', () => {
	it('finds the header after a bank preamble and maps debit and credit columns', () => {
		const text = [
			'Account Details For:,My Account',
			'Statement as at:,20 Dec 2026',
			'',
			'Transaction Date,Reference,Debit Amount,Credit Amount,Transaction Ref1,Transaction Ref2',
			'01 Dec 2026,POS,12.30,,NTUC FAIRPRICE,4111111111111234',
			'02 Dec 2026,ICT,,5000.00,SALARY,ACME PTE LTD',
			'03 Dec 2026,POS,8.50,,GRAB*RIDES,'
		].join('\n');
		const rows = parseDelimited(text, detectDelimiter(text));
		const m = guessMapping(rows);
		expect(m.headerRow).toBe(2);
		expect(m.mode).toBe('split');
		expect(rows[m.headerRow][m.date]).toBe('Transaction Date');
		expect(rows[m.headerRow][m.debit!]).toBe('Debit Amount');
		expect(rows[m.headerRow][m.credit!]).toBe('Credit Amount');
		const { rows: out, skipped } = applyMapping(rows, m);
		expect(skipped).toEqual([]);
		expect(out).toHaveLength(3);
		expect(out[0]).toMatchObject({ date: '2026-12-01', amountCents: 1230, direction: 'debit' });
		expect(out[1]).toMatchObject({ date: '2026-12-02', amountCents: 500000, direction: 'credit' });
		// The merchant column, not the short "Reference" codes.
		expect(out.map((r) => r.payee)).toEqual(['NTUC FAIRPRICE', 'SALARY', 'GRAB*RIDES']);
		expect(out[0].description).toBe('••••1234');
		expect(out[1].description).toBe('ACME PTE LTD');
		expect(JSON.stringify(out)).not.toMatch(/\d{9}/);
	});

	it('maps a signed amount column and a type column', () => {
		const text = 'Date,Description,Amount,Type,Category\n2026-12-01,Starbucks,5.80,DR,Food\n2026-12-02,Refund Shopee,20.00,CR,Shopping\n';
		const rows = parseDelimited(text, ',');
		const m = guessMapping(rows);
		expect(m.mode).toBe('single');
		expect(rows[0][m.type!]).toBe('Type');
		expect(rows[0][m.category!]).toBe('Category');
		const out = applyMapping(rows, m).rows;
		expect(out.map((r) => r.direction)).toEqual(['debit', 'credit']);
		expect(out[0].bankCategory).toBe('Food');
		expect(out[0].payee).toBe('Starbucks');
	});

	it('treats negative amounts as money out by default and skips footer lines', () => {
		const text = 'Date,Payee,Amount\n01/12/2026,NTUC,-45.20\n02/12/2026,Salary,6000\nTotal,,5954.80\n';
		const rows = parseDelimited(text, ',');
		const { rows: out, skipped } = applyMapping(rows, guessMapping(rows));
		expect(out.map((r) => [r.direction, r.amountCents])).toEqual([
			['debit', 4520],
			['credit', 600000]
		]);
		expect(skipped).toHaveLength(1);
	});

	it('works without a header row', () => {
		const text = '01/12/2026,NTUC FAIRPRICE TAMPINES,-45.20\n02/12/2026,GRAB RIDES,-12.00\n';
		const rows = parseDelimited(text, ',');
		const m = guessMapping(rows);
		expect(m.headerRow).toBe(-1);
		expect(applyMapping(rows, m).rows.map((r) => r.payee)).toEqual(['NTUC FAIRPRICE TAMPINES', 'GRAB RIDES']);
	});

	it('guesses month-first only when a date proves it', () => {
		const text = 'Date,Payee,Amount\n12/25/2026,Gift shop,-30\n12/01/2026,NTUC,-10\n';
		const rows = parseDelimited(text, ',');
		const m = guessMapping(rows);
		expect(m.dateOrder).toBe('mdy');
		expect(applyMapping(rows, m).rows[1].date).toBe('2026-12-01');
	});

	it('numbers identical rows in a file so both are kept, and repeats across files match', () => {
		const text = 'Date,Payee,Amount\n01/12/2026,Bus,-1.50\n01/12/2026,Bus,-1.50\n';
		const rows = parseDelimited(text, ',');
		const out = applyMapping(rows, guessMapping(rows)).rows;
		expect(out.map((r) => r.seq)).toEqual([0, 1]);
		expect(fingerprint(out[0])).not.toBe(fingerprint(out[1]));
		const again = applyMapping(rows, guessMapping(rows)).rows;
		expect(fingerprint(again[0])).toBe(fingerprint(out[0]));
	});
});

describe('payees and categories', () => {
	it('normalises payees for rules', () => {
		expect(normalizePayee('NETS QR PAYMENT GRAB*RIDES 1234 SINGAPORE SG')).toBe('grab rides');
		expect(normalizePayee('NTUC FAIRPRICE CO-OP LTD 03/12')).toBe('ntuc fairprice co op');
	});

	it('matches the longest rule', () => {
		const rules = [
			{ id: 1, pattern: 'grab', tagIds: [5] },
			{ id: 2, pattern: 'grab food', tagIds: [2] }
		];
		expect(matchRule('GRAB*FOOD 8821', rules)?.id).toBe(2);
		expect(matchRule('GRAB RIDES', rules)?.id).toBe(1);
		expect(matchRule('NTUC', rules)).toBeNull();
	});

	it('categorises Singapore merchants by keyword', () => {
		const k = (payee: string, direction: 'debit' | 'credit' = 'debit') => keywordCategory({ payee, description: '', bankCategory: '', direction });
		expect(k('NTUC FAIRPRICE TAMPINES')).toBe('Groceries');
		expect(k('GRABFOOD 1234')).toBe('Dining out');
		expect(k('GRAB RIDES')).toBe('Transport');
		expect(k('SP DIGITAL PTE LTD')).toBe('Utilities & bills');
		expect(k('NETFLIX.COM')).toBe('Subscriptions');
		expect(k('SALARY ACME', 'credit')).toBe('Income');
		expect(k('SALARY ACME', 'debit')).toBeNull();
		expect(k('Payment to parent')).toBeNull();
		expect(k('CREDIT CARD PAYMENT')).toBe('Transfers');
	});

	it('keeps one category', () => {
		expect(oneCategory([1, 10, 2, 11], tagMap)).toEqual([1, 10, 11]);
		expect(oneCategory([99, 10], tagMap)).toEqual([10]);
	});
});

describe('totals', () => {
	const txns = [
		txn({ date: '2026-12-02', payee: 'NTUC', amountCents: 10000, tagIds: [1] }),
		txn({ date: '2026-12-03', payee: 'NTUC refund', amountCents: 2000, direction: 'credit', tagIds: [1] }),
		txn({ date: '2026-12-04', payee: 'Toast Box', amountCents: 1500, tagIds: [2, 11] }),
		txn({ date: '2026-12-05', payee: 'Salary', amountCents: 600000, direction: 'credit', tagIds: [3] }),
		txn({ date: '2026-12-06', payee: 'Card bill', amountCents: 90000, tagIds: [4] }),
		txn({ date: '2026-12-07', payee: 'Unknown shop', amountCents: 700 }),
		txn({ date: '2026-12-08', payee: 'Mystery credit', amountCents: 300, direction: 'credit' })
	];

	it('counts refunds against their category and leaves transfers out', () => {
		const t = totals(txns, tagMap);
		expect(t.spentCents).toBe(10000 - 2000 + 1500 + 700);
		expect(t.incomeCents).toBe(600000 + 300);
		expect(t.byCategory.get(1)).toBe(8000);
		expect(t.byCategory.get(0)).toBe(700);
		expect(t.byTag.get(11)).toBe(1500);
		expect(t.count).toBe(6);
		expect(classify(txns[4], tagMap).flow).toBe('excluded');
	});

	it('totals each month', () => {
		const m = monthlySpend(txns, tagMap, ['2026-11', '2026-12']);
		expect(m[0].spentCents).toBe(0);
		expect(m[1].spentCents).toBe(10200);
	});

	it('keeps 12 months', () => {
		expect(retentionStart('2026-12-20')).toBe('2026-01-01');
		const months = keptMonths('2026-12-20');
		expect(months).toHaveLength(12);
		expect(months[0]).toBe('2026-01');
		expect(months[11]).toBe('2026-12');
	});

	it('finds steady monthly charges', () => {
		const list = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].flatMap((m, i) => [
			txn({ date: `${m}-05`, payee: 'NETFLIX.COM 123', amountCents: 2298, tagIds: [10] }),
			txn({ date: `${m}-10`, payee: 'Random shop', amountCents: 1000 * (i + 1) * (i + 1) })
		]);
		const r = findRecurring(list, tagMap, '2026-12-20');
		expect(r.map((x) => x.payee)).toEqual(['NETFLIX.COM 123']);
		expect(r[0].months).toBe(5);
	});

	it('writes a Claude summary without payee names when asked', () => {
		const opt = { month: '2026-12', months: keptMonths('2026-12-20'), payees: false };
		const text = claudeSummary(txns, TAGS, '2026-12-20', opt);
		expect(text).toContain('## Monthly totals');
		expect(text).toContain('Groceries');
		expect(text).not.toContain('Toast Box');
		expect(claudeSummary(txns, TAGS, '2026-12-20', { ...opt, payees: true })).toContain('Toast Box');
	});
});

// A card statement saved as text (from a PDF): table borders, dates without a year, CR for money in,
// and balance and total lines that aren't transactions.
const STATEMENT = `=== Page 1, table 2 ===
        │  PREVIOUS BALANCE                      │  500.00
06 JUL  │  BILL PAYMENT - BANK INTERNET          │  500.00 CR

=== Page 1, table 3 ===
10 JUN  │  BUS/MRT 123456789                     │  17.02
14 JUN  │  NTUC FAIRPRICE APP PAY                │  7.32
23 JUN  │  APPLE.COM/BILL CORK     │  IRL  │  10.08
24 JUN  │  SHOPEE APPLEPAY         │       │  4.95 CR
03 JUL  │  ANNUAL FEE                            │  1,180.00
        │                         │       │  SUB-TOTAL:  │  718.77
        │                         │       │  TOTAL:      │  718.77`;

describe('statements', () => {
	it('dates without a year take the latest year that is not in the future', () => {
		expect(statementDate('10 JUN', '2026-12-20')).toBe('2026-06-10');
		expect(statementDate('28 Dec', '2027-01-05')).toBe('2026-12-28');
		expect(statementDate('Jan 2', '2027-01-05')).toBe('2027-01-02');
		expect(statementDate('25/12', '2026-12-20')).toBe('2026-12-25');
		expect(statementDate('03/07/2026', '2026-12-20')).toBe('2026-07-03');
		expect(statementDate('31 FEB', '2026-12-20')).toBeNull();
		expect(statementDate('PREVIOUS', '2026-12-20')).toBeNull();
	});

	it('reads a card statement line by line, leaving out balances and totals', () => {
		const { rows, skipped } = parseStatementLines(STATEMENT, '2026-12-20');
		expect(rows.map((r) => [r.date, r.payee, r.amountCents, r.direction])).toEqual([
			['2026-07-06', 'BILL PAYMENT - BANK INTERNET', 50000, 'credit'],
			['2026-06-10', 'BUS/MRT ••••6789', 1702, 'debit'],
			['2026-06-14', 'NTUC FAIRPRICE APP PAY', 732, 'debit'],
			['2026-06-23', 'APPLE.COM/BILL CORK', 1008, 'debit'],
			['2026-06-24', 'SHOPEE APPLEPAY', 495, 'credit'],
			['2026-07-03', 'ANNUAL FEE', 118000, 'debit']
		]);
		expect(rows[3].description).toBe('IRL');
		expect(skipped.map((s) => s.reason)).toEqual(['Balance or total', 'Balance or total', 'Balance or total']);
		expect(countStatementLines(STATEMENT)).toBe(6);
	});

	it('skips a line with an amount and a running balance rather than guess', () => {
		const { rows, skipped } = parseStatementLines('01 JUL  COFFEE  4.50  1,234.00', '2026-12-20');
		expect(rows).toHaveLength(0);
		expect(skipped[0].reason).toBe('More than one amount');
	});

	it('checks the rows Workers AI read against the file', () => {
		const found: StatementRow[] = [
			{ date: '10 JUN', payee: 'BUS/MRT ••••6789', details: '', amount: '17.02', direction: 'debit' },
			{ date: '24 JUN', payee: 'SHOPEE APPLEPAY', details: '', amount: '4.95 CR', direction: 'debit' },
			{ date: '03 JUL', payee: 'ANNUAL FEE', details: '', amount: '1,180.00', direction: 'debit' },
			{ date: '', payee: 'PREVIOUS BALANCE', details: '', amount: '500.00', direction: 'debit' },
			{ date: '11 JUN', payee: 'MADE UP CAFE', details: '', amount: '99.99', direction: 'debit' },
			{ date: '12 JUN', payee: 'NO AMOUNT', details: '', amount: 'n/a', direction: 'debit' },
			{ date: 'someday', payee: 'NTUC FAIRPRICE APP PAY', details: '', amount: '7.32', direction: 'debit' }
		];
		const { rows, skipped } = fromStatementRows(found, STATEMENT, '2026-12-20');
		expect(rows.map((r) => [r.date, r.payee, r.amountCents, r.direction])).toEqual([
			['2026-06-10', 'BUS/MRT ••••6789', 1702, 'debit'],
			// CR in the amount wins over the direction the AI gave.
			['2026-06-24', 'SHOPEE APPLEPAY', 495, 'credit'],
			['2026-07-03', 'ANNUAL FEE', 118000, 'debit']
		]);
		expect(skipped.map((s) => s.reason)).toEqual(['Balance or total', 'Amount not found in the file', 'No amount', 'No date']);
	});

	it('does not accept an amount that is only part of a number in the file', () => {
		const found: StatementRow[] = [{ date: '03 JUL', payee: 'ANNUAL FEE', details: '', amount: '180.00', direction: 'debit' }];
		expect(fromStatementRows(found, STATEMENT, '2026-12-20').skipped[0].reason).toBe('Amount not found in the file');
	});

	it('splits the text into parts for Workers AI, with numbers masked', () => {
		const parts = statementParts(STATEMENT, 4);
		const lines = STATEMENT.split('\n').filter((l) => l.trim()).length;
		expect(parts).toHaveLength(Math.ceil(lines / 4));
		expect(parts.join('\n')).not.toMatch(/123456789/);
		expect(parts.join('\n')).toContain('••••6789');
		expect(parts.join('\n').split('\n')).toHaveLength(lines);
	});

	it('a bill payment received on a card statement is a transfer', () => {
		expect(keywordCategory({ payee: 'BILL PAYMENT - BANK INTERNET', description: '', bankCategory: '', direction: 'credit' })).toBe('Transfers');
		expect(keywordCategory({ payee: 'YOUTRIP', description: '', bankCategory: '', direction: 'debit' })).toBe('Transfers');
	});
});
