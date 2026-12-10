/** 9 or more digits, allowing single spaces or dashes between them. */
const LONG_NUMBER = /(?:\d[ -]?){9,}\d?/g;

export const SENSITIVE_MESSAGE = "This looks like an account or card number. The app doesn't store those: leave it out.";

export function looksSensitive(text: string | null | undefined): boolean {
	if (!text || !text.trim()) return false;
	for (const m of text.matchAll(LONG_NUMBER)) {
		if (m[0].replace(/\D/g, '').length >= 9) return true;
	}
	return false;
}
