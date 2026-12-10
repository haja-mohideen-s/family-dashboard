import { CALENDAR_NAMES, type CalendarEvent } from './core/calendar';
import { clock, utcToSgTime } from './core/dates';
import { tint, type Member } from './core/members';

export const INK = '#17212B';

/** CSS variables for a member colour and its pale tint. */
export function vars(colour: string | undefined | null): string {
	const c = colour ?? INK;
	return `--c:${c};--t:${tint(c, 0.12)}`;
}

/** A lighter colour that reads on the night background. */
export function night(hex: string): string {
	if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#C9D2DC';
	const mix = (i: number) => {
		const c = parseInt(hex.slice(i, i + 2), 16);
		return Math.round(c + (255 - c) * 0.38)
			.toString(16)
			.padStart(2, '0');
	};
	return `#${mix(1)}${mix(3)}${mix(5)}`;
}

/** 'Haja', 'Mira + Ilyas', 'Everyone'. */
export function who(e: CalendarEvent, members: Member[]): string {
	if (e.calendar === 'holidays') return 'Public holiday';
	if (e.memberIds.length === 0) return 'Everyone';
	return members
		.filter((m) => e.memberIds.includes(m.id))
		.map((m) => m.name)
		.join(' + ');
}

/** The adult doing it, else the child; ink when it's for everyone. */
export function eventColour(e: CalendarEvent, members: Member[]): string {
	if (e.calendar === 'holidays') return '#C2410C';
	const tagged = members.filter((m) => e.memberIds.includes(m.id));
	if (tagged.length === 0) return INK;
	return (tagged.find((m) => m.role === 'adult') ?? tagged[0]).colour;
}

export const timeOf = (iso: string) => clock(utcToSgTime(iso));

export function eventTime(e: CalendarEvent): string {
	return e.allDay ? 'All day' : timeOf(e.start);
}

export const calendarName = (k: CalendarEvent['calendar']) => CALENDAR_NAMES[k];

export function plural(n: number, one: string, many: string): string {
	return n === 1 ? `1 ${one}` : `${n} ${many}`;
}

export function memberById(members: Member[], id: number | null | undefined): Member | undefined {
	return id == null ? undefined : members.find((m) => m.id === id);
}
