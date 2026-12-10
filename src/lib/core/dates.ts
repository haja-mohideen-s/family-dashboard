// Dates and times in Singapore time (UTC+8, no daylight saving).
// A calendar date is a 'YYYY-MM-DD' string; an instant is a UTC ISO string.

export type IsoDate = string;
export const SGT_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86_400_000;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function ymd(y: number, m: number, d: number): IsoDate {
	return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

export function parts(date: IsoDate): [number, number, number] {
	const [y, m, d] = date.split('-').map(Number);
	return [y, m, d];
}

/** Days since 1970-01-01. */
export function dayNumber(date: IsoDate): number {
	const [y, m, d] = parts(date);
	return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDayNumber(n: number): IsoDate {
	const dt = new Date(n * DAY_MS);
	return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: IsoDate, days: number): IsoDate {
	return fromDayNumber(dayNumber(date) + days);
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: IsoDate): number {
	return (((dayNumber(date) + 4) % 7) + 7) % 7;
}

export function isLeap(y: number): boolean {
	return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
	return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/** Same day of month, clamped to the month's length. */
export function clampDate(y: number, m: number, d: number): IsoDate {
	return ymd(y, m, Math.min(d, daysInMonth(y, m)));
}

export function addMonths(date: IsoDate, months: number): IsoDate {
	const [y, m, d] = parts(date);
	const idx = y * 12 + (m - 1) + months;
	return clampDate(Math.floor(idx / 12), (idx % 12) + 1, d);
}

export function addYears(date: IsoDate, years: number): IsoDate {
	return addMonths(date, years * 12);
}

export function firstOfMonth(date: IsoDate): IsoDate {
	const [y, m] = parts(date);
	return ymd(y, m, 1);
}

export function daysUntil(today: IsoDate, date: IsoDate): number {
	return dayNumber(date) - dayNumber(today);
}

/** Today in Singapore. */
export function sgToday(now: Date | number = Date.now()): IsoDate {
	return utcToSgDate(new Date(now).toISOString());
}

export function utcToSgDate(iso: string): IsoDate {
	const dt = new Date(Date.parse(iso) + SGT_OFFSET_MS);
	return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** 'HH:mm' in Singapore. */
export function utcToSgTime(iso: string): string {
	const dt = new Date(Date.parse(iso) + SGT_OFFSET_MS);
	return `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
}

/** A Singapore date and 'HH:mm' as a UTC ISO string. */
export function sgToUtc(date: IsoDate, time = '00:00'): string {
	const [y, m, d] = parts(date);
	const [hh, mm] = time.split(':').map(Number);
	return new Date(Date.UTC(y, m - 1, d, hh, mm) - SGT_OFFSET_MS).toISOString();
}

export function countdown(today: IsoDate, date: IsoDate): string {
	const d = daysUntil(today, date);
	if (d === 0) return 'Today';
	if (d === 1) return 'Tomorrow';
	if (d === -1) return 'Yesterday';
	return d < 0 ? `${-d} days ago` : `${d} days`;
}

/** '07:45' → '7:45 am'. */
export function clock(time: string): string {
	const [h, m] = time.split(':').map(Number);
	const h12 = h % 12 === 0 ? 12 : h % 12;
	return `${h12}:${pad(m)} ${h < 12 ? 'am' : 'pm'}`;
}

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const LONG_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const LONG_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'Thu 10 Dec'. */
export function shortDate(date: IsoDate): string {
	const [, m, d] = parts(date);
	return `${DAY_NAMES[dayOfWeek(date)]} ${d} ${MONTH_NAMES[m - 1]}`;
}

/** '10 Dec 2026'. */
export function dayMonthYear(date: IsoDate): string {
	const [y, m, d] = parts(date);
	return `${d} ${MONTH_NAMES[m - 1]} ${y}`;
}

/** '10 Dec'. */
export function dayMonth(date: IsoDate): string {
	const [, m, d] = parts(date);
	return `${d} ${MONTH_NAMES[m - 1]}`;
}

export function isIsoDate(s: unknown): s is IsoDate {
	if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
	const [y, m, d] = parts(s);
	return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function isTime(s: unknown): s is string {
	return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
	return a < b ? a : b;
}
export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
	return a > b ? a : b;
}
