import { api } from './api';
import type { Member } from './core/members';
import type { Me } from './types';

/** Who is signed in, and the family. Loaded once by the root layout. */
export const session = $state<{ loaded: boolean; me: Me | null; members: Member[] }>({ loaded: false, me: null, members: [] });

export async function loadSession(): Promise<Me> {
	const me = await api.get<Me>('/api/me');
	session.me = me;
	if (me.member) session.members = await api.get<Member[]>('/api/members');
	session.loaded = true;
	return me;
}

export const meId = () => session.me?.member?.id ?? 0;

// --- Toast: one message at a time, with an optional undo ---

export const toast = $state<{ id: number; message: string | null; undo: (() => Promise<void> | void) | null }>({ id: 0, message: null, undo: null });
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showToast(message: string, undo?: () => Promise<void> | void, seconds?: number): void {
	clearTimeout(toastTimer);
	toast.id++;
	toast.message = message;
	toast.undo = undo ?? null;
	toastTimer = setTimeout(clearToast, (seconds ?? (undo ? 6 : 4)) * 1000);
}

export function clearToast(): void {
	toast.message = null;
	toast.undo = null;
}

/** Runs a change and shows the server's message if it is refused. */
export async function attempt<T>(work: () => Promise<T>, done?: string, undo?: () => Promise<void>): Promise<T | undefined> {
	try {
		const r = await work();
		if (done) showToast(done, undo);
		return r;
	} catch (e) {
		showToast(e instanceof Error ? e.message : 'Something went wrong.');
		return undefined;
	}
}

// --- Live updates: poll the changes feed while the app is on screen ---

export type Topic = 'tasks' | 'grocery' | 'fees' | 'goals' | 'trips' | 'calendar' | 'members' | 'spending';
type Listener = { topics: Topic[]; fn: () => void };
const listeners = new Set<Listener>();
let lastId = 0;
let polling = false;

/** Calls `fn` when another change in one of `topics` arrives. Returns the unsubscribe function. */
export function onChange(topics: Topic[], fn: () => void): () => void {
	const l = { topics, fn };
	listeners.add(l);
	return () => listeners.delete(l);
}

interface ChangeFeed {
	last: number;
	items: { id: number; topic: Topic; byMemberId: number | null; summary: string | null }[];
}

async function pollOnce(): Promise<void> {
	const feed = await api.get<ChangeFeed>(`/api/changes?after=${lastId}`);
	const first = lastId === 0;
	lastId = feed.last;
	if (first) return;
	const topics = new Set(feed.items.map((i) => i.topic));
	if (topics.has('members') && session.me?.member) session.members = await api.get<Member[]>('/api/members');
	for (const l of listeners) if (l.topics.some((t) => topics.has(t))) l.fn();
	const mine = meId();
	const other = feed.items.filter((i) => i.byMemberId && i.byMemberId !== mine && i.summary).at(-1);
	if (other) {
		const name = session.members.find((m) => m.id === other.byMemberId)?.name ?? 'Someone';
		showToast(`${name} ${other.summary}`);
	}
}

/** Starts polling every 5 s while the page is visible, and right away when it comes back. */
export function startPolling(): () => void {
	if (polling) return () => {};
	polling = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const tick = async () => {
		clearTimeout(timer);
		if (document.visibilityState === 'visible') await pollOnce().catch(() => {});
		timer = setTimeout(tick, 5000);
	};
	const onVisible = () => document.visibilityState === 'visible' && tick();
	document.addEventListener('visibilitychange', onVisible);
	tick();
	return () => {
		polling = false;
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', onVisible);
	};
}

// --- Today in Singapore, ticking each minute ---

import { sgToday, utcToSgTime } from './core/dates';
export const clockNow = $state({ today: sgToday(), time: utcToSgTime(new Date().toISOString()), iso: new Date().toISOString() });
setInterval(() => {
	const iso = new Date().toISOString();
	clockNow.iso = iso;
	clockNow.today = sgToday();
	clockNow.time = utcToSgTime(iso);
}, 30_000);
