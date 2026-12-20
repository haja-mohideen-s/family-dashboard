<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.ts';
	import { attempt, clockNow, showToast } from '#lib/app.svelte.ts';
	import { shortDate } from '#lib/core/dates.ts';
	import { money } from '#lib/core/fees.ts';
	import { looksSensitive, SENSITIVE_MESSAGE } from '#lib/core/guard.ts';
	import {
		applyMapping,
		countStatementLines,
		detectDelimiter,
		FIELD_NAMES,
		firstDataRow,
		fromStatementRows,
		guessMapping,
		maskNumbers,
		parseDelimited,
		parseStatementLines,
		retentionStart,
		signature,
		statementParts,
		type Mapping,
		type ParsedRow,
		type Skipped,
		type StatementRow
	} from '#lib/core/spending.ts';
	import { ENGINE_NAMES, runAutoTag } from '#lib/spending.ts';
	import type { SpendingData } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import { onMount } from 'svelte';

	const CHUNK = 400;

	let saved: SpendingData['formats'] = [];
	let aiOn = $state(false);
	// Remembered column layouts. choose() waits on this, so a file picked early still finds its layout.
	let loaded: Promise<void> = Promise.resolve();
	onMount(() => {
		loaded = api.get<SpendingData>('/api/spending').then(
			(d) => {
				saved = d.formats;
				aiOn = d.ai;
			},
			() => {}
		);
	});

	let fileName = $state('');
	let account = $state('');
	let rows = $state<string[][]>([]);
	let mapping = $state<Mapping | null>(null);
	let remembered = $state(false);
	let error = $state<string | null>(null);
	/** The file's text, for reading it as a statement. */
	let text = $state('');
	/** How the file is read: by Workers AI, by columns (CSV), or line by line (card statements). */
	let how = $state<'ai' | 'columns' | 'lines'>('columns');
	let aiRead = $state<{ rows: ParsedRow[]; skipped: Skipped[] } | null>(null);
	let reading = $state<string | null>(null);
	/** Most parts of one file sent to Workers AI (60 lines each). */
	const MAX_PARTS = 20;

	/** Columns or line by line, whichever finds more transactions. */
	function bestWithoutAi(): 'columns' | 'lines' {
		const byColumns = mapping ? applyMapping(rows, mapping).rows.length : 0;
		return parseStatementLines(text, clockNow.today).rows.length > byColumns ? 'lines' : 'columns';
	}

	async function readWithAi() {
		const parts = statementParts(text);
		if (parts.length > MAX_PARTS) {
			error = `That file is too long for Workers AI (over ${MAX_PARTS * 60} lines). Export one month at a time, or read it another way.`;
			how = bestWithoutAi();
			return;
		}
		how = 'ai';
		error = null;
		aiRead = null;
		const found: StatementRow[] = [];
		try {
			for (let i = 0; i < parts.length; i++) {
				reading = parts.length > 1 ? `Reading with Workers AI… part ${i + 1} of ${parts.length}` : 'Reading with Workers AI…';
				const r: { rows: StatementRow[] } = await api.post('/api/spending/read', { text: parts[i] });
				found.push(...r.rows);
			}
			aiRead = fromStatementRows(found, maskNumbers(text), clockNow.today);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Workers AI could not read the file.';
			how = bestWithoutAi();
		}
		reading = null;
	}

	async function choose(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		error = null;
		if (!file) return;
		if (file.size > 5_000_000) {
			error = 'That file is over 5 MB. Export a shorter date range.';
			return;
		}
		if (/\.(xlsx?|pdf|ofx|qif)$/i.test(file.name)) {
			error = "Pick a CSV or text file. In Excel or Numbers, use Save as → CSV. PDF statements can't be read.";
			return;
		}
		const content = await file.text();
		const parsed = parseDelimited(content, detectDelimiter(content));
		if (parsed.length < 2) {
			error = "Couldn't find any rows in that file.";
			return;
		}
		fileName = file.name;
		text = content;
		rows = parsed;
		aiRead = null;
		await loaded;
		const guess = guessMapping(parsed);
		const known = saved.find((f) => f.signature === signature(parsed, guess.headerRow))?.mapping;
		remembered = !!known;
		mapping = known ? { ...guess, ...known, headerRow: guess.headerRow } : guess;
		// A layout confirmed before is read the same way again; anything else goes to Workers AI.
		if (known) how = 'columns';
		else if (aiOn) await readWithAi();
		else how = bestWithoutAi();
	}

	const header = $derived(mapping && mapping.headerRow >= 0 ? rows[mapping.headerRow] : []);
	const width = $derived(Math.max(0, ...rows.slice(0, 60).map((r) => r.length)));
	const sample = $derived(mapping ? rows[firstDataRow(rows, mapping.headerRow)] ?? [] : []);
	const columns = $derived(
		Array.from({ length: width }, (_, i) => {
			const letter = String.fromCharCode(65 + (i % 26));
			const name = header[i] || `Column ${letter}`;
			const eg = sample[i] ? ` (e.g. ${sample[i].slice(0, 24)})` : '';
			return { i, label: `${name}${eg}` };
		})
	);
	const result = $derived(
		how === 'ai' ? (aiRead ?? { rows: [], skipped: [] }) : how === 'lines' ? parseStatementLines(text, clockNow.today) : mapping ? applyMapping(rows, mapping) : { rows: [], skipped: [] }
	);
	/** Lines that start with a date and end with an amount: shown when Workers AI read a different number. */
	const lineCount = $derived(text ? countStatementLines(text) : 0);
	const since = $derived(retentionStart(clockNow.today));
	const keep = $derived(result.rows.filter((r) => r.date >= since));
	const tooOld = $derived(result.rows.length - keep.length);
	const outCents = $derived(keep.filter((r) => r.direction === 'debit').reduce((n, r) => n + r.amountCents, 0));
	const inCents = $derived(keep.filter((r) => r.direction === 'credit').reduce((n, r) => n + r.amountCents, 0));
	const range = $derived(keep.length ? [keep.reduce((a, r) => (r.date < a ? r.date : a), keep[0].date), keep.reduce((a, r) => (r.date > a ? r.date : a), keep[0].date)] : null);

	const asCol = (v: number | null) => (v === null ? '' : String(v));
	const fromCol = (v: string) => (v === '' ? null : Number(v));

	let busy = $state<string | null>(null);
	async function run() {
		if (!mapping || keep.length === 0 || reading) return;
		if (looksSensitive(account)) {
			error = SENSITIVE_MESSAGE;
			return;
		}
		error = null;
		const sig = how === 'columns' ? signature(rows, mapping.headerRow) : '';
		let importId: number | null = null;
		let added = 0;
		let duplicates = 0;
		try {
			for (let i = 0; i < keep.length; i += CHUNK) {
				busy = `Saving ${Math.min(i + CHUNK, keep.length)} of ${keep.length}…`;
				const part = keep.slice(i, i + CHUNK);
				const r: { importId: number; added: number; duplicates: number } = await api.post('/api/spending/import', {
					importId,
					fileName,
					account: account.trim(),
					signature: sig || undefined,
					mapping: sig ? { ...mapping, headerRow: undefined } : undefined,
					rows: part
				});
				importId = r.importId;
				added += r.added;
				duplicates += r.duplicates;
			}
			let tagNote = '';
			if (added > 0) {
				busy = 'Tagging…';
				const t = await runAutoTag((done, left) => (busy = `Tagging with ${aiOn ? 'Workers AI' : 'the keyword list'}… ${done} done, ${left} to go`));
				tagNote = t.note ? ` ${t.note}` : t.processed ? ` Tagged ${t.tagged} with ${ENGINE_NAMES[t.engine]}.` : '';
			}
			const id = importId;
			showToast(
				`${added} added${duplicates ? `, ${duplicates} already there` : ''}.${tagNote}`,
				added > 0 && id
					? async () => {
							await attempt(() => api.del(`/api/spending/imports/${id}`), 'Import removed');
						}
					: undefined,
				8
			);
			await goto('/spending');
		} catch (e) {
			error = e instanceof Error ? e.message : 'The import failed.';
		}
		busy = null;
	}
</script>

<svelte:head><title>Import transactions</title></svelte:head>

<main class="page">
	<a class="back" href="/spending"><Icon name="left" size={18} /> Spending</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Import</h1>
			<p class="page-sub">A CSV or text file exported from your bank or card. Only the rows are saved, not the file.</p>
		</div>
	</header>
	<div class="steps" aria-hidden="true"><span class:on={!mapping || !!reading}>1 · File</span><span class:on={!!mapping && !busy && !reading}>2 · Check</span><span class:on={!!busy}>3 · Save and tag</span></div>

	<label class="field"
		><span>File</span>
		<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values" onchange={choose} disabled={!!busy || !!reading} />
		<span class="hint">A CSV export, or a statement saved as text. {aiOn
				? 'Workers AI reads it into transactions: the text goes to Workers AI on your Cloudflare account, with card and account numbers masked first.'
				: "It's read on this phone."}</span></label
	>
	<label class="field"><span>Account name (optional)</span><input bind:value={account} maxlength="40" placeholder="e.g. Joint account, Mira's card" disabled={!!busy} /></label>

	{#if error}<p class="error" role="alert" style="margin-top:12px">{error}</p>{/if}

	{#if reading}
		<p class="muted" role="status" style="margin-top:16px">{reading}</p>
	{:else if mapping}
		<fieldset class="picker" style="margin-top:16px">
			<legend>Read the file</legend>
			{#if aiOn}<button type="button" class="chip" aria-pressed={how === 'ai'} onclick={() => (aiRead ? (how = 'ai') : readWithAi())}>With Workers AI</button>{/if}
			<button type="button" class="chip" aria-pressed={how === 'columns'} onclick={() => (how = 'columns')}>By columns</button>
			<button type="button" class="chip" aria-pressed={how === 'lines'} onclick={() => (how = 'lines')}>Line by line</button>
		</fieldset>
		{#if how === 'lines'}<p class="faint" style="margin:4px 0 0">For card statements: a date, a description and one amount on each line, with CR for money in.</p>{/if}
		{#if how === 'ai'}<p class="faint" style="margin:4px 0 0">Each row is checked against the file: balances and totals are left out, and a row whose amount isn't in the file is skipped.</p>{/if}

		{#if how === 'columns'}
		<section class="section">
			<div class="section-head"><h2 class="h2">Columns</h2>{#if remembered}<span class="pill good">Remembered from last time</span>{/if}</div>
			<p class="muted" style="margin:0;font-size:14px">Check each one against the preview below.</p>
			<div class="two">
				<label class="field"
					><span>{FIELD_NAMES.date}</span>
					<select value={asCol(mapping.date)} onchange={(e) => mapping && (mapping.date = Number(e.currentTarget.value))}>
						{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
					</select></label
				>
				<label class="field"
					><span>Date order</span>
					<select bind:value={mapping.dateOrder}>
						<option value="dmy">Day first (31/12/2026)</option>
						<option value="mdy">Month first (12/31/2026)</option>
					</select></label
				>
			</div>
			<div class="two">
				<label class="field"
					><span>{FIELD_NAMES.payee}</span>
					<select value={asCol(mapping.payee)} onchange={(e) => mapping && (mapping.payee = Number(e.currentTarget.value))}>
						{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
					</select></label
				>
				<label class="field"
					><span>{FIELD_NAMES.description}</span>
					<select value={asCol(mapping.description)} onchange={(e) => mapping && (mapping.description = fromCol(e.currentTarget.value))}>
						<option value="">None</option>
						{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
					</select></label
				>
			</div>
			<fieldset class="picker">
				<legend>Amounts</legend>
				<button type="button" class="chip" aria-pressed={mapping.mode === 'single'} onclick={() => mapping && (mapping.mode = 'single')}>One amount column</button>
				<button type="button" class="chip" aria-pressed={mapping.mode === 'split'} onclick={() => mapping && (mapping.mode = 'split')}>Money out and money in columns</button>
			</fieldset>
			{#if mapping.mode === 'single'}
				<div class="two">
					<label class="field"
						><span>{FIELD_NAMES.amount}</span>
						<select value={asCol(mapping.amount)} onchange={(e) => mapping && (mapping.amount = fromCol(e.currentTarget.value))}>
							<option value="">Pick a column</option>
							{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
						</select></label
					>
					<label class="field"
						><span>{FIELD_NAMES.type} column</span>
						<select value={asCol(mapping.type)} onchange={(e) => mapping && (mapping.type = fromCol(e.currentTarget.value))}>
							<option value="">None</option>
							{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
						</select></label
					>
				</div>
				{#if mapping.type === null}
					<label class="field"
						><span>Money out is written as</span>
						<select value={mapping.negativeIsDebit ? 'neg' : 'pos'} onchange={(e) => mapping && (mapping.negativeIsDebit = e.currentTarget.value === 'neg')}>
							<option value="neg">A negative number (-12.30)</option>
							<option value="pos">A positive number (card statements)</option>
						</select></label
					>
				{/if}
			{:else}
				<div class="two">
					<label class="field"
						><span>{FIELD_NAMES.debit}</span>
						<select value={asCol(mapping.debit)} onchange={(e) => mapping && (mapping.debit = fromCol(e.currentTarget.value))}>
							<option value="">Pick a column</option>
							{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
						</select></label
					>
					<label class="field"
						><span>{FIELD_NAMES.credit}</span>
						<select value={asCol(mapping.credit)} onchange={(e) => mapping && (mapping.credit = fromCol(e.currentTarget.value))}>
							<option value="">Pick a column</option>
							{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
						</select></label
					>
				</div>
			{/if}
			<label class="field"
				><span>{FIELD_NAMES.category} (optional)</span>
				<select value={asCol(mapping.category)} onchange={(e) => mapping && (mapping.category = fromCol(e.currentTarget.value))}>
					<option value="">None</option>
					{#each columns as c (c.i)}<option value={String(c.i)}>{c.label}</option>{/each}
				</select>
				<span class="hint">Helps tagging. A bank category with the same name as one of yours is used as it is.</span></label
			>
		</section>
		{/if}

		<section class="section">
			<h2 class="h2">Preview</h2>
			{#if keep.length}
				<p class="muted" style="margin:6px 0 0;font-size:14px">
					<strong>{keep.length}</strong> transactions{#if range}, {shortDate(range[0])} to {shortDate(range[1])}{/if}: {money(outCents)} out, {money(inCents)} in.
					{#if tooOld}{tooOld} older than 12 months will be left out.{/if}
					{#if result.skipped.length}{result.skipped.length} {result.skipped.length === 1 ? 'line is' : 'lines are'} skipped.{/if}
				</p>
				<div class="scroll-x">
					<table class="map-table">
						<thead><tr><th>Date</th><th>Payee</th><th style="text-align:right">Amount</th></tr></thead>
						<tbody>
							{#each keep.slice(0, how === 'columns' ? 8 : 100) as r, i (i)}
								<tr>
									<td style="white-space:nowrap">{shortDate(r.date)}</td>
									<td>{r.payee}{#if r.description}<div class="faint">{r.description}</div>{/if}</td>
									<td class="num" style="color:{r.direction === 'credit' ? 'var(--good)' : 'inherit'}">{r.direction === 'credit' ? '+' : '-'}{money(r.amountCents)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if how === 'ai' && lineCount > 0 && lineCount !== result.rows.length}
					<p class="error" role="status">The file has {lineCount} lines that look like transactions, and Workers AI read {result.rows.length}. Check the skipped lines below, or try “Line by line”.</p>
				{/if}
				<p class="faint">Money out shows with a minus.{#if how === 'columns'} If they're the wrong way round, change “Money out is written as”.{/if}</p>
			{:else}
				<div class="empty">{how === 'columns' ? 'No transactions with these columns. Check the date and amount columns.' : 'No transactions found this way. Try another way of reading the file above.'}</div>
			{/if}
			{#if result.skipped.length}
				<details style="margin-top:8px">
					<summary class="faint">Skipped lines</summary>
					<ul class="faint" style="padding-left:18px">
						{#each result.skipped.slice(0, 20) as s (s.line)}<li>{how === 'ai' ? 'Row' : 'Line'} {s.line}: {s.reason} · {s.text}</li>{/each}
					</ul>
				</details>
			{/if}
		</section>

		<button class="btn btn-primary btn-block" style="margin-top:20px" onclick={run} disabled={!!busy || !!reading || keep.length === 0}>
			{busy ?? `Import ${keep.length} transactions`}
		</button>
		<p class="faint" style="margin-top:8px">Rows already imported are skipped, so overlapping files are fine. Then each new transaction is tagged by {aiOn ? 'Workers AI' : 'the built-in keyword list'}.</p>
	{/if}
</main>
