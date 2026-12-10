export type MemberRole = 'adult' | 'child';

export interface Member {
	id: number;
	name: string;
	colour: string;
	role: MemberRole;
	googleEmail: string | null;
	schoolLevel: string | null;
	sortOrder: number;
}

export const PALETTE: { hex: string; name: string }[] = [
	{ hex: '#2B59C3', name: 'Blue' },
	{ hex: '#8A3FB8', name: 'Purple' },
	{ hex: '#D6336C', name: 'Rose' },
	{ hex: '#13896F', name: 'Green' },
	{ hex: '#B7791F', name: 'Ochre' },
	{ hex: '#C2410C', name: 'Orange' }
];

export function initial(name: string): string {
	return name ? name[0].toUpperCase() : '?';
}

/** A pale tint of a colour, for backgrounds. */
export function tint(hex: string, strength = 0.12): string {
	if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#F3F4F6';
	const mix = (i: number) => {
		const c = parseInt(hex.slice(i, i + 2), 16);
		return Math.round(255 - (255 - c) * strength)
			.toString(16)
			.toUpperCase()
			.padStart(2, '0');
	};
	return `#${mix(1)}${mix(3)}${mix(5)}`;
}

export function isHexColour(s: unknown): s is string {
	return typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
}
