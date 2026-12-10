import { api } from './api.ts';
import { attempt, showToast } from './app.svelte.ts';
import type { Task } from './core/tasks.ts';

/** Ticks a task (or reopens it). Done offers undo, which also removes the repeat it made. */
export async function toggleTask(t: Task, reload: () => Promise<void> | void): Promise<void> {
	const r = await attempt(() => api.post<{ isDone: boolean; createdNextId: number | null }>(`/api/tasks/${t.id}/done`));
	await reload();
	if (r?.isDone)
		showToast(r.createdNextId ? 'Done. Next one added.' : `Done: ${t.title}`, async () => {
			await api.post(`/api/tasks/${t.id}/undo`, { createdNextId: r.createdNextId });
			await reload();
		});
}

/** "Mark paid" or "It went through", with undo. */
export async function payFee(f: { id: number; payee: string }, reload: () => Promise<void> | void): Promise<void> {
	const r = await attempt(() => api.post<{ paymentId: number }>(`/api/fees/${f.id}/paid`));
	await reload();
	if (r)
		showToast(`${f.payee} marked paid`, async () => {
			await api.post(`/api/payments/${r.paymentId}/undo`);
			await reload();
		});
}
