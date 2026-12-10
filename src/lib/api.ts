/** Typed calls to the Worker API. Writes are JSON with credentials; errors carry the server's message. */
export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
		public field?: string
	) {
		super(message);
	}
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function call<T>(method: Method, path: string, body?: unknown): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, {
			method,
			credentials: 'same-origin',
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiError("Can't reach the app. Check your connection and try again.", 0);
	}
	const data = (await res.json().catch(() => null)) as { error?: string; field?: string } | null;
	if (!res.ok) {
		if (res.status === 401 && !path.startsWith('/api/me')) {
			const here = location.pathname + location.search;
			location.href = `/login?return=${encodeURIComponent(here)}`;
		}
		throw new ApiError(data?.error ?? 'Something went wrong. Try again in a moment.', res.status, data?.field);
	}
	return data as T;
}

export const api = {
	get: <T>(path: string) => call<T>('GET', path),
	post: <T = { ok: true }>(path: string, body: unknown = {}) => call<T>('POST', path, body),
	put: <T = { ok: true }>(path: string, body: unknown = {}) => call<T>('PUT', path, body),
	del: <T = { ok: true }>(path: string) => call<T>('DELETE', path)
};
