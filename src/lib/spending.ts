import { api } from './api';

export interface AutoTagStep {
	tagged: number;
	processed: number;
	remaining: number;
	engine: 'ai' | 'keywords' | 'rules';
	note: string | null;
}

/**
 * Calls auto-tag until nothing is left (each call handles a batch of payees).
 * `progress` gets the running count of transactions handled and how many are left.
 */
export async function runAutoTag(progress: (done: number, left: number) => void, month?: string): Promise<{ tagged: number; processed: number; engine: AutoTagStep['engine']; note: string | null }> {
	let tagged = 0;
	let processed = 0;
	let engine: AutoTagStep['engine'] = 'rules';
	let note: string | null = null;
	for (let i = 0; i < 60; i++) {
		const r = await api.post<AutoTagStep>('/api/spending/auto-tag', month ? { month } : {});
		tagged += r.tagged;
		processed += r.processed;
		if (r.engine !== 'rules') engine = r.engine;
		note = note ?? r.note;
		progress(processed, r.remaining);
		if (r.remaining === 0 || r.processed === 0) break;
	}
	return { tagged, processed, engine, note };
}

/** 'S$1.2k', 'S$860', for chart labels. */
export function compactMoney(cents: number): string {
	const d = cents / 100;
	if (Math.abs(d) >= 10000) return `S$${Math.round(d / 1000)}k`;
	if (Math.abs(d) >= 1000) return `S$${(d / 1000).toFixed(1).replace(/\.0$/, '')}k`;
	return `S$${Math.round(d)}`;
}

export const ENGINE_NAMES = { ai: 'Workers AI', keywords: 'the keyword list', rules: 'your payee rules' } as const;
