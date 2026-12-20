import { addDays, addMonths, firstOfMonth, isIsoDate, LONG_MONTH_NAMES, MONTH_NAMES, parts, ymd, type IsoDate } from './dates';
import { money } from './fees';

/**
 * Spending: reading a bank's text export, masking numbers, tagging and the totals behind the charts.
 * No I/O here: the browser parses the file, the Worker re-checks and stores the rows.
 */

export type Direction = 'debit' | 'credit';
export type TagKind = 'category' | 'tag';
export type TagRole = 'spending' | 'income' | 'excluded';
export type TagSource = 'none' | 'rule' | 'ai' | 'keywords' | 'manual';

export interface SpendTag {
	id: number;
	name: string;
	kind: TagKind;
	/** Categories only: how the category counts in the totals. */
	role: TagRole;
	sortOrder: number;
}

export interface Txn {
	id: number;
	date: IsoDate;
	payee: string;
	description: string;
	/** Always positive. */
	amountCents: number;
	direction: Direction;
	account: string;
	bankCategory: string;
	tagIds: number[];
	tagSource: TagSource;
	importId: number | null;
}

export const ROLE_NAMES: Record<TagRole, string> = {
	spending: 'Spending',
	income: 'Income',
	excluded: 'Not counted'
};

/** How many months are kept, this month included. */
export const KEEP_MONTHS = 12;

/** First day kept: the 1st of the month 11 months before this one. */
export function retentionStart(today: IsoDate): IsoDate {
	return addMonths(firstOfMonth(today), -(KEEP_MONTHS - 1));
}

/** 'YYYY-MM' for the 12 months kept, oldest first. */
export function keptMonths(today: IsoDate): string[] {
	const start = retentionStart(today);
	return Array.from({ length: KEEP_MONTHS }, (_, i) => addMonths(start, i).slice(0, 7));
}

export const monthKey = (date: IsoDate) => date.slice(0, 7);

/** '2026-12' → 'Dec 2026' (or 'December 2026'). */
export function monthLabel(key: string, long = false): string {
	const [y, m] = key.split('-').map(Number);
	return `${(long ? LONG_MONTH_NAMES : MONTH_NAMES)[m - 1]} ${y}`;
}

/** '1,2,3' → [1, 2, 3]: ids from a comma list, ignoring junk and repeats. */
export function parseIds(value: string | null | undefined): number[] {
	if (!value) return [];
	const out: number[] = [];
	for (const part of String(value).split(',')) {
		const n = Number(part.trim());
		if (Number.isInteger(n) && n > 0 && !out.includes(n)) out.push(n);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Masking
// ---------------------------------------------------------------------------

/** 9 or more digits, allowing single spaces or dashes between them (same rule as the guard). */
const LONG_NUMBER = /(?:\d[ -]?){8,}\d/g;

/** Replaces card and account numbers with ••••1234, keeping the last 4 digits. */
export function maskNumbers(text: string): string {
	return text.replace(LONG_NUMBER, (m) => {
		const digits = m.replace(/\D/g, '');
		return digits.length >= 9 ? `••••${digits.slice(-4)}` : m;
	});
}

// ---------------------------------------------------------------------------
// Reading the file
// ---------------------------------------------------------------------------

const DELIMITERS = [',', '\t', ';', '|'] as const;

/** Picks the delimiter that splits the most lines into the same number of cells. */
export function detectDelimiter(text: string): string {
	const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 40);
	let best: string = ',';
	let bestScore = -1;
	for (const d of DELIMITERS) {
		const counts = lines.map((l) => splitLine(l, d).length).filter((n) => n > 1);
		if (counts.length === 0) continue;
		const freq = new Map<number, number>();
		for (const n of counts) freq.set(n, (freq.get(n) ?? 0) + 1);
		const [width, rows] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
		const score = rows * 10 + width;
		if (score > bestScore) {
			bestScore = score;
			best = d;
		}
	}
	return best;
}

function splitLine(line: string, d: string): string[] {
	return parseDelimited(line, d)[0] ?? [];
}

/** Splits delimited text into rows of cells. Handles quotes, doubled quotes and CRLF. */
export function parseDelimited(text: string, d: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = '';
	let quoted = false;
	const src = text.replace(/^\uFEFF/, '');
	for (let i = 0; i < src.length; i++) {
		const ch = src[i];
		if (quoted) {
			if (ch === '"') {
				if (src[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += ch;
			continue;
		}
		if (ch === '"' && cell.trim() === '') {
			quoted = true;
			cell = '';
		} else if (ch === d) {
			row.push(cell.trim());
			cell = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && src[i + 1] === '\n') i++;
			row.push(cell.trim());
			if (row.some((c) => c !== '')) rows.push(row);
			row = [];
			cell = '';
		} else cell += ch;
	}
	row.push(cell.trim());
	if (row.some((c) => c !== '')) rows.push(row);
	return rows;
}

export type DateOrder = 'dmy' | 'mdy';

const MONTHS: Record<string, number> = {
	jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function validDate(y: number, m: number, d: number): IsoDate | null {
	if (y < 100) y += 2000;
	if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
	const iso = ymd(y, m, d);
	return isIsoDate(iso) && parts(iso)[2] === d ? iso : null;
}

/**
 * Reads the date formats banks use: 2026-12-03, 03/12/2026, 3-12-26, 03 Dec 2026, 3-Dec-26,
 * 03DEC2026, Dec 3, 2026. A time after the date is ignored. Numbers-only dates follow `order`.
 */
export function parseDate(text: string, order: DateOrder = 'dmy'): IsoDate | null {
	const s = text.trim().toLowerCase().replace(/[,]/g, ' ').replace(/\s+/g, ' ');
	if (!s) return null;
	let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ t].*)?$/);
	if (m) return validDate(+m[1], +m[2], +m[3]);
	m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?: .*)?$/);
	if (m) return order === 'dmy' ? validDate(+m[3], +m[2], +m[1]) : validDate(+m[3], +m[1], +m[2]);
	m = s.match(/^(\d{1,2})[ -]?([a-z]{3,9})[ -]?(\d{2}|\d{4})(?: .*)?$/);
	if (m && MONTHS[m[2].slice(0, 3)]) return validDate(+m[3], MONTHS[m[2].slice(0, 3)], +m[1]);
	m = s.match(/^([a-z]{3,9}) (\d{1,2}) (\d{2}|\d{4})(?: .*)?$/);
	if (m && MONTHS[m[1].slice(0, 3)]) return validDate(+m[3], MONTHS[m[1].slice(0, 3)], +m[2]);
	return null;
}

export interface Amount {
	/** Signed: negative when the text had a minus sign or brackets. */
	cents: number;
	/** 'CR' or 'DR' written next to the number. */
	hint: Direction | null;
}

/** '1,234.50', '-12.30', '(12.30)', 'S$ 12.30', '12.30 CR' → cents. Null when it isn't a number. */
export function parseAmount(text: string): Amount | null {
	let s = text.trim();
	if (!s) return null;
	let hint: Direction | null = null;
	const tail = s.match(/\s*\b(cr|dr)\.?$/i) ?? s.match(/^(cr|dr)\b\.?\s*/i);
	if (tail) {
		hint = tail[1].toLowerCase() === 'cr' ? 'credit' : 'debit';
		s = s.replace(tail[0], '');
	}
	let negative = false;
	if (/^\(.*\)$/.test(s)) {
		negative = true;
		s = s.slice(1, -1);
	}
	s = s.replace(/sgd|s\$|\$|\s/gi, '');
	if (s.startsWith('-')) {
		negative = !negative;
		s = s.slice(1);
	} else if (s.endsWith('-')) {
		negative = !negative;
		s = s.slice(0, -1);
	} else if (s.startsWith('+')) s = s.slice(1);
	s = s.replace(/,/g, '');
	if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return null;
	const cents = Math.round(parseFloat(s) * 100);
	return { cents: negative ? -cents : cents, hint };
}

export type AmountMode = 'single' | 'split';

/** Which column holds what. Column numbers are 0-based; null means the file has no such column. */
export interface Mapping {
	/** Row with the column names, or -1 when there is none. */
	headerRow: number;
	date: number;
	payee: number;
	description: number | null;
	mode: AmountMode;
	/** mode 'single': one amount column. */
	amount: number | null;
	/** mode 'single', optional: a column saying DR/CR or Debit/Credit. */
	type: number | null;
	/** mode 'single' without a type column: true when money out is written as a negative number. */
	negativeIsDebit: boolean;
	/** mode 'split': money out and money in columns. */
	debit: number | null;
	credit: number | null;
	category: number | null;
	dateOrder: DateOrder;
}

export const FIELD_NAMES = {
	date: 'Date',
	payee: 'Payee',
	description: 'Description',
	amount: 'Amount',
	type: 'Debit or credit',
	debit: 'Money out',
	credit: 'Money in',
	category: 'Bank category'
} as const;

const HEAD: Record<string, RegExp> = {
	date: /date|posted|time/i,
	debit: /debit|withdraw|money out|paid out|outflow|^dr$|spent/i,
	credit: /credit|deposit|money in|paid in|inflow|^cr$|received/i,
	type: /^type$|dr ?\/ ?cr|cr ?\/ ?dr|indicator|debit ?\/ ?credit|credit ?\/ ?debit|transaction type/i,
	amount: /amount|^value$|sgd|^sum$/i,
	category: /categor/i,
	payee: /payee|merchant|counterparty|beneficiary|^name$|to ?\/ ?from|recipient|vendor/i,
	description: /descr|details|narrative|particular|reference|\bref\b|\bref ?\d|remark|memo|^transaction$|statement|info/i
};

const hasDate = (row: string[]) => row.some((c) => parseDate(c, 'dmy') !== null || parseDate(c, 'mdy') !== null);

/** The column-name row: text cells, no dates, followed by rows that have dates. -1 when there is none. */
export function findHeaderRow(rows: string[][]): number {
	for (let i = 0; i < Math.min(rows.length - 1, 30); i++) {
		const row = rows[i];
		const named = row.filter((c) => c).length;
		// A header names at least a date, a payee and an amount.
		if (named < 3 || hasDate(row)) continue;
		const next = rows.slice(i + 1, i + 4);
		if (next.filter(hasDate).length >= Math.min(2, next.length) && next.every((r) => r.length >= named - 1)) return i;
	}
	return -1;
}

/** The first row after the header that has a date. */
export function firstDataRow(rows: string[][], headerRow: number): number {
	for (let i = headerRow + 1; i < rows.length; i++) if (hasDate(rows[i])) return i;
	return rows.length;
}

/** Day-first unless a numbers-only date in the file can only be month-first (second number above 12). */
export function guessDateOrder(cells: string[]): DateOrder {
	for (const c of cells) {
		const m = c.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.]/);
		if (m && +m[2] > 12 && +m[1] <= 12) return 'mdy';
	}
	return 'dmy';
}

/** Guesses the mapping from the column names, or from the cells when there are none. */
export function guessMapping(rows: string[][]): Mapping {
	const headerRow = findHeaderRow(rows);
	const start = firstDataRow(rows, headerRow);
	const data = rows.slice(start, start + 50);
	const width = Math.max(0, ...data.map((r) => r.length));
	const col = (i: number) => data.map((r) => r[i] ?? '');
	const share = (i: number, test: (c: string) => boolean) => {
		const cells = col(i).filter((c) => c);
		return cells.length ? cells.filter(test).length / cells.length : 0;
	};
	const isDateCol = (i: number) => share(i, (c) => parseDate(c, 'dmy') !== null || parseDate(c, 'mdy') !== null) > 0.8;
	const isNumCol = (i: number) => share(i, (c) => parseAmount(c) !== null) > 0.8;
	const textLength = (i: number) => col(i).reduce((n, c) => n + c.length, 0) / Math.max(1, data.length);

	const used = new Set<number>();
	const pick = (test: (i: number) => boolean): number | null => {
		for (let i = 0; i < width; i++) if (!used.has(i) && test(i)) {
			used.add(i);
			return i;
		}
		return null;
	};
	const head = headerRow >= 0 ? rows[headerRow].map((h) => h.toLowerCase()) : [];
	const byName = (field: string, extra: (i: number) => boolean = () => true) => (head.length ? pick((i) => HEAD[field].test(head[i] ?? '') && extra(i)) : null);

	// Prefer the transaction date to a value or posting date.
	const date =
		(head.length ? pick((i) => /transaction|txn|trans\b/.test(head[i] ?? '') && HEAD.date.test(head[i] ?? '') && isDateCol(i)) : null) ??
		byName('date', isDateCol) ??
		pick(isDateCol) ??
		0;
	used.add(date);
	const type = byName('type', (i) => !isNumCol(i));
	const debit = byName('debit', isNumColOrEmpty);
	const credit = byName('credit', isNumColOrEmpty);
	const amount = debit !== null && credit !== null ? null : (byName('amount', isNumCol) ?? pick(isNumCol));
	const category = byName('category');
	// Text columns, best first: long and varied text (a merchant name) beats short codes (POS, ICT).
	const distinct = (i: number) => new Set(col(i).filter((c) => c)).size / Math.max(1, data.length);
	const textScore = (i: number) => textLength(i) * (0.2 + distinct(i));
	const textCols = (test: (i: number) => boolean) =>
		[...Array(width).keys()].filter((i) => !used.has(i) && !isNumCol(i) && !isDateCol(i) && textLength(i) > 0 && test(i)).sort((a, b) => textScore(b) - textScore(a));
	let payee = byName('payee');
	let description: number | null = null;
	if (payee === null) {
		// No payee column: the best of the description-like columns (or of any text column).
		const named = head.length ? textCols((i) => HEAD.description.test(head[i] ?? '')) : [];
		payee = named[0] ?? textCols(() => true)[0] ?? 0;
	}
	used.add(payee);
	const rest = textCols((i) => !head.length || HEAD.description.test(head[i] ?? '')).filter((i) => textLength(i) > 3);
	description = rest[0] ?? textCols((i) => textLength(i) > 3)[0] ?? null;
	const split = debit !== null && credit !== null;
	return {
		headerRow,
		date,
		payee,
		description,
		mode: split ? 'split' : 'single',
		amount: split ? null : amount,
		type: split ? null : type,
		// Most exports write money out as a negative number. A file where most amounts are negative
		// probably lists card spending as negatives too, so the default holds either way.
		negativeIsDebit: true,
		debit: split ? debit : null,
		credit: split ? credit : null,
		category,
		dateOrder: guessDateOrder(col(date))
	};

	function isNumColOrEmpty(i: number) {
		return col(i).every((c) => !c || parseAmount(c) !== null);
	}
}

/** Identifies a bank's format by its column names, so the mapping can be remembered. */
export function signature(rows: string[][], headerRow: number): string {
	if (headerRow < 0) return `cols:${rows[firstDataRow(rows, -1)]?.length ?? 0}`;
	return rows[headerRow]
		.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
		.join('|')
		.slice(0, 300);
}

export interface ParsedRow {
	date: IsoDate;
	payee: string;
	description: string;
	amountCents: number;
	direction: Direction;
	bankCategory: string;
	/** How many identical rows came before this one in the same file (0 for the first). */
	seq: number;
}

export interface Skipped {
	line: number;
	text: string;
	reason: string;
}

const TYPE_CREDIT = /^(c|cr|credit|deposit|in|incoming|received|refund)\b/i;
const TYPE_DEBIT = /^(d|dr|debit|withdrawal|out|outgoing|payment|purchase|spent)\b/i;

/** Turns the file's rows into transactions with the mapping. Rows without a date or amount are skipped. */
export function applyMapping(rows: string[][], mapping: Mapping): { rows: ParsedRow[]; skipped: Skipped[] } {
	const out: ParsedRow[] = [];
	const skipped: Skipped[] = [];
	const seen = new Map<string, number>();
	const cell = (r: string[], i: number | null) => (i === null ? '' : (r[i] ?? '').trim());
	for (let i = mapping.headerRow + 1; i < rows.length; i++) {
		const r = rows[i];
		const line = i + 1;
		const text = r.join(' · ').slice(0, 120);
		const date = parseDate(cell(r, mapping.date), mapping.dateOrder);
		if (!date) {
			skipped.push({ line, text, reason: 'No date' });
			continue;
		}
		let cents = 0;
		let direction: Direction;
		if (mapping.mode === 'split') {
			const out = parseAmount(cell(r, mapping.debit));
			const inn = parseAmount(cell(r, mapping.credit));
			if (out && out.cents !== 0) {
				cents = Math.abs(out.cents);
				direction = out.cents < 0 ? 'credit' : 'debit';
			} else if (inn && inn.cents !== 0) {
				cents = Math.abs(inn.cents);
				direction = inn.cents < 0 ? 'debit' : 'credit';
			} else {
				skipped.push({ line, text, reason: 'No amount' });
				continue;
			}
		} else {
			const a = parseAmount(cell(r, mapping.amount));
			if (!a || a.cents === 0) {
				skipped.push({ line, text, reason: 'No amount' });
				continue;
			}
			cents = Math.abs(a.cents);
			const type = cell(r, mapping.type);
			if (a.hint) direction = a.hint;
			else if (type && TYPE_CREDIT.test(type)) direction = 'credit';
			else if (type && TYPE_DEBIT.test(type)) direction = 'debit';
			else direction = (a.cents < 0) === mapping.negativeIsDebit ? 'debit' : 'credit';
		}
		const payeeRaw = cell(r, mapping.payee);
		const descRaw = mapping.description === mapping.payee ? '' : cell(r, mapping.description);
		const payee = maskNumbers(payeeRaw || descRaw).replace(/\s+/g, ' ').slice(0, 120);
		const description = maskNumbers(payeeRaw ? descRaw : '').replace(/\s+/g, ' ').slice(0, 300);
		if (!payee) {
			skipped.push({ line, text, reason: 'No payee or description' });
			continue;
		}
		const bankCategory = cell(r, mapping.category).slice(0, 60);
		const key = [date, cents, direction, payee.toLowerCase(), description.toLowerCase()].join('|');
		const seq = seen.get(key) ?? 0;
		seen.set(key, seq + 1);
		out.push({ date, payee, description, amountCents: cents, direction, bankCategory, seq });
	}
	return { rows: out, skipped };
}

// ---------------------------------------------------------------------------
// Statements: text that isn't a clean table, such as a PDF statement saved as text.
// Workers AI reads it into StatementRow; the rules below check every row against the file.
// ---------------------------------------------------------------------------

/** A transaction as read from a statement, with each field as written in the text. */
export interface StatementRow {
	date: string;
	payee: string;
	details: string;
	/** As written, with any CR, DR or minus sign: '891.65 CR'. */
	amount: string;
	direction: Direction | null;
}

/** Balances, totals and other summary lines that look like transactions but aren't. */
const SUMMARY = /\b(previous|opening|closing|new|current|outstanding|statement)? ?balance\b|\bsub-? ?total\b|^total\b|\btotal:|minimum (payment|amount)|payment due|credit limit|amount due/i;

/** A transaction date at the start of a line: '10 JUN', '10 Jun 2026', '10/06', '10/06/26', '2026-06-10', 'Jun 10'. */
const DATE_TOKEN = String.raw`\d{4}-\d{2}-\d{2}|\d{1,2}[ -]?[A-Za-z]{3,9}(?:[ -]?\d{4}|[ -]\d{2}(?![\d.,]))?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|[A-Za-z]{3,9} \d{1,2}(?:,? \d{4})?`;
const AMOUNT_TOKEN = String.raw`\(?[-+]?(?:S\$|SGD ?)?\d[\d,]*\.\d{2}\)?-?(?: ?(?:CR|DR)\b\.?)?`;
const STATEMENT_LINE = new RegExp(String.raw`^\s*(${DATE_TOKEN})\s+(?:(?:${DATE_TOKEN})\s+)?(.+?)\s+(${AMOUNT_TOKEN})\s*$`, 'i');
const BARE_AMOUNT = new RegExp(String.raw`^${AMOUNT_TOKEN}$`, 'i');

/** Splits table borders (│ | tab) and runs of spaces into cells. */
function statementCells(text: string): string[] {
	return text
		.split(/\s*[│┃|\t]\s*|\s{2,}/)
		.map((c) => c.trim())
		.filter(Boolean);
}

/**
 * A date that may have no year ('10 JUN', 'Jun 10', '10/06'). Without a year it takes the latest
 * year that keeps the date no more than 7 days after today, as statements list past spending.
 */
export function statementDate(text: string, today: IsoDate, order: DateOrder = 'dmy'): IsoDate | null {
	const s = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
	const full = parseDate(s, order);
	if (full) return full;
	let m = s.match(/^(\d{1,2})[ -]?([a-z]{3,9})\.?$/);
	let month = 0;
	let day = 0;
	if (m && MONTHS[m[2].slice(0, 3)]) [month, day] = [MONTHS[m[2].slice(0, 3)], +m[1]];
	else if ((m = s.match(/^([a-z]{3,9})\.? (\d{1,2})$/)) && MONTHS[m[1].slice(0, 3)]) [month, day] = [MONTHS[m[1].slice(0, 3)], +m[2]];
	else if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})$/))) [month, day] = order === 'dmy' ? [+m[2], +m[1]] : [+m[1], +m[2]];
	else return null;
	const latest = addDays(today, 7);
	const [y] = parts(today);
	const thisYear = validDate(y, month, day);
	if (thisYear && thisYear <= latest) return thisYear;
	return validDate(y - 1, month, day);
}

/** The file's text cut into parts small enough for one Workers AI call, with long numbers masked. */
export function statementParts(text: string, maxLines = 60, maxChars = 6000): string[] {
	const lines = maskNumbers(text.replace(/^\uFEFF/, ''))
		.split(/\r\n|\n|\r/)
		.map((l) => l.replace(/\s+$/, ''))
		.filter((l) => l.trim());
	const out: string[] = [];
	let part: string[] = [];
	let size = 0;
	for (const line of lines) {
		const l = line.slice(0, 400);
		if (part.length && (part.length >= maxLines || size + l.length > maxChars)) {
			out.push(part.join('\n'));
			part = [];
			size = 0;
		}
		part.push(l);
		size += l.length + 1;
	}
	if (part.length) out.push(part.join('\n'));
	return out;
}

/** How many lines start with a date and end with an amount: a check on what the AI read. */
export function countStatementLines(text: string): number {
	return text.split(/\r\n|\n|\r/).filter((l) => {
		const m = l.match(STATEMENT_LINE);
		return m && !SUMMARY.test(m[2]);
	}).length;
}

const digitsOf = (amount: string) => amount.replace(/[^\d.]/g, '').replace(/^0+(?=\d)/, '');

/** Adds `seq` (the count of identical rows before each one), as applyMapping does. */
function withSeq(rows: Omit<ParsedRow, 'seq'>[]): ParsedRow[] {
	const seen = new Map<string, number>();
	return rows.map((r) => {
		const key = [r.date, r.amountCents, r.direction, r.payee.toLowerCase(), r.description.toLowerCase()].join('|');
		const seq = seen.get(key) ?? 0;
		seen.set(key, seq + 1);
		return { ...r, seq };
	});
}

/**
 * Checks the rows Workers AI read from a statement and turns them into transactions. A row is left
 * out when it is a balance or total, its date or amount can't be read, or its amount isn't in the file
 * (so a made-up row can't get in). CR or a minus sign on the amount wins over the AI's direction.
 */
export function fromStatementRows(found: StatementRow[], source: string, today: IsoDate, order: DateOrder = 'dmy'): { rows: ParsedRow[]; skipped: Skipped[] } {
	const out: Omit<ParsedRow, 'seq'>[] = [];
	const skipped: Skipped[] = [];
	const haystack = source.replace(/,/g, '');
	found.forEach((f, i) => {
		const payee = maskNumbers(String(f.payee ?? '')).replace(/\s+/g, ' ').trim().slice(0, 120);
		const description = maskNumbers(String(f.details ?? '')).replace(/\s+/g, ' ').trim().slice(0, 300);
		const text = [f.date, payee, description, f.amount].filter(Boolean).join(' · ').slice(0, 120);
		const line = i + 1;
		if (!payee) return skipped.push({ line, text, reason: 'No payee' });
		if (SUMMARY.test(payee)) return skipped.push({ line, text, reason: 'Balance or total' });
		const date = statementDate(String(f.date ?? ''), today, order);
		if (!date) return skipped.push({ line, text, reason: 'No date' });
		const amount = parseAmount(String(f.amount ?? ''));
		if (!amount || amount.cents === 0) return skipped.push({ line, text, reason: 'No amount' });
		const digits = digitsOf(String(f.amount));
		if (!new RegExp(String.raw`(?:^|[^\d.])0*${escapeRe(digits)}(?![\d])`).test(haystack)) return skipped.push({ line, text, reason: 'Amount not found in the file' });
		const direction: Direction = amount.hint ?? (amount.cents < 0 ? 'credit' : f.direction === 'credit' ? 'credit' : 'debit');
		out.push({ date, payee, description, amountCents: Math.abs(amount.cents), direction, bankCategory: '' });
	});
	return { rows: withSeq(out), skipped };
}

/**
 * Reads a card statement line by line without AI: a date (the year may be missing), a description
 * and one amount, with CR (or a minus sign) for money in. Used when Workers AI isn't available.
 * A line that ends in two bare amounts (an amount and a balance) is skipped rather than guessed.
 */
export function parseStatementLines(text: string, today: IsoDate, order: DateOrder = 'dmy'): { rows: ParsedRow[]; skipped: Skipped[] } {
	const out: Omit<ParsedRow, 'seq'>[] = [];
	const skipped: Skipped[] = [];
	maskNumbers(text)
		.split(/\r\n|\n|\r/)
		.forEach((raw, i) => {
			const line = i + 1;
			const flat = raw.replace(/[│┃|\t]/g, '  ').replace(/\s+$/, '');
			const display = statementCells(flat).join(' · ').slice(0, 120);
			const m = flat.match(STATEMENT_LINE);
			if (!m) {
				if (new RegExp(String.raw`(?:^|\s)${AMOUNT_TOKEN}\s*$`, 'i').test(flat)) skipped.push({ line, text: display, reason: SUMMARY.test(flat) ? 'Balance or total' : 'No date' });
				return;
			}
			const cells = statementCells(m[2]);
			if (cells.length && SUMMARY.test(cells.join(' '))) return skipped.push({ line, text: display, reason: 'Balance or total' });
			if (cells.length > 1 && BARE_AMOUNT.test(cells[cells.length - 1])) return skipped.push({ line, text: display, reason: 'More than one amount' });
			const date = statementDate(m[1], today, order);
			const amount = parseAmount(m[3]);
			if (!date) return skipped.push({ line, text: display, reason: 'No date' });
			if (!amount || amount.cents === 0) return skipped.push({ line, text: display, reason: 'No amount' });
			const payee = (cells[0] ?? '').slice(0, 120);
			if (!payee) return skipped.push({ line, text: display, reason: 'No payee' });
			const direction: Direction = amount.hint ?? (amount.cents < 0 ? 'credit' : 'debit');
			out.push({ date, payee, description: cells.slice(1).join(' · ').slice(0, 300), amountCents: Math.abs(amount.cents), direction, bankCategory: '' });
		});
	return { rows: withSeq(out), skipped };
}

/** A stable id for a transaction, so importing an overlapping file twice adds nothing. */
export function fingerprint(r: Pick<ParsedRow, 'date' | 'amountCents' | 'direction' | 'payee' | 'description' | 'seq'>): string {
	const key = [r.date, r.amountCents, r.direction, normalizePayee(r.payee), r.description.toLowerCase().replace(/\s+/g, ' ').trim(), r.seq].join('|');
	return hash(key, 1) + hash(key, 7);
}

/** cyrb53: a fast, well-mixed 53-bit string hash, as 14 hex characters. */
function hash(str: string, seed: number): string {
	let h1 = 0xdeadbeef ^ seed;
	let h2 = 0x41c6ce57 ^ seed;
	for (let i = 0; i < str.length; i++) {
		const ch = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

// ---------------------------------------------------------------------------
// Payees, rules and the keyword categoriser
// ---------------------------------------------------------------------------

const PAYEE_NOISE = [
	/\b(nets qr|nets|pos|eps|visa|mastercard|master card|amex|debit card|credit card|card)\s*(purchase|transaction|payment|txn)?\b/g,
	/\b(point-of-sale transaction|point of sale|debit purchase|purchase|retail|contactless|paywave|apple pay|google pay|samsung pay)\b/g,
	/\b(sgp|sg|singapore|sin|pte\.? ?ltd\.?|ltd\.?|llp|inc\.?)\b/g,
	/••••\d{4}/g,
	/\b\d{1,2}[ /-]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g,
	/\b\d+[/.:-]\d+([/.:-]\d+)?\b/g,
	/\d+/g,
	/[*#@_]/g
];

/** 'NETS QR PAYMENT  GRAB*RIDES 1234 SINGAPORE SG' → 'grab rides'. Used to match rules and group payees. */
export function normalizePayee(payee: string): string {
	let s = ` ${payee.toLowerCase()} `;
	for (const re of PAYEE_NOISE) s = s.replace(re, ' ');
	s = s.replace(/[^a-z&'.+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
	return s || payee.toLowerCase().trim();
}

export interface Rule {
	id: number;
	pattern: string;
	tagIds: number[];
}

/** The rule with the longest pattern found in the payee, if any. */
export function matchRule(payee: string, rules: Rule[]): Rule | null {
	const norm = normalizePayee(payee);
	let best: Rule | null = null;
	for (const r of rules) if (r.pattern && norm.includes(r.pattern) && (!best || r.pattern.length > best.pattern.length)) best = r;
	return best;
}

/**
 * Keywords for Singapore merchants and common bank wording, checked in this order
 * (GrabFood is Dining out before Grab is Transport). Used when Workers AI isn't available.
 */
export const KEYWORDS: [string, string[]][] = [
	['Transfers', ['funds transfer', 'fund transfer', 'transfer to own', 'own account', 'credit card payment', 'card payment', 'bill payment visa', 'bill payment mastercard', 'payment thank you', 'top up', 'topup', 'top-up', 'ibg', 'fast transfer', 'interbank', 'giro to own', 'youtrip', 'revolut', 'wise.com']],
	['Income', ['salary', 'payroll', 'sal ', 'bonus', 'dividend', 'interest earned', 'interest credit', 'cpf refund', 'gst voucher', 'cdc voucher', 'baby bonus']],
	['Dining out', ['grabfood', 'grab food', 'foodpanda', 'deliveroo', 'restaurant', 'cafe', 'café', 'coffee', 'starbucks', 'toast box', 'ya kun', 'mcdonald', 'kfc', 'burger', 'pizza', 'kopitiam', 'koufu', 'food court', 'foodcourt', 'hawker', 'bakery', 'bread', 'din tai fung', 'subway', 'jollibee', 'sushi', 'ramen', 'bbq', 'bistro', 'eatery', 'dining', 'food', 'drink', 'bubble tea', 'liho', 'koi', 'gong cha', 'old chang kee', 'swensen']],
	['Groceries', ['ntuc', 'fairprice', 'fair price', 'cold storage', 'giant', 'sheng siong', 'redmart', 'don don donki', 'donki', 'prime supermarket', 'mustafa', 'supermarket', 'grocer', 'market', 'meat', 'fishmonger', 'fruit']],
	['Transport', ['grab', 'gojek', 'tada', 'ryde', 'comfort', 'cdg', 'taxi', 'simplygo', 'transitlink', 'ez-link', 'ezlink', 'bus/mrt', 'mrt', 'anywheel', 'helloride', 'sg bike', 'smrt', 'sbs transit', 'shell', 'esso', 'caltex', 'spc', 'sinopec', 'petrol', 'parking', 'carpark', 'car park', 'erp', 'lta', 'road tax', 'getgo', 'bluesg', 'transport']],
	['Subscriptions', ['netflix', 'spotify', 'disney', 'apple.com', 'apple com bill', 'itunes', 'icloud', 'google storage', 'google one', 'youtube', 'chatgpt', 'openai', 'adobe', 'microsoft', 'office 365', 'amazon prime', 'subscription', 'patreon', 'duolingo', 'claude.ai', 'anthropic']],
	['Utilities & bills', ['sp services', 'sp group', 'sp digital', 'singtel', 'starhub', 'm1 ', 'circles', 'myrepublic', 'viewqwest', 'simba', 'giga', 'pub ', 'city gas', 'senoko', 'geneco', 'keppel electric', 'tuas power', 'utilities', 'electricity', 'water', 'gas', 'mobile', 'broadband', 'internet']],
	['Housing', ['hdb', 'rent', 'rental', 'town council', 'mcst', 'condo', 'mortgage', 'home loan', 'property tax', 'iras property', 'aircon', 'plumber', 'renovation', 'ikea']],
	['Health', ['clinic', 'polyclinic', 'hospital', 'pharmacy', 'guardian', 'watsons', 'unity', 'dental', 'dentist', 'raffles medical', 'parkway', 'medical', 'healthcare', 'optical', 'optometrist', 'physio', 'gym', 'fitness', 'activesg', 'anytime fitness']],
	['Education', ['school', 'moe', 'tuition', 'enrichment', 'kumon', 'student care', 'studentcare', 'academy', 'learning', 'tutor', 'lesson', 'piano', 'swim school', 'music school', 'education', 'course', 'udemy', 'coursera', 'popular book', 'books']],
	['Kids', ['toys', 'kiddy palace', 'mothercare', 'baby', 'kids', 'children', 'playground', 'smiggle', 'pet lovers', 'diapers']],
	['Insurance', ['insurance', 'aia', 'prudential', 'great eastern', 'income insurance', 'ntuc income', 'aviva', 'singlife', 'manulife', 'fwd', 'hsbc life', 'tokio marine', 'msig', 'etiqa', 'chubb', 'axa']],
	['Travel', ['airline', 'airlines', 'airways', 'singapore airlines', 'scoot', 'flyscoot', 'jetstar', 'airasia', 'agoda', 'booking.com', 'expedia', 'hotel', 'resort', 'airbnb', 'klook', 'trip.com', 'traveloka', 'changi', 'travel', 'cruise']],
	['Entertainment', ['cinema', 'golden village', 'gv ', 'shaw', 'cathay', 'steam', 'playstation', 'nintendo', 'xbox', 'zoo', 'mandai', 'wildlife', 'sentosa', 'universal studios', 'concert', 'sistic', 'ticket', 'bowling', 'karaoke', 'museum', 'theme park', 'entertainment', 'games']],
	['Personal care', ['salon', 'barber', 'hair', 'spa', 'nail', 'beauty', 'sephora', 'manicure', 'massage', 'cosmetic']],
	['Gifts & donations', ['donation', 'donate', 'charity', 'giving.sg', 'gift', 'florist', 'flowers', 'red cross', 'community chest', 'mosque', 'church', 'temple', 'zakat']],
	['Fees & charges', ['fee', 'fees', 'charge', 'charges', 'interest charged', 'finance charge', 'late payment', 'annual fee', 'gst @', 'service charge', 'admin charge', 'penalty', 'commission']],
	['Shopping', ['shopee', 'lazada', 'amazon', 'qoo10', 'taobao', 'uniqlo', 'h&m', 'zara', 'cotton on', 'courts', 'harvey norman', 'challenger', 'best denki', 'decathlon', 'daiso', 'muji', 'popular', 'takashimaya', 'tangs', 'isetan', 'robinsons', 'metro', 'shopping', 'mall', 'store', 'shop', 'retail', 'fashion', 'apparel', 'electronics']]
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Each keyword matches at the start of a word: 'rent' finds "rent" and "rental", not "parent". */
const KEYWORD_RES: [string, RegExp][] = KEYWORDS.map(([name, words]) => [name, new RegExp(`(?:^|[^a-z0-9])(?:${words.map(escapeRe).join('|')})`)]);

/** A category name from the keyword list, or null. Only money in can be Income. */
export function keywordCategory(t: { payee: string; description: string; bankCategory: string; direction: Direction }): string | null {
	const hay = ` ${[t.payee, t.description, t.bankCategory].join(' ').toLowerCase().replace(/\s+/g, ' ')} `;
	// A bill payment received on a card statement is the card being paid off.
	if (t.direction === 'credit' && /(?:^|[^a-z])(bill payment|payment received|payment - thank)/.test(hay)) return 'Transfers';
	for (const [name, re] of KEYWORD_RES) {
		if (name === 'Income' && t.direction !== 'credit') continue;
		if (re.test(hay)) return name;
	}
	return null;
}

/** Keeps at most one category: the first one given. */
export function oneCategory(tagIds: number[], tags: Map<number, SpendTag>): number[] {
	let hasCategory = false;
	return tagIds.filter((id) => {
		const t = tags.get(id);
		if (!t) return false;
		if (t.kind !== 'category') return true;
		if (hasCategory) return false;
		hasCategory = true;
		return true;
	});
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export type Flow = 'spend' | 'income' | 'excluded';

/** The transaction's category: the first category tag, in list order. */
export function categoryOf(t: Txn, tags: Map<number, SpendTag>): SpendTag | null {
	let best: SpendTag | null = null;
	for (const id of t.tagIds) {
		const tag = tags.get(id);
		if (tag?.kind === 'category' && (!best || tag.sortOrder < best.sortOrder)) best = tag;
	}
	return best;
}

/**
 * How a transaction counts. Money out counts as spending. Money in counts as income, unless it
 * has a spending category: then it is a refund and lowers that category's spending.
 * Categories set to "Not counted" (Transfers) are left out. `cents` is signed for its flow.
 */
export function classify(t: Txn, tags: Map<number, SpendTag>): { flow: Flow; cents: number; category: SpendTag | null } {
	const category = categoryOf(t, tags);
	if (category?.role === 'excluded') return { flow: 'excluded', cents: 0, category };
	if (t.direction === 'debit') return { flow: 'spend', cents: t.amountCents, category };
	if (category && category.role === 'spending') return { flow: 'spend', cents: -t.amountCents, category };
	return { flow: 'income', cents: t.amountCents, category };
}

export interface Totals {
	spentCents: number;
	incomeCents: number;
	count: number;
	/** Spending by category id; 0 is uncategorised. */
	byCategory: Map<number, number>;
	/** Spending by tag id (tags overlap: one transaction can count under several). */
	byTag: Map<number, number>;
}

export function totals(txns: Txn[], tags: Map<number, SpendTag>): Totals {
	const out: Totals = { spentCents: 0, incomeCents: 0, count: 0, byCategory: new Map(), byTag: new Map() };
	for (const t of txns) {
		const c = classify(t, tags);
		if (c.flow === 'excluded') continue;
		out.count++;
		if (c.flow === 'income') {
			out.incomeCents += c.cents;
			continue;
		}
		out.spentCents += c.cents;
		const key = c.category?.id ?? 0;
		out.byCategory.set(key, (out.byCategory.get(key) ?? 0) + c.cents);
		for (const id of t.tagIds) if (tags.get(id)?.kind === 'tag') out.byTag.set(id, (out.byTag.get(id) ?? 0) + c.cents);
	}
	return out;
}

/** Spending per month for `months` ('YYYY-MM', in order). */
export function monthlySpend(txns: Txn[], tags: Map<number, SpendTag>, months: string[]): { month: string; spentCents: number; incomeCents: number }[] {
	const by = new Map(months.map((m) => [m, { month: m, spentCents: 0, incomeCents: 0 }]));
	for (const t of txns) {
		const row = by.get(monthKey(t.date));
		if (!row) continue;
		const c = classify(t, tags);
		if (c.flow === 'spend') row.spentCents += c.cents;
		else if (c.flow === 'income') row.incomeCents += c.cents;
	}
	return months.map((m) => by.get(m)!);
}

export interface PayeeTotal {
	payee: string;
	count: number;
	spentCents: number;
}

/** Biggest payees by spending. Payees are grouped by their normalised name. */
export function topPayees(txns: Txn[], tags: Map<number, SpendTag>, limit = 8): PayeeTotal[] {
	const by = new Map<string, PayeeTotal>();
	for (const t of txns) {
		const c = classify(t, tags);
		if (c.flow !== 'spend') continue;
		const key = normalizePayee(t.payee);
		const row = by.get(key) ?? { payee: t.payee, count: 0, spentCents: 0 };
		row.count++;
		row.spentCents += c.cents;
		by.set(key, row);
	}
	return [...by.values()]
		.filter((p) => p.spentCents > 0)
		.sort((a, b) => b.spentCents - a.spentCents)
		.slice(0, limit);
}

export interface Recurring {
	payee: string;
	months: number;
	typicalCents: number;
	lastDate: IsoDate;
}

/**
 * Payees charged in at least 3 of the last 6 months with a steady amount (each month within 20% of
 * the median): subscriptions, bills and fees.
 */
export function findRecurring(txns: Txn[], tags: Map<number, SpendTag>, today: IsoDate): Recurring[] {
	const months = keptMonths(today).slice(-6);
	const by = new Map<string, { payee: string; perMonth: Map<string, number>; lastDate: IsoDate }>();
	for (const t of txns) {
		if (t.direction !== 'debit' || classify(t, tags).flow !== 'spend' || !months.includes(monthKey(t.date))) continue;
		const key = normalizePayee(t.payee);
		const row = by.get(key) ?? { payee: t.payee, perMonth: new Map(), lastDate: t.date };
		row.perMonth.set(monthKey(t.date), (row.perMonth.get(monthKey(t.date)) ?? 0) + t.amountCents);
		if (t.date > row.lastDate) row.lastDate = t.date;
		by.set(key, row);
	}
	const out: Recurring[] = [];
	for (const row of by.values()) {
		const amounts = [...row.perMonth.values()].sort((a, b) => a - b);
		if (amounts.length < 3) continue;
		const median = amounts[Math.floor(amounts.length / 2)];
		if (median <= 0 || !amounts.every((a) => Math.abs(a - median) <= median * 0.2)) continue;
		out.push({ payee: row.payee, months: amounts.length, typicalCents: median, lastDate: row.lastDate });
	}
	return out.sort((a, b) => b.typicalCents - a.typicalCents);
}

/** Percentage change from `before` to `now`, rounded; null when there is nothing to compare. */
export function change(now: number, before: number): number | null {
	if (before <= 0) return null;
	return Math.round(((now - before) / before) * 100);
}

// ---------------------------------------------------------------------------
// Copy for Claude
// ---------------------------------------------------------------------------

export interface SummaryOptions {
	/** The month the summary focuses on ('YYYY-MM'). */
	month: string;
	/** All kept months, oldest first. */
	months: string[];
	/** Include payee names, or describe them only by category. */
	payees: boolean;
}

const sgd = (cents: number) => money(cents).replace('S$ ', 'S$');

/**
 * A plain-text summary to paste into Claude, with the request at the top. Only totals, top payees,
 * recurring charges and the month's largest transactions: no account details, no full statement.
 */
export function claudeSummary(txns: Txn[], tagList: SpendTag[], today: IsoDate, opt: SummaryOptions): string {
	const tags = new Map(tagList.map((t) => [t.id, t]));
	const name = (id: number) => (id === 0 ? 'Uncategorised' : (tags.get(id)?.name ?? 'Unknown'));
	const kept = opt.months.filter((m) => m <= opt.month);
	const recent = kept.slice(-6);
	const inMonth = (m: string) => txns.filter((t) => monthKey(t.date) === m);
	const perMonth = new Map(kept.map((m) => [m, totals(inMonth(m), tags)]));
	const all = totals(txns.filter((t) => kept.includes(monthKey(t.date))), tags);
	const avg = (cents: number) => Math.round(cents / Math.max(1, kept.length));
	const focus = perMonth.get(opt.month) ?? totals([], tags);
	const L: string[] = [];

	L.push(`I'm reviewing my family's spending. We live in Singapore and every amount is in SGD. Below is a summary from our family dashboard for ${monthLabel(kept[0] ?? opt.month, true)} to ${monthLabel(opt.month, true)}, focusing on ${monthLabel(opt.month, true)}.`);
	L.push('');
	L.push('Please:');
	L.push('1. Give the 5 most useful insights: trends, spikes, new or unusual charges, and recurring costs worth questioning.');
	L.push(`2. Compare ${monthLabel(opt.month, true)} with our typical month.`);
	L.push('3. Suggest 3 practical, specific actions, each with an estimated monthly saving.');
	L.push("Use only the numbers below and don't invent transactions. Keep it short.");
	L.push('');
	L.push('Notes: "Spent" is money out minus refunds. Transfers between our own accounts and card bill payments are left out. A transaction has one category and can have several tags, so tag totals overlap.');
	L.push('');

	L.push('## Monthly totals');
	L.push('| Month | Spent | Income | Transactions |');
	L.push('| --- | --- | --- | --- |');
	for (const m of kept) {
		const t = perMonth.get(m)!;
		L.push(`| ${monthLabel(m)} | ${sgd(t.spentCents)} | ${sgd(t.incomeCents)} | ${t.count} |`);
	}
	L.push(`| Monthly average | ${sgd(avg(all.spentCents))} | ${sgd(avg(all.incomeCents))} | |`);
	L.push('');

	const catIds = [...all.byCategory.keys()].sort((a, b) => (all.byCategory.get(b) ?? 0) - (all.byCategory.get(a) ?? 0));
	if (catIds.length) {
		L.push('## Spending by category');
		L.push(`| Category | ${recent.map((m) => monthLabel(m)).join(' | ')} | Monthly average |`);
		L.push(`| --- | ${recent.map(() => '---').join(' | ')} | --- |`);
		for (const id of catIds) {
			const cells = recent.map((m) => sgd(perMonth.get(m)!.byCategory.get(id) ?? 0));
			L.push(`| ${name(id)} | ${cells.join(' | ')} | ${sgd(avg(all.byCategory.get(id) ?? 0))} |`);
		}
		L.push('');
	}

	const tagIds = [...all.byTag.keys()].sort((a, b) => (all.byTag.get(b) ?? 0) - (all.byTag.get(a) ?? 0));
	if (tagIds.length) {
		L.push('## Tags');
		L.push(`| Tag | ${monthLabel(opt.month)} | All months | Monthly average |`);
		L.push('| --- | --- | --- | --- |');
		for (const id of tagIds) L.push(`| ${name(id)} | ${sgd(focus.byTag.get(id) ?? 0)} | ${sgd(all.byTag.get(id) ?? 0)} | ${sgd(avg(all.byTag.get(id) ?? 0))} |`);
		L.push('');
	}

	const keptTxns = txns.filter((t) => kept.includes(monthKey(t.date)));
	const label = (t: Txn | PayeeTotal | Recurring, i: number) => (opt.payees ? t.payee : `Payee ${i + 1}`);
	const payees = topPayees(keptTxns, tags, 12);
	if (payees.length) {
		L.push('## Top payees, all months');
		L.push('| Payee | Transactions | Spent |');
		L.push('| --- | --- | --- |');
		payees.forEach((p, i) => L.push(`| ${label(p, i)} | ${p.count} | ${sgd(p.spentCents)} |`));
		L.push('');
	}

	const recurring = findRecurring(keptTxns, tags, today);
	if (recurring.length) {
		L.push('## Recurring charges (3 or more of the last 6 months)');
		L.push('| Payee | Months charged | Typical amount | Last charged |');
		L.push('| --- | --- | --- | --- |');
		recurring.forEach((r, i) => L.push(`| ${label(r, i)} | ${r.months} | ${sgd(r.typicalCents)} | ${r.lastDate} |`));
		L.push('');
	}

	const largest = inMonth(opt.month)
		.filter((t) => classify(t, tags).flow === 'spend' && t.direction === 'debit')
		.sort((a, b) => b.amountCents - a.amountCents)
		.slice(0, 10);
	if (largest.length) {
		L.push(`## Largest payments in ${monthLabel(opt.month, true)}`);
		L.push('| Date | Payee | Category | Tags | Amount |');
		L.push('| --- | --- | --- | --- | --- |');
		largest.forEach((t, i) => {
			const cat = categoryOf(t, tags)?.name ?? 'Uncategorised';
			const tagNames = t.tagIds.map((id) => tags.get(id)).filter((x) => x?.kind === 'tag').map((x) => x!.name).join(', ');
			L.push(`| ${t.date} | ${opt.payees ? t.payee : cat + ' payment ' + (i + 1)} | ${cat} | ${tagNames || '-'} | ${sgd(t.amountCents)} |`);
		});
	}
	return L.join('\n').trim() + '\n';
}
