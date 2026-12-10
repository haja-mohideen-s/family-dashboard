/** An error the user should see, e.g. "Give the task a title." */
export class UserError extends Error {
	constructor(
		message: string,
		public status = 400,
		public field?: string
	) {
		super(message);
	}
}

export const notFound = (what: string) => new UserError(`That ${what} was deleted.`, 404);

import { looksSensitive, SENSITIVE_MESSAGE } from '../src/lib/core/guard';

/** Refuses text that looks like a card or account number. */
export function ensureNotSensitive(text: string | null | undefined, field: string): void {
	if (looksSensitive(text)) throw new UserError(SENSITIVE_MESSAGE, 400, field);
}

// Request body readers: the API accepts JSON only and checks every field.
export type Body = Record<string, unknown>;

export function str(b: Body, key: string, max = 500): string {
	const v = b[key];
	if (v === undefined || v === null) return '';
	if (typeof v !== 'string') throw new UserError(`${key} must be text.`);
	return v.trim().slice(0, max);
}

export function optStr(b: Body, key: string, max = 2000): string | null {
	const s = str(b, key, max);
	return s ? s : null;
}

export function bool(b: Body, key: string): boolean {
	return b[key] === true;
}

export function optInt(b: Body, key: string): number | null {
	const v = b[key];
	if (v === undefined || v === null || v === '') return null;
	if (typeof v !== 'number' || !Number.isInteger(v)) throw new UserError(`${key} must be a whole number.`);
	return v;
}

export function int(b: Body, key: string): number {
	const v = optInt(b, key);
	if (v === null) throw new UserError(`${key} is missing.`);
	return v;
}

export function intList(b: Body, key: string): number[] {
	const v = b[key];
	if (v === undefined || v === null) return [];
	if (!Array.isArray(v) || !v.every((x) => Number.isInteger(x))) throw new UserError(`${key} must be a list of ids.`);
	return [...new Set(v as number[])];
}

export function oneOf<T extends string>(b: Body, key: string, allowed: readonly T[], fallback?: T): T {
	const v = b[key];
	if ((v === undefined || v === null) && fallback !== undefined) return fallback;
	if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new UserError(`${key} is not valid.`);
	return v as T;
}
