import type { CalendarEvent, CalendarKind } from '../../src/lib/core/calendar';
import { addDays, sgToUtc, type IsoDate } from '../../src/lib/core/dates';
import { formatMemberTags, MEMBERS_KEY, parseMemberTags, SOURCE_KEY } from '../../src/lib/core/tags';
import type { Env } from '../env';
import type { CalendarGateway } from './gateway';

/**
 * Google Calendar as a service account. Each calendar is shared with the service account's
 * email ("Make changes to events"); Public holidays is public and read-only.
 * Member tags and app ownership live in the event's private extended properties.
 */

const API = 'https://www.googleapis.com/calendar/v3';
const CACHE_MS = 60_000;

interface ServiceAccount {
	client_email: string;
	private_key: string;
	token_uri?: string;
}

// Per Worker instance: the access token, recent reads, and the last good copy of each read.
let token: { value: string; exp: number; key: string } | null = null;
const cache = new Map<string, { at: number; events: CalendarEvent[] }>();

export class CalendarUnavailable extends Error {}

export class GoogleCalendarGateway implements CalendarGateway {
	constructor(private env: Env) {}

	private calendarId(kind: CalendarKind): string | undefined {
		const id = {
			family: this.env.FAMILY_CALENDAR_ID,
			school: this.env.SCHOOL_CALENDAR_ID,
			payments: this.env.PAYMENTS_CALENDAR_ID,
			holidays: this.env.HOLIDAYS_CALENDAR_ID || 'en.singapore#holiday@group.v.calendar.google.com'
		}[kind];
		return id?.trim() || undefined;
	}

	private requireId(kind: CalendarKind): string {
		const id = this.calendarId(kind);
		if (!id) throw new CalendarUnavailable(`No calendar id is set for ${kind}.`);
		return id;
	}

	private async call(method: string, path: string, body?: unknown): Promise<Response> {
		const res = await fetch(API + path, {
			method,
			headers: { authorization: `Bearer ${await this.accessToken()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined
		});
		return res;
	}

	private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
		const res = await this.call(method, path, body);
		if (!res.ok) throw new CalendarUnavailable(`Google Calendar said ${res.status}: ${(await res.text()).slice(0, 200)}`);
		return (await res.json()) as T;
	}

	async list(from: IsoDate, to: IsoDate, kinds: CalendarKind[]): Promise<CalendarEvent[]> {
		const results = await Promise.all(
			kinds.map(async (kind) => {
				const id = this.calendarId(kind);
				if (!id) return [];
				const key = `${kind}|${from}|${to}`;
				const hit = cache.get(key);
				if (hit && Date.now() - hit.at < CACHE_MS) return hit.events;
				const events: CalendarEvent[] = [];
				let page: string | undefined;
				do {
					const qs = new URLSearchParams({
						timeMin: sgToUtc(from),
						timeMax: sgToUtc(to),
						singleEvents: 'true',
						orderBy: 'startTime',
						maxResults: '2500',
						timeZone: 'Asia/Singapore'
					});
					if (page) qs.set('pageToken', page);
					const r = await this.json<{ items?: GoogleEvent[]; nextPageToken?: string }>('GET', `/calendars/${enc(id)}/events?${qs}`);
					for (const e of r.items ?? []) if (e.status !== 'cancelled') events.push(fromGoogle(kind, e));
					page = r.nextPageToken;
				} while (page);
				cache.set(key, { at: Date.now(), events });
				return events;
			})
		);
		return results.flat().sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
	}

	/** Recent copies for a range, used when Google can't be reached. */
	static lastGood(from: IsoDate, to: IsoDate, kinds: CalendarKind[]): { events: CalendarEvent[]; at: number | null } {
		const events: CalendarEvent[] = [];
		let at: number | null = null;
		for (const kind of kinds) {
			const hit = cache.get(`${kind}|${from}|${to}`);
			if (hit) {
				events.push(...hit.events);
				at = at === null ? hit.at : Math.min(at, hit.at);
			}
		}
		return { events, at };
	}

	async get(kind: CalendarKind, id: string): Promise<CalendarEvent | null> {
		const res = await this.call('GET', `/calendars/${enc(this.requireId(kind))}/events/${enc(id)}`);
		if (res.status === 404 || res.status === 410) return null;
		if (!res.ok) throw new CalendarUnavailable(`Google Calendar said ${res.status}`);
		return fromGoogle(kind, (await res.json()) as GoogleEvent);
	}

	async upsert(ev: CalendarEvent): Promise<CalendarEvent> {
		const cal = enc(this.requireId(ev.calendar));
		const body = toGoogle(ev);
		const saved = ev.id
			? await this.json<GoogleEvent>('PUT', `/calendars/${cal}/events/${enc(ev.id)}`, body)
			: await this.json<GoogleEvent>('POST', `/calendars/${cal}/events`, body);
		invalidate(ev.calendar);
		return fromGoogle(ev.calendar, saved);
	}

	async delete(kind: CalendarKind, id: string): Promise<void> {
		const cal = this.calendarId(kind);
		if (!cal) return;
		const res = await this.call('DELETE', `/calendars/${enc(cal)}/events/${enc(id)}`);
		// Already gone is fine.
		if (!res.ok && res.status !== 404 && res.status !== 410) throw new CalendarUnavailable(`Google Calendar said ${res.status}`);
		invalidate(kind);
	}

	async setMembers(kind: CalendarKind, id: string, memberIds: number[]): Promise<void> {
		await this.json('PATCH', `/calendars/${enc(this.requireId(kind))}/events/${enc(id)}`, {
			extendedProperties: { private: { [MEMBERS_KEY]: formatMemberTags(memberIds) } }
		});
		invalidate(kind);
	}

	async canReach(kind: CalendarKind): Promise<boolean> {
		const id = this.calendarId(kind);
		if (!id) return false;
		try {
			const res = await this.call('GET', `/calendars/${enc(id)}/events?maxResults=1`);
			return res.ok;
		} catch {
			return false;
		}
	}

	private async accessToken(): Promise<string> {
		const json = this.env.GOOGLE_SERVICE_ACCOUNT_JSON;
		if (!json) throw new CalendarUnavailable('Google Calendar is not set up: GOOGLE_SERVICE_ACCOUNT_JSON is missing.');
		if (token && token.key === json.slice(0, 64) && token.exp > Date.now() + 60_000) return token.value;
		const sa = JSON.parse(json) as ServiceAccount;
		const now = Math.floor(Date.now() / 1000);
		const aud = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
		const assertion = await signJwt(
			{ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/calendar', aud, iat: now, exp: now + 3600 },
			sa.private_key
		);
		const res = await fetch(aud, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
		});
		if (!res.ok) throw new CalendarUnavailable(`Google sign-in for the calendar failed (${res.status}).`);
		const r = (await res.json()) as { access_token: string; expires_in: number };
		token = { value: r.access_token, exp: Date.now() + r.expires_in * 1000, key: json.slice(0, 64) };
		return token.value;
	}
}

const enc = encodeURIComponent;

function invalidate(kind: CalendarKind) {
	for (const k of cache.keys()) if (k.startsWith(kind + '|')) cache.delete(k);
}

interface GoogleTime {
	date?: string;
	dateTime?: string;
	timeZone?: string;
}
interface GoogleEvent {
	id: string;
	status?: string;
	summary?: string;
	location?: string;
	description?: string;
	start?: GoogleTime;
	end?: GoogleTime;
	recurrence?: string[];
	recurringEventId?: string;
	extendedProperties?: { private?: Record<string, string> };
}

function fromGoogle(kind: CalendarKind, e: GoogleEvent): CalendarEvent {
	const allDay = !!e.start?.date;
	let start: string;
	let end: string;
	if (allDay) {
		start = e.start!.date!;
		end = e.end?.date ?? addDays(start, 1);
	} else {
		start = new Date(e.start?.dateTime ?? Date.now()).toISOString();
		end = new Date(e.end?.dateTime ?? Date.parse(start) + 3600_000).toISOString();
	}
	const priv = e.extendedProperties?.private ?? {};
	return {
		id: e.id,
		calendar: kind,
		title: e.summary ?? '(No title)',
		allDay,
		start,
		end,
		location: e.location ?? null,
		description: e.description ?? null,
		memberIds: parseMemberTags(priv[MEMBERS_KEY]),
		source: priv[SOURCE_KEY] ?? null,
		recurrence: e.recurrence ?? null,
		recurringEventId: e.recurringEventId ?? null
	};
}

function toGoogle(ev: CalendarEvent) {
	const priv: Record<string, string> = { [MEMBERS_KEY]: formatMemberTags(ev.memberIds) };
	if (ev.source) priv[SOURCE_KEY] = ev.source;
	const time = (v: string) => (ev.allDay ? { date: v } : { dateTime: v, timeZone: 'Asia/Singapore' });
	return {
		summary: ev.title,
		location: ev.location ?? undefined,
		description: ev.description ?? undefined,
		start: time(ev.start),
		end: time(ev.end),
		recurrence: ev.recurrence ?? undefined,
		extendedProperties: { private: priv },
		// Each adult's default notifications for the calendar apply.
		reminders: { useDefault: true }
	};
}

// --- RS256 JWT with WebCrypto ---

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');

async function signJwt(claims: Record<string, unknown>, pem: string): Promise<string> {
	const enc = new TextEncoder();
	const head = b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
	const body = b64url(enc.encode(JSON.stringify(claims)));
	const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
	const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${head}.${body}`));
	return `${head}.${body}.${b64url(sig)}`;
}
