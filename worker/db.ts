// Small helpers over D1: rows come back snake_case, the app uses camelCase.

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

/** Columns stored as 0/1 that the app reads as booleans. */
const BOOLEAN = /^(is[A-Z]|dueAllDay$)/;

export function fromRow<T>(row: Record<string, unknown>): T {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(row)) {
		const key = camel(k);
		out[key] = BOOLEAN.test(key) ? v === 1 || v === true : v;
	}
	return out as T;
}

export function toRow(obj: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(obj)) {
		if (v === undefined) continue;
		out[snake(k)] = typeof v === 'boolean' ? (v ? 1 : 0) : v;
	}
	return out;
}

const q = (c: string) => `"${c}"`;

export async function all<T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T[]> {
	const r = await db.prepare(sql).bind(...binds).all();
	return (r.results as Record<string, unknown>[]).map((x) => fromRow<T>(x));
}

export async function first<T>(db: D1Database, sql: string, ...binds: unknown[]): Promise<T | null> {
	const r = await db.prepare(sql).bind(...binds).first();
	return r ? fromRow<T>(r as Record<string, unknown>) : null;
}

export async function run(db: D1Database, sql: string, ...binds: unknown[]): Promise<D1Result> {
	return db.prepare(sql).bind(...binds).run();
}

export function insertStmt(db: D1Database, table: string, obj: Record<string, unknown>): D1PreparedStatement {
	const row = toRow(obj);
	delete row.id;
	const cols = Object.keys(row);
	return db
		.prepare(`INSERT INTO ${table} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
		.bind(...cols.map((c) => row[c]));
}

export async function insert(db: D1Database, table: string, obj: Record<string, unknown>): Promise<number> {
	const r = await insertStmt(db, table, obj).run();
	return r.meta.last_row_id as number;
}

export function updateStmt(db: D1Database, table: string, id: number, obj: Record<string, unknown>): D1PreparedStatement {
	const row = toRow(obj);
	delete row.id;
	const cols = Object.keys(row);
	return db
		.prepare(`UPDATE ${table} SET ${cols.map((c) => `${q(c)} = ?`).join(', ')} WHERE id = ?`)
		.bind(...cols.map((c) => row[c]), id);
}

export async function update(db: D1Database, table: string, id: number, obj: Record<string, unknown>): Promise<void> {
	await updateStmt(db, table, id, obj).run();
}
