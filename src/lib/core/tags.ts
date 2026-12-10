/** Keys in a Google Calendar event's extendedProperties.private. */
export const MEMBERS_KEY = 'fd_members';
export const SOURCE_KEY = 'fd_source';

export function formatMemberTags(ids: number[]): string {
	return [...ids].sort((a, b) => a - b).join(',');
}

export function parseMemberTags(value: string | null | undefined): number[] {
	if (!value || !value.trim()) return [];
	const out: number[] = [];
	for (const part of value.split(',')) {
		const s = part.trim();
		if (!/^\d+$/.test(s)) continue;
		const n = Number(s);
		if (n > 0 && !out.includes(n)) out.push(n);
	}
	return out;
}
