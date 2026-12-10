import { addDays, dayOfWeek, type IsoDate } from './dates';

export interface SchoolPeriod {
	id?: number;
	year: number;
	name: string;
	start: IsoDate;
	end: IsoDate;
	isHoliday: boolean;
	schoolEventId?: string | null;
}

const p = (name: string, year: number, start: string, end: string, isHoliday: boolean): SchoolPeriod => ({
	name,
	year,
	start: `${year}-${start}`,
	end: `${year}-${end}`,
	isHoliday
});

/** MOE 2027 school terms and holidays (primary and secondary). */
export function moe2027(): SchoolPeriod[] {
	return [
		p('Term I', 2027, '01-04', '03-12', false),
		p('March holidays', 2027, '03-13', '03-21', true),
		p('Term II', 2027, '03-22', '05-28', false),
		p('June holidays', 2027, '05-29', '06-27', true),
		p('Term III', 2027, '06-28', '09-03', false),
		p('September holidays', 2027, '09-04', '09-12', true),
		p('Term IV', 2027, '09-13', '11-19', false),
		p('Year-end holidays', 2027, '11-20', '12-31', true)
	];
}

export function moe2026YearEnd(): SchoolPeriod[] {
	return [p('Year-end holidays', 2026, '11-21', '12-31', true)];
}

const covers = (pd: SchoolPeriod, d: IsoDate) => d >= pd.start && d <= pd.end;

export function holidayOn(periods: SchoolPeriod[], date: IsoDate): SchoolPeriod | undefined {
	return periods.find((pd) => pd.isHoliday && covers(pd, date));
}

export function isHoliday(periods: SchoolPeriod[], date: IsoDate): boolean {
	return holidayOn(periods, date) !== undefined;
}

export function isSchoolDay(periods: SchoolPeriod[], date: IsoDate, publicHolidays?: Set<IsoDate>): boolean {
	const dow = dayOfWeek(date);
	if (dow === 0 || dow === 6) return false;
	if (publicHolidays?.has(date)) return false;
	return periods.some((pd) => !pd.isHoliday && covers(pd, date));
}

export function countSchoolDays(periods: SchoolPeriod[], start: IsoDate, end: IsoDate, publicHolidays?: Set<IsoDate>): number {
	let n = 0;
	for (let d = start; d <= end; d = addDays(d, 1)) if (isSchoolDay(periods, d, publicHolidays)) n++;
	return n;
}

export function termStarts(periods: SchoolPeriod[]): IsoDate[] {
	return periods.filter((pd) => !pd.isHoliday).map((pd) => pd.start).sort();
}

export function nextTermAfter(periods: SchoolPeriod[], date: IsoDate): SchoolPeriod | undefined {
	return periods.filter((pd) => !pd.isHoliday && pd.start > date).sort((a, b) => (a.start < b.start ? -1 : 1))[0];
}
