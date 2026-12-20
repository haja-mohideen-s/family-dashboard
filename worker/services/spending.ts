import { addDays, isIsoDate } from '../../src/lib/core/dates';
import { looksSensitive } from '../../src/lib/core/guard';
import {
	fingerprint,
	keywordCategory,
	maskNumbers,
	matchRule,
	normalizePayee,
	oneCategory,
	parseIds,
	retentionStart,
	type Direction,
	type Rule,
	type SpendTag,
	type StatementRow,
	type TagKind,
	type TagRole,
	type TagSource,
	type Txn
} from '../../src/lib/core/spending';
import { all, first, insert, run } from '../db';
import { isDemo } from '../env';
import { logChange, requireMember, type Ctx } from '../context';
import { ensureNotSensitive, intList, notFound, oneOf, optInt, str, UserError, type Body } from '../http';

/** Workers AI model for tagging: supports JSON mode. */
export const AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/** Payees per Workers AI request, and requests per call to the auto-tag endpoint. */
const AI_BATCH = 30;
const AI_CALLS = 2;
/** Rows per import request: the browser sends a big file in parts. */
export const IMPORT_CHUNK = 400;

const TAG_KINDS: readonly TagKind[] = ['category', 'tag'];
const TAG_ROLES: readonly TagRole[] = ['spending', 'income', 'excluded'];

export interface ImportRecord {
	id: number;
	fileName: string;
	account: string;
	added: number;
	duplicates: number;
	byMemberId: number | null;
	at: string;
}

export interface SpendingData {
	since: string;
	tags: (SpendTag & { count: number })[];
	transactions: Txn[];
	rules: Rule[];
	imports: ImportRecord[];
	formats: { signature: string; mapping: unknown }[];
	ai: boolean;
}

export async function listTags(ctx: Ctx): Promise<SpendTag[]> {
	return all<SpendTag>(ctx.db, 'SELECT id, name, kind, role, sort_order FROM spend_tags ORDER BY kind, sort_order, name');
}

async function tagMap(ctx: Ctx): Promise<Map<number, SpendTag>> {
	return new Map((await listTags(ctx)).map((t) => [t.id, t]));
}

export async function listRules(ctx: Ctx): Promise<Rule[]> {
	const rows = await all<{ id: number; pattern: string; tagIds: string }>(ctx.db, 'SELECT id, pattern, tag_ids FROM spend_rules ORDER BY pattern');
	return rows.map((r) => ({ id: r.id, pattern: r.pattern, tagIds: parseIds(r.tagIds) }));
}

/** Is Workers AI usable here? Not in demo mode, which runs with no Cloudflare account. */
export const aiAvailable = (ctx: Ctx) => !!ctx.env.AI && !isDemo(ctx.env);

/** Everything the Spending screens need: the last 12 months of transactions, tags, rules and imports. */
export async function spendingData(ctx: Ctx): Promise<SpendingData> {
	const since = retentionStart(ctx.today);
	const [tags, counts, rows, rules, imports, formats] = await Promise.all([
		listTags(ctx),
		all<{ tagId: number; n: number }>(ctx.db, 'SELECT tag_id, COUNT(*) AS n FROM transaction_tags GROUP BY tag_id'),
		all<Omit<Txn, 'tagIds'> & { tagIds: string | null }>(
			ctx.db,
			`SELECT t.id, t.date, t.payee, t.description, t.amount_cents, t.direction, t.account, t.bank_category, t.tag_source, t.import_id,
			   (SELECT group_concat(tag_id) FROM transaction_tags WHERE transaction_id = t.id) AS tag_ids
			 FROM transactions t WHERE t.date >= ? ORDER BY t.date DESC, t.id DESC`,
			since
		),
		listRules(ctx),
		all<ImportRecord>(ctx.db, 'SELECT * FROM spend_imports ORDER BY at DESC LIMIT 10'),
		all<{ signature: string; mapping: string }>(ctx.db, 'SELECT signature, mapping FROM import_formats ORDER BY updated_at DESC LIMIT 20')
	]);
	const n = new Map(counts.map((c) => [c.tagId, c.n]));
	return {
		since,
		tags: tags.map((t) => ({ ...t, count: n.get(t.id) ?? 0 })),
		transactions: rows.map((r) => ({ ...r, tagIds: parseIds(r.tagIds) })),
		rules,
		imports,
		formats: formats.map((f) => ({ signature: f.signature, mapping: safeJson(f.mapping) })),
		ai: aiAvailable(ctx)
	};
}

const safeJson = (s: string) => {
	try {
		return JSON.parse(s);
	} catch {
		return null;
	}
};

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

interface CleanRow {
	date: string;
	payee: string;
	description: string;
	amountCents: number;
	direction: Direction;
	bankCategory: string;
	seq: number;
	fingerprint: string;
}

function cleanRow(raw: unknown, i: number): CleanRow {
	if (!raw || typeof raw !== 'object') throw new UserError(`Row ${i + 1} is not valid.`);
	const r = raw as Body;
	const date = r.date;
	if (!isIsoDate(date)) throw new UserError(`Row ${i + 1} has no valid date.`);
	const amountCents = r.amountCents;
	if (typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents < 0 || amountCents > 100_000_000_00) throw new UserError(`Row ${i + 1} has no valid amount.`);
	const direction = oneOf(r, 'direction', ['debit', 'credit'] as const);
	const payee = maskNumbers(str(r, 'payee', 120));
	if (!payee) throw new UserError(`Row ${i + 1} has no payee.`);
	const description = maskNumbers(str(r, 'description', 300));
	const bankCategory = maskNumbers(str(r, 'bankCategory', 60));
	const seq = typeof r.seq === 'number' && Number.isInteger(r.seq) && r.seq >= 0 ? r.seq : 0;
	const row = { date, payee, description, amountCents, direction, bankCategory, seq };
	return { ...row, fingerprint: fingerprint(row) };
}

export interface ImportResult {
	importId: number;
	added: number;
	duplicates: number;
	tooOld: number;
	tagged: number;
}

/**
 * Adds a part of a file (up to IMPORT_CHUNK rows). The first part creates the import; later parts
 * pass its id. Rows already stored (same fingerprint) are skipped, as are rows older than 12 months.
 * Learned payee rules tag new rows straight away; the rest wait for auto-tagging.
 */
export async function importRows(ctx: Ctx, b: Body): Promise<ImportResult> {
	const me = requireMember(ctx);
	if (!Array.isArray(b.rows)) throw new UserError('Send the rows to import.');
	if (b.rows.length > IMPORT_CHUNK) throw new UserError(`Send at most ${IMPORT_CHUNK} rows at a time.`);
	const account = str(b, 'account', 40);
	ensureNotSensitive(account, 'account');
	const since = retentionStart(ctx.today);
	const latest = addDays(ctx.today, 7);
	const cleaned = b.rows.map(cleanRow);
	const rows = cleaned.filter((r) => r.date >= since && r.date <= latest);
	const tooOld = cleaned.length - rows.length;

	let importId = optInt(b, 'importId');
	if (importId !== null) {
		const rec = await first<ImportRecord>(ctx.db, 'SELECT * FROM spend_imports WHERE id = ? AND by_member_id = ?', importId, me.id);
		if (!rec) throw notFound('import');
	} else {
		const fileName = maskNumbers(str(b, 'fileName', 120)) || 'Bank file';
		importId = await insert(ctx.db, 'spend_imports', { fileName, account, added: 0, duplicates: 0, byMemberId: me.id, at: ctx.nowIso });
		const sig = str(b, 'signature', 300);
		if (sig && b.mapping && typeof b.mapping === 'object') {
			const mapping = JSON.stringify(b.mapping);
			if (mapping.length <= 2000) {
				await run(ctx.db, 'INSERT INTO import_formats (signature, mapping, updated_at) VALUES (?, ?, ?) ON CONFLICT (signature) DO UPDATE SET mapping = excluded.mapping, updated_at = excluded.updated_at', sig, mapping, ctx.nowIso);
			}
		}
	}

	if (rows.length === 0) {
		await finishImport(ctx, importId, 0, cleaned.length - tooOld);
		return { importId, added: 0, duplicates: 0, tooOld, tagged: 0 };
	}

	const [rules, tags] = await Promise.all([listRules(ctx), tagMap(ctx)]);
	const stmts: D1PreparedStatement[] = [];
	const before = (await first<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM transactions WHERE import_id = ?', importId))?.n ?? 0;
	for (const r of rows) {
		stmts.push(
			ctx.db
				.prepare(
					`INSERT OR IGNORE INTO transactions (date, payee, description, amount_cents, direction, account, bank_category, fingerprint, tag_source, import_id, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'none', ?, ?)`
				)
				.bind(r.date, r.payee, r.description, r.amountCents, r.direction, account, r.bankCategory, r.fingerprint, importId, ctx.nowIso)
		);
	}
	// Tags from learned rules, or a bank category that names one of ours.
	const byName = new Map([...tags.values()].map((t) => [t.name.toLowerCase(), t.id]));
	let tagged = 0;
	for (const r of rows) {
		const rule = matchRule(r.payee, rules);
		const ids = rule ? oneCategory(rule.tagIds, tags) : r.bankCategory && byName.has(r.bankCategory.toLowerCase()) ? [byName.get(r.bankCategory.toLowerCase())!] : [];
		if (ids.length === 0) continue;
		tagged++;
		for (const id of ids) {
			stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT id, ? FROM transactions WHERE fingerprint = ? AND import_id = ?').bind(id, r.fingerprint, importId));
		}
		stmts.push(ctx.db.prepare("UPDATE transactions SET tag_source = 'rule' WHERE fingerprint = ? AND import_id = ?").bind(r.fingerprint, importId));
	}
	await ctx.db.batch(stmts);
	const after = (await first<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM transactions WHERE import_id = ?', importId))?.n ?? 0;
	const added = after - before;
	const duplicates = rows.length - added;
	await finishImport(ctx, importId, added, duplicates);
	return { importId, added, duplicates, tooOld, tagged: Math.min(tagged, added) };
}

async function finishImport(ctx: Ctx, importId: number, added: number, duplicates: number): Promise<void> {
	await run(ctx.db, 'UPDATE spend_imports SET added = added + ?, duplicates = duplicates + ? WHERE id = ?', added, duplicates, importId);
	if (added > 0) await logChange(ctx, 'spending');
}

/** Removes an import and the transactions it added. */
export async function undoImport(ctx: Ctx, id: number): Promise<number> {
	const rec = await first<ImportRecord>(ctx.db, 'SELECT * FROM spend_imports WHERE id = ?', id);
	if (!rec) throw notFound('import');
	await ctx.db.batch([ctx.db.prepare('DELETE FROM transactions WHERE import_id = ?').bind(id), ctx.db.prepare('DELETE FROM spend_imports WHERE id = ?').bind(id)]);
	await logChange(ctx, 'spending', rec.added > 0 ? `removed an import of ${rec.added} transactions` : null);
	return rec.added;
}

// ---------------------------------------------------------------------------
// Tagging transactions
// ---------------------------------------------------------------------------

/** Checks a list of tag ids: they exist, and there is at most one category. */
function checkTagIds(ids: number[], tags: Map<number, SpendTag>): number[] {
	for (const id of ids) if (!tags.has(id)) throw new UserError('That tag was deleted. Reload and try again.');
	if (ids.filter((id) => tags.get(id)!.kind === 'category').length > 1) throw new UserError('Pick one category. Use tags for the rest.');
	return ids;
}

function setTagsStmts(ctx: Ctx, txnId: number, tagIds: number[], source: TagSource): D1PreparedStatement[] {
	return [
		ctx.db.prepare('DELETE FROM transaction_tags WHERE transaction_id = ?').bind(txnId),
		...tagIds.map((t) => ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)').bind(txnId, t)),
		ctx.db.prepare('UPDATE transactions SET tag_source = ? WHERE id = ?').bind(source, txnId)
	];
}

/**
 * Sets a transaction's category and tags. With `alsoPayee`, saves a rule for its payee and gives
 * every other transaction from that payee the same tags (except ones a person tagged by hand).
 */
export async function tagTransaction(ctx: Ctx, id: number, b: Body): Promise<{ alsoTagged: number }> {
	const txn = await first<{ id: number; payee: string }>(ctx.db, 'SELECT id, payee FROM transactions WHERE id = ?', id);
	if (!txn) throw notFound('transaction');
	const tags = await tagMap(ctx);
	const tagIds = checkTagIds(intList(b, 'tagIds'), tags);
	const stmts = setTagsStmts(ctx, id, tagIds, 'manual');
	let alsoTagged = 0;
	if (b.alsoPayee === true) {
		const pattern = normalizePayee(txn.payee);
		if (pattern.length < 3) throw new UserError("This payee's name is too short to make a rule from.");
		stmts.push(
			tagIds.length
				? ctx.db.prepare('INSERT INTO spend_rules (pattern, tag_ids, created_at) VALUES (?, ?, ?) ON CONFLICT (pattern) DO UPDATE SET tag_ids = excluded.tag_ids').bind(pattern, tagIds.join(','), ctx.nowIso)
				: ctx.db.prepare('DELETE FROM spend_rules WHERE pattern = ?').bind(pattern)
		);
		const others = await all<{ id: number; payee: string }>(ctx.db, "SELECT id, payee FROM transactions WHERE id != ? AND tag_source != 'manual' AND date >= ?", id, retentionStart(ctx.today));
		for (const o of others) {
			if (!normalizePayee(o.payee).includes(pattern)) continue;
			alsoTagged++;
			stmts.push(...setTagsStmts(ctx, o.id, tagIds, tagIds.length ? 'rule' : 'none'));
		}
	}
	await ctx.db.batch(stmts);
	await logChange(ctx, 'spending');
	return { alsoTagged };
}

/**
 * Changes many transactions at once: set (or clear) the category, add tags, remove tags.
 * `category`: a category id, null to clear, or absent to leave it.
 */
export async function retag(ctx: Ctx, b: Body): Promise<{ changed: number }> {
	const ids = intList(b, 'ids');
	if (ids.length === 0) throw new UserError('Select some transactions first.');
	if (ids.length > 5000) throw new UserError('Select fewer transactions.');
	const tags = await tagMap(ctx);
	const add = checkTagIds(intList(b, 'add'), tags).filter((id) => tags.get(id)!.kind === 'tag');
	const remove = intList(b, 'remove').filter((id) => tags.has(id));
	const hasCategory = 'category' in b;
	const category = hasCategory ? optInt(b, 'category') : null;
	if (category !== null && tags.get(category)?.kind !== 'category') throw new UserError('Pick a category.');
	if (!hasCategory && add.length === 0 && remove.length === 0) throw new UserError('Choose a change to make.');
	const idsJson = JSON.stringify(ids);
	const stmts: D1PreparedStatement[] = [];
	if (hasCategory) {
		stmts.push(
			ctx.db
				.prepare("DELETE FROM transaction_tags WHERE transaction_id IN (SELECT value FROM json_each(?)) AND tag_id IN (SELECT id FROM spend_tags WHERE kind = 'category')")
				.bind(idsJson)
		);
		if (category !== null) stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT value, ? FROM json_each(?)').bind(category, idsJson));
	}
	if (remove.length) stmts.push(ctx.db.prepare('DELETE FROM transaction_tags WHERE transaction_id IN (SELECT value FROM json_each(?)) AND tag_id IN (SELECT value FROM json_each(?))').bind(idsJson, JSON.stringify(remove)));
	if (add.length) stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT a.value, b.value FROM json_each(?) a, json_each(?) b').bind(idsJson, JSON.stringify(add)));
	stmts.push(ctx.db.prepare("UPDATE transactions SET tag_source = 'manual' WHERE id IN (SELECT value FROM json_each(?))").bind(idsJson));
	const results = await ctx.db.batch(stmts);
	await logChange(ctx, 'spending');
	return { changed: results.at(-1)?.meta.changes ?? ids.length };
}

export async function deleteTransaction(ctx: Ctx, id: number): Promise<void> {
	const r = await run(ctx.db, 'DELETE FROM transactions WHERE id = ?', id);
	if (!r.meta.changes) throw notFound('transaction');
	await logChange(ctx, 'spending');
}

// ---------------------------------------------------------------------------
// Auto-tagging: learned rules, then Workers AI, then the keyword list
// ---------------------------------------------------------------------------

export interface AutoTagResult {
	tagged: number;
	processed: number;
	remaining: number;
	engine: 'ai' | 'keywords' | 'rules';
	/** Set when Workers AI was asked but failed, so the keyword list was used. */
	note: string | null;
}

interface Candidate {
	id: number;
	payee: string;
	description: string;
	amountCents: number;
	direction: Direction;
	bankCategory: string;
}

const scope = (month: string | null) => (month ? ' AND substr(date, 1, 7) = ?' : '');

/**
 * Tags up to ~60 payees' worth of untagged transactions and says how many are left, so the app
 * calls it until `remaining` is 0. Transactions a person tagged are never touched.
 */
export async function autoTag(ctx: Ctx, b: Body): Promise<AutoTagResult> {
	const month = monthParam(b);
	const binds: unknown[] = [retentionStart(ctx.today), ...(month ? [month] : [])];
	const candidates = await all<Candidate>(
		ctx.db,
		`SELECT id, payee, description, amount_cents, direction, bank_category FROM transactions WHERE tag_source = 'none' AND date >= ?${scope(month)} ORDER BY date DESC LIMIT 400`,
		...binds
	);
	const [rules, tags] = await Promise.all([listRules(ctx), tagMap(ctx)]);
	const result = new Map<number, { tagIds: number[]; source: TagSource }>();

	// Group by payee so each payee is categorised once.
	const groups = new Map<string, Candidate[]>();
	for (const c of candidates) {
		const rule = matchRule(c.payee, rules);
		if (rule) {
			result.set(c.id, { tagIds: oneCategory(rule.tagIds, tags), source: 'rule' });
			continue;
		}
		const key = `${normalizePayee(c.payee)}|${c.direction}`;
		groups.set(key, [...(groups.get(key) ?? []), c]);
	}
	const keys = [...groups.keys()].slice(0, aiAvailable(ctx) ? AI_BATCH * AI_CALLS : 200);
	let engine: AutoTagResult['engine'] = keys.length ? 'keywords' : 'rules';
	let note: string | null = null;
	let aiAnswers = new Map<string, number[]>();
	if (keys.length && aiAvailable(ctx)) {
		try {
			for (let i = 0; i < keys.length; i += AI_BATCH) {
				const part = keys.slice(i, i + AI_BATCH);
				const answers = await askAi(ctx, part.map((k) => groups.get(k)!), [...tags.values()]);
				aiAnswers = new Map([...aiAnswers, ...part.map((k, j) => [k, answers[j]] as [string, number[]])]);
			}
			engine = 'ai';
		} catch (e) {
			console.error('Workers AI tagging failed', e);
			note = 'Workers AI is not available right now, so the built-in keyword list was used.';
		}
	}
	const byName = new Map([...tags.values()].map((t) => [t.name.toLowerCase(), t.id]));
	for (const key of keys) {
		const group = groups.get(key)!;
		let tagIds = aiAnswers.get(key) ?? [];
		let source: TagSource = engine === 'ai' && aiAnswers.has(key) ? 'ai' : 'keywords';
		if (!tagIds.some((id) => tags.get(id)?.kind === 'category')) {
			const name = keywordCategory(group[0]);
			const id = name ? byName.get(name.toLowerCase()) : undefined;
			if (id) {
				tagIds = oneCategory([id, ...tagIds], tags);
				if (source !== 'ai') source = 'keywords';
			}
		}
		for (const c of group) result.set(c.id, { tagIds, source });
	}

	const stmts: D1PreparedStatement[] = [];
	let tagged = 0;
	for (const [id, r] of result) {
		if (r.tagIds.length) tagged++;
		// Only rows still untagged: a person may have tagged one meanwhile.
		for (const t of r.tagIds) stmts.push(ctx.db.prepare("INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT id, ? FROM transactions WHERE id = ? AND tag_source = 'none'").bind(t, id));
		stmts.push(ctx.db.prepare("UPDATE transactions SET tag_source = ? WHERE id = ? AND tag_source = 'none'").bind(r.source, id));
	}
	if (stmts.length) await ctx.db.batch(stmts);
	const remaining = (await first<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM transactions WHERE tag_source = 'none' AND date >= ?${scope(month)}`, ...binds))?.n ?? 0;
	if (result.size) await logChange(ctx, 'spending');
	return { tagged, processed: result.size, remaining, engine, note };
}

function monthParam(b: Body): string | null {
	const month = str(b, 'month', 7);
	if (!month) return null;
	if (!/^\d{4}-\d{2}$/.test(month)) throw new UserError('Pick a month.');
	return month;
}

/**
 * Clears tags set by Workers AI or the keyword list (not by people or rules), so auto-tagging can
 * run again, for example after adding categories or tags.
 */
export async function resetAutoTags(ctx: Ctx, b: Body): Promise<{ reset: number }> {
	const month = monthParam(b);
	const binds: unknown[] = [retentionStart(ctx.today), ...(month ? [month] : [])];
	const where = `tag_source IN ('ai', 'keywords') AND date >= ?${scope(month)}`;
	const [, upd] = await ctx.db.batch([
		ctx.db.prepare(`DELETE FROM transaction_tags WHERE transaction_id IN (SELECT id FROM transactions WHERE ${where})`).bind(...binds),
		ctx.db.prepare(`UPDATE transactions SET tag_source = 'none' WHERE ${where}`).bind(...binds)
	]);
	return { reset: upd.meta.changes ?? 0 };
}

/**
 * Asks Workers AI for a category and tags for each payee group. Returns tag ids per group, in order.
 * Only names from our lists are accepted; anything else is dropped.
 */
async function askAi(ctx: Ctx, groups: Candidate[][], tagList: SpendTag[]): Promise<number[][]> {
	const categories = tagList.filter((t) => t.kind === 'category');
	const plainTags = tagList.filter((t) => t.kind === 'tag');
	const items = groups.map((g, i) => {
		const c = g[0];
		const amounts = g.map((x) => x.amountCents).sort((a, b) => a - b);
		const typical = (amounts[Math.floor(amounts.length / 2)] / 100).toFixed(2);
		const parts = [`${i + 1}. ${c.payee}`, c.description && `details: ${c.description}`, c.direction === 'debit' ? 'money out' : 'money in', `S$${typical}${g.length > 1 ? ` (${g.length} times)` : ''}`, c.bankCategory && `bank category: ${c.bankCategory}`];
		return parts.filter(Boolean).join(' | ').slice(0, 300);
	});
	const system = [
		'You categorise bank transactions for a family in Singapore. Amounts are in SGD.',
		'For each numbered item, choose exactly one category from the category list, or null when none fits, and zero or more tags from the tag list.',
		'Use names exactly as written in the lists. Never invent new names.',
		'Know Singapore merchants: NTUC FairPrice, Sheng Siong and Cold Storage are Groceries; Grab and Gojek rides, SimplyGo, Shell and Esso are Transport; GrabFood, foodpanda and kopitiams are Dining out; SP Group, Singtel and StarHub are Utilities & bills.',
		'Money in from an employer is Income. A refund from a shop takes the shop\'s category. Moving money between own accounts, credit card bill payments and wallet top-ups are Transfers.',
		'Only add a tag when it clearly applies (for example Recurring for a subscription or a monthly bill).'
	].join(' ');
	const user = [`Categories: ${categories.map((t) => t.name).join('; ')}`, `Tags: ${plainTags.map((t) => t.name).join('; ') || '(none)'}`, '', 'Items:', ...items].join('\n');
	const schema = {
		type: 'object',
		properties: {
			items: {
				type: 'array',
				items: {
					type: 'object',
					properties: { n: { type: 'integer' }, category: { type: ['string', 'null'] }, tags: { type: 'array', items: { type: 'string' } } },
					required: ['n', 'category', 'tags']
				}
			}
		},
		required: ['items']
	};
	const ai = ctx.env.AI!;
	const out = (await ai.run(AI_MODEL, {
		messages: [
			{ role: 'system', content: system },
			{ role: 'user', content: user }
		],
		response_format: { type: 'json_schema', json_schema: schema },
		max_tokens: 2048,
		temperature: 0.1
	} as never)) as { response?: unknown };
	const data = typeof out.response === 'string' ? JSON.parse(out.response) : out.response;
	const list = (data as { items?: unknown })?.items;
	if (!Array.isArray(list)) throw new Error('Workers AI returned no items');
	const lookup = new Map(tagList.map((t) => [t.name.toLowerCase(), t]));
	const answers: number[][] = groups.map(() => []);
	for (const raw of list) {
		const it = raw as { n?: unknown; category?: unknown; tags?: unknown };
		const n = typeof it.n === 'number' ? it.n - 1 : -1;
		if (n < 0 || n >= groups.length) continue;
		const ids: number[] = [];
		const cat = typeof it.category === 'string' ? lookup.get(it.category.trim().toLowerCase()) : undefined;
		if (cat?.kind === 'category') ids.push(cat.id);
		if (Array.isArray(it.tags)) for (const name of it.tags) {
			const t = typeof name === 'string' ? lookup.get(name.trim().toLowerCase()) : undefined;
			if (t?.kind === 'tag' && !ids.includes(t.id)) ids.push(t.id);
		}
		answers[n] = ids;
	}
	return answers;
}

// ---------------------------------------------------------------------------
// Reading a statement with Workers AI
// ---------------------------------------------------------------------------

/** Longest part of a file read in one call. The browser splits the file (statementParts). */
const READ_MAX_CHARS = 8000;

const READ_SYSTEM = [
	'You read bank and credit card statements that were exported or converted to text, in any layout.',
	'Extract every transaction, in the order it appears. Return each field exactly as written in the text; never reformat or translate it.',
	'date: the transaction date as written (for example "10 JUN" or "03/07/2026"). When a line has two dates, use the first.',
	'payee: the merchant, person or description of the transaction, as written.',
	'details: any other text on the line, such as a country, reference or foreign amount; empty when there is none.',
	'amount: the transaction amount as written, keeping CR, DR, a minus sign or brackets. When a line has a running balance, the amount is the transaction amount, never the balance.',
	'direction: "debit" for money out (purchases, fees, withdrawals, transfers out); "credit" for money in (refunds, deposits, payments received, amounts marked CR). On a credit card statement a plain amount is a debit.',
	'Leave out balances (previous, opening, closing, new), totals, sub-totals, minimum payments, credit limits, column headings and page markers.',
	'Never invent, merge or split transactions. Masked numbers such as ••••1234 stay as written.'
].join(' ');

const READ_SCHEMA = {
	type: 'object',
	properties: {
		rows: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					date: { type: 'string' },
					payee: { type: 'string' },
					details: { type: 'string' },
					amount: { type: 'string' },
					direction: { type: 'string', enum: ['debit', 'credit'] }
				},
				required: ['date', 'payee', 'details', 'amount', 'direction']
			}
		}
	},
	required: ['rows']
};

/**
 * Reads one part of a statement into rows with Workers AI. Long numbers are masked before the text
 * reaches the model. The browser checks every row against the file (fromStatementRows) before
 * showing the preview, and nothing is saved until the person imports.
 */
export async function readStatement(ctx: Ctx, b: Body): Promise<{ rows: StatementRow[] }> {
	requireMember(ctx);
	if (!aiAvailable(ctx)) throw new UserError('Workers AI is not available here, so the file was read line by line instead.', 503);
	const text = maskNumbers(typeof b.text === 'string' ? b.text : '').trim();
	if (!text) throw new UserError('Send the text to read.');
	if (text.length > READ_MAX_CHARS) throw new UserError(`Send at most ${READ_MAX_CHARS} characters at a time.`);
	let data: unknown;
	try {
		const out = (await ctx.env.AI!.run(AI_MODEL, {
			messages: [
				{ role: 'system', content: READ_SYSTEM },
				{ role: 'user', content: `Statement text:\n${text}` }
			],
			response_format: { type: 'json_schema', json_schema: READ_SCHEMA },
			max_tokens: 4096,
			temperature: 0
		} as never)) as { response?: unknown };
		data = typeof out.response === 'string' ? JSON.parse(out.response) : out.response;
	} catch (e) {
		console.error('Workers AI statement reading failed', e);
		throw new UserError('Workers AI could not read this part of the file. Try again, or read it line by line.', 502);
	}
	const list = (data as { rows?: unknown })?.rows;
	if (!Array.isArray(list)) throw new UserError('Workers AI returned no rows. Try again, or read it line by line.', 502);
	const field = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');
	const rows = list.slice(0, 500).map((raw): StatementRow => {
		const r = (raw ?? {}) as Record<string, unknown>;
		return {
			date: field(r.date, 40),
			payee: maskNumbers(field(r.payee, 200)),
			details: maskNumbers(field(r.details, 300)),
			amount: field(r.amount, 40),
			direction: r.direction === 'credit' ? 'credit' : r.direction === 'debit' ? 'debit' : null
		};
	});
	return { rows };
}

// ---------------------------------------------------------------------------
// Categories and tags
// ---------------------------------------------------------------------------

function tagName(b: Body): string {
	const name = str(b, 'name', 40).replace(/\s+/g, ' ');
	if (!name) throw new UserError('Give it a name.', 400, 'name');
	if (looksSensitive(name)) throw new UserError("Names can't contain long numbers.", 400, 'name');
	return name;
}

async function ensureUniqueName(ctx: Ctx, name: string, exceptId: number | null): Promise<void> {
	const clash = await first<{ id: number }>(ctx.db, 'SELECT id FROM spend_tags WHERE lower(name) = lower(?) AND id != ?', name, exceptId ?? 0);
	if (clash) throw new UserError(`There's already a "${name}". Pick another name, or merge them.`, 400, 'name');
}

export async function createTag(ctx: Ctx, b: Body): Promise<SpendTag> {
	const name = tagName(b);
	const kind = oneOf(b, 'kind', TAG_KINDS, 'tag');
	const role = kind === 'category' ? oneOf(b, 'role', TAG_ROLES, 'spending') : 'spending';
	await ensureUniqueName(ctx, name, null);
	const next = (await first<{ n: number | null }>(ctx.db, 'SELECT MAX(sort_order) AS n FROM spend_tags WHERE kind = ?', kind))?.n ?? (kind === 'tag' ? 100 : 0);
	const id = await insert(ctx.db, 'spend_tags', { name, kind, role, sortOrder: next + 1 });
	await logChange(ctx, 'spending');
	return { id, name, kind, role, sortOrder: next + 1 };
}

/**
 * Renames a category or tag, or changes its kind or how it counts. Turning a tag into a category
 * keeps it on its transactions; any of them that also had another category keep only this one.
 */
export async function updateTag(ctx: Ctx, id: number, b: Body): Promise<void> {
	const tag = await first<SpendTag>(ctx.db, 'SELECT * FROM spend_tags WHERE id = ?', id);
	if (!tag) throw notFound('tag');
	const name = 'name' in b ? tagName(b) : tag.name;
	const kind = 'kind' in b ? oneOf(b, 'kind', TAG_KINDS) : tag.kind;
	const role = kind === 'category' ? ('role' in b ? oneOf(b, 'role', TAG_ROLES) : tag.role) : 'spending';
	await ensureUniqueName(ctx, name, id);
	const stmts = [ctx.db.prepare('UPDATE spend_tags SET name = ?, kind = ?, role = ? WHERE id = ?').bind(name, kind, role, id)];
	if (kind === 'category' && tag.kind === 'tag') {
		stmts.push(
			ctx.db
				.prepare("DELETE FROM transaction_tags WHERE tag_id IN (SELECT id FROM spend_tags WHERE kind = 'category' AND id != ?) AND transaction_id IN (SELECT transaction_id FROM transaction_tags WHERE tag_id = ?)")
				.bind(id, id)
		);
	}
	await ctx.db.batch(stmts);
	await logChange(ctx, 'spending');
}

/** Moves every use of one tag to another (transactions and rules), then deletes the first. */
export async function mergeTag(ctx: Ctx, id: number, b: Body): Promise<void> {
	const into = optInt(b, 'intoId');
	const [from, to] = await Promise.all([first<SpendTag>(ctx.db, 'SELECT * FROM spend_tags WHERE id = ?', id), first<SpendTag>(ctx.db, 'SELECT * FROM spend_tags WHERE id = ?', into ?? 0)]);
	if (!from) throw notFound('tag');
	if (!to || to.id === from.id) throw new UserError('Pick where to merge it.');
	const stmts: D1PreparedStatement[] = [];
	if (to.kind === 'category') {
		// The merged-into category replaces any other category on those transactions.
		stmts.push(
			ctx.db
				.prepare("DELETE FROM transaction_tags WHERE tag_id IN (SELECT id FROM spend_tags WHERE kind = 'category' AND id NOT IN (?, ?)) AND transaction_id IN (SELECT transaction_id FROM transaction_tags WHERE tag_id = ?)")
				.bind(from.id, to.id, from.id)
		);
	}
	stmts.push(ctx.db.prepare('INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) SELECT transaction_id, ? FROM transaction_tags WHERE tag_id = ?').bind(to.id, from.id));
	stmts.push(...(await ruleRewrites(ctx, (ids) => [...new Set(ids.map((x) => (x === from.id ? to.id : x)))])));
	stmts.push(ctx.db.prepare('DELETE FROM spend_tags WHERE id = ?').bind(from.id));
	await ctx.db.batch(stmts);
	await logChange(ctx, 'spending');
}

/** Deletes a tag: it comes off every transaction and rule. */
export async function deleteTag(ctx: Ctx, id: number): Promise<void> {
	const tag = await first<SpendTag>(ctx.db, 'SELECT * FROM spend_tags WHERE id = ?', id);
	if (!tag) throw notFound('tag');
	const stmts = await ruleRewrites(ctx, (ids) => ids.filter((x) => x !== id));
	stmts.push(ctx.db.prepare('DELETE FROM spend_tags WHERE id = ?').bind(id));
	await ctx.db.batch(stmts);
	await logChange(ctx, 'spending');
}

/** Statements that rewrite each rule's tag list; rules left with no tags are deleted. */
async function ruleRewrites(ctx: Ctx, fn: (ids: number[]) => number[]): Promise<D1PreparedStatement[]> {
	const out: D1PreparedStatement[] = [];
	for (const r of await listRules(ctx)) {
		const next = fn(r.tagIds);
		if (next.join(',') === r.tagIds.join(',')) continue;
		out.push(next.length ? ctx.db.prepare('UPDATE spend_rules SET tag_ids = ? WHERE id = ?').bind(next.join(','), r.id) : ctx.db.prepare('DELETE FROM spend_rules WHERE id = ?').bind(r.id));
	}
	return out;
}

export async function deleteRule(ctx: Ctx, id: number): Promise<void> {
	const r = await run(ctx.db, 'DELETE FROM spend_rules WHERE id = ?', id);
	if (!r.meta.changes) throw notFound('rule');
	await logChange(ctx, 'spending');
}

/** The 15-minute job: drop transactions older than 12 months, and imports left with none. */
export async function pruneOld(ctx: Ctx): Promise<void> {
	await ctx.db.batch([
		ctx.db.prepare('DELETE FROM transactions WHERE date < ?').bind(retentionStart(ctx.today)),
		ctx.db.prepare('DELETE FROM spend_imports WHERE at < ? AND NOT EXISTS (SELECT 1 FROM transactions WHERE import_id = spend_imports.id)').bind(new Date(Date.parse(ctx.nowIso) - 86_400_000).toISOString())
	]);
}
