import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Member } from '../src/lib/core/members';
import { first, run } from './db';
import { isDemo, type Env } from './env';
import type { Ctx } from './context';
import { UserError } from './http';

/**
 * Sign-in: Google OAuth (code flow) in the Worker, then an HMAC-signed session cookie.
 * Only adults listed in `members` can sign in; ADMIN_EMAIL can sign in once to set up the family.
 * The wall tablet pairs with a 6-digit code and gets a long-lived, read-only, revocable cookie.
 */

export const SESSION_COOKIE = 'fd_session';
export const WALL_COOKIE = 'fd_wall';
const STATE_COOKIE = 'fd_oauth';
const SESSION_DAYS = 30;
const WALL_DAYS = 365;
const enc = new TextEncoder();

interface SessionPayload {
	/** Member id, or 0 for the one-time setup session. */
	m: number;
	/** Email the session was made for. */
	e: string;
	exp: number;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function secret(env: Env): string {
	if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 32) return env.SESSION_SECRET;
	if (isDemo(env)) return 'demo-mode-only-secret-not-for-real-use-0000';
	throw new Error('SESSION_SECRET must be set (32 or more characters).');
}

async function hmac(env: Env, data: string): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey('raw', enc.encode(secret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let d = 0;
	for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
	return d === 0;
}

export async function signSession(env: Env, p: SessionPayload): Promise<string> {
	const body = b64url(enc.encode(JSON.stringify(p)));
	return `${body}.${b64url(await hmac(env, body))}`;
}

export async function readSession(env: Env, cookie: string | undefined): Promise<SessionPayload | null> {
	if (!cookie) return null;
	const [body, sig] = cookie.split('.');
	if (!body || !sig) return null;
	try {
		if (!equal(fromB64url(sig), await hmac(env, body))) return null;
		const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as SessionPayload;
		return p.exp > Date.now() ? p : null;
	} catch {
		return null;
	}
}

const cookieOpts = (c: Context, days: number) => ({
	httpOnly: true,
	secure: new URL(c.req.url).protocol === 'https:',
	sameSite: 'Lax' as const,
	path: '/',
	maxAge: days * 86400
});

export async function startSession(c: Context, env: Env, memberId: number, email: string): Promise<void> {
	const token = await signSession(env, { m: memberId, e: email, exp: Date.now() + SESSION_DAYS * 86_400_000 });
	setCookie(c, SESSION_COOKIE, token, cookieOpts(c, SESSION_DAYS));
}

export function endSession(c: Context): void {
	deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export interface Who {
	member: Member | null;
	/** Signed in as ADMIN_EMAIL before the family exists. */
	setupEmail: string | null;
	wallDeviceId: number | null;
}

/** Works out who is calling. Every request re-checks the member, so removing someone takes effect at once. */
export async function whoIs(c: Context, ctx: Ctx): Promise<Who> {
	const who: Who = { member: null, setupEmail: null, wallDeviceId: null };
	const s = await readSession(ctx.env, getCookie(c, SESSION_COOKIE));
	if (s) {
		if (s.m === 0) {
			const anyMember = await first(ctx.db, 'SELECT id FROM members LIMIT 1');
			if (!anyMember && s.e === ctx.env.ADMIN_EMAIL?.trim().toLowerCase()) who.setupEmail = s.e;
		} else {
			const m = await first<Member>(ctx.db, "SELECT * FROM members WHERE id = ? AND role = 'adult'", s.m);
			if (m && (isDemo(ctx.env) || m.googleEmail === s.e)) who.member = m;
		}
	}
	if (!who.member) {
		// A paired device sends its token as a cookie (wall tablet) or a bearer header (iPhone widget).
		const bearer = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
		who.wallDeviceId = await checkWall(ctx, getCookie(c, WALL_COOKIE) ?? bearer);
	}
	return who;
}

// --- Google OAuth ---

function redirectUri(c: Context): string {
	return new URL('/auth/callback', c.req.url).toString();
}

/** Only same-site paths, never another host. */
export function safeReturn(path: string | undefined): string {
	return path && /^\/(?![/\\])/.test(path) ? path : '/';
}

export async function googleStart(c: Context, ctx: Ctx): Promise<Response> {
	if (!ctx.env.GOOGLE_CLIENT_ID) throw new UserError('Google sign-in is not set up: GOOGLE_CLIENT_ID is missing.', 500);
	const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
	const expires = new Date(Date.now() + 10 * 60_000).toISOString();
	await run(ctx.db, 'INSERT INTO oauth_states (state, return_url, expires_at) VALUES (?, ?, ?)', state, safeReturn(c.req.query('return')), expires);
	setCookie(c, STATE_COOKIE, state, { ...cookieOpts(c, 1), maxAge: 600 });
	const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
	url.search = new URLSearchParams({
		client_id: ctx.env.GOOGLE_CLIENT_ID,
		redirect_uri: redirectUri(c),
		response_type: 'code',
		scope: 'openid email',
		state,
		prompt: 'select_account'
	}).toString();
	return c.redirect(url.toString());
}

export async function googleCallback(c: Context, ctx: Ctx): Promise<Response> {
	const state = c.req.query('state') ?? '';
	const code = c.req.query('code');
	const cookieState = getCookie(c, STATE_COOKIE);
	deleteCookie(c, STATE_COOKIE, { path: '/' });
	const row = await first<{ returnUrl: string; expiresAt: string }>(ctx.db, 'SELECT * FROM oauth_states WHERE state = ?', state);
	await run(ctx.db, 'DELETE FROM oauth_states WHERE state = ?', state);
	if (!code || !row || state !== cookieState || row.expiresAt < new Date().toISOString()) return c.redirect('/login?error=expired');

	const res = await fetch('https://oauth2.googleapis.com/token', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({
			code,
			client_id: ctx.env.GOOGLE_CLIENT_ID ?? '',
			client_secret: ctx.env.GOOGLE_CLIENT_SECRET ?? '',
			redirect_uri: redirectUri(c),
			grant_type: 'authorization_code'
		})
	});
	if (!res.ok) return c.redirect('/login?error=google');
	const { id_token } = (await res.json()) as { id_token?: string };
	// The ID token came straight from Google's token endpoint over TLS, so its claims can be read directly.
	const claims = id_token ? (JSON.parse(new TextDecoder().decode(fromB64url(id_token.split('.')[1]))) as { email?: string; email_verified?: boolean; aud?: string }) : null;
	if (!claims?.email || claims.email_verified !== true || claims.aud !== ctx.env.GOOGLE_CLIENT_ID) return c.redirect('/login?error=google');
	const email = claims.email.toLowerCase();

	const member = await first<Member>(ctx.db, "SELECT * FROM members WHERE role = 'adult' AND google_email = ?", email);
	if (member) {
		await startSession(c, ctx.env, member.id, email);
		return c.redirect(safeReturn(row.returnUrl));
	}
	const anyMember = await first(ctx.db, 'SELECT id FROM members LIMIT 1');
	if (!anyMember && email === ctx.env.ADMIN_EMAIL?.trim().toLowerCase()) {
		await startSession(c, ctx.env, 0, email);
		return c.redirect('/setup');
	}
	return c.redirect('/denied');
}

// --- Wall tablet ---

async function sha256(text: string): Promise<string> {
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
	return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function newPairingCode(ctx: Ctx, name: string): Promise<{ code: string; expiresAt: string }> {
	const n = crypto.getRandomValues(new Uint32Array(1))[0] % 900_000;
	const code = String(100_000 + n);
	const expiresAt = new Date(Date.parse(ctx.nowIso) + 10 * 60_000).toISOString();
	await run(ctx.db, 'INSERT OR REPLACE INTO wall_pairing_codes (code, device_name, expires_at) VALUES (?, ?, ?)', code, name.trim().slice(0, 40) || 'Kitchen tablet', expiresAt);
	return { code, expiresAt };
}

const MAX_ATTEMPTS = 10;

/**
 * Trades a pairing code for a read-only device token ("id.token"). Wall tablets keep it in a cookie,
 * the iPhone widget in its keychain. Limited to 10 tries per IP per 15 minutes.
 */
export async function pairDevice(c: Context, ctx: Ctx, codeIn: string): Promise<{ token: string; name: string }> {
	const ip = c.req.header('cf-connecting-ip') ?? 'local';
	const since = new Date(Date.parse(ctx.nowIso) - 15 * 60_000).toISOString();
	const tries = await first<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM pair_attempts WHERE ip = ? AND at > ?', ip, since);
	if ((tries?.n ?? 0) >= MAX_ATTEMPTS) throw new UserError('Too many tries. Wait 15 minutes and make a new code.', 429);
	await run(ctx.db, 'INSERT INTO pair_attempts (ip, at) VALUES (?, ?)', ip, ctx.nowIso);

	const code = String(codeIn ?? '').replace(/\D/g, '');
	const pairing = await first<{ deviceName: string }>(ctx.db, 'SELECT * FROM wall_pairing_codes WHERE code = ? AND expires_at > ?', code, ctx.nowIso);
	if (!pairing) throw new UserError("That code didn't work. Make a new one in Settings.");
	const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
	const r = await run(ctx.db, 'INSERT INTO wall_devices (name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?)', pairing.deviceName, await sha256(token), ctx.nowIso, ctx.nowIso);
	await run(ctx.db, 'DELETE FROM wall_pairing_codes WHERE code = ?', code);
	return { token: `${r.meta.last_row_id}.${token}`, name: pairing.deviceName };
}

/** Pairs a wall tablet and keeps its token in a cookie. */
export async function pairWall(c: Context, ctx: Ctx, codeIn: string): Promise<void> {
	const { token } = await pairDevice(c, ctx, codeIn);
	setCookie(c, WALL_COOKIE, token, cookieOpts(c, WALL_DAYS));
}

async function checkWall(ctx: Ctx, cookie: string | undefined): Promise<number | null> {
	if (!cookie) return null;
	const [idText, token] = cookie.split('.');
	const id = Number(idText);
	if (!Number.isInteger(id) || !token) return null;
	const d = await first<{ tokenHash: string; revokedAt: string | null; lastSeenAt: string | null }>(ctx.db, 'SELECT * FROM wall_devices WHERE id = ?', id);
	if (!d || d.revokedAt) return null;
	if (!equal(enc.encode(d.tokenHash), enc.encode(await sha256(token)))) return null;
	if (!d.lastSeenAt || Date.parse(ctx.nowIso) - Date.parse(d.lastSeenAt) > 30 * 60_000) {
		await run(ctx.db, 'UPDATE wall_devices SET last_seen_at = ? WHERE id = ?', ctx.nowIso, id);
	}
	return id;
}
