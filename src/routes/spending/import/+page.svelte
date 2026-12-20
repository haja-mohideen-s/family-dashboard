<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.ts';
	import { attempt, clockNow, showToast } from '#lib/app.svelte.ts';
	import { shortDate } from '#lib/core/dates.ts';
	import { money } from '#lib/core/fees.ts';
	import { looksSensitive, SENSITIVE_MESSAGE } from '#lib/core/guard.ts';
	import {
		applyMapping,
		detectDelimiter,
		FIELD_NAMES,
		firstDataRow,
		guessMapping,
		parseDelimited,
		retentionStart,
		signature,
		type Mapping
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
		const text = await file.text();
		const parsed = parseDelimited(text, detectDelimiter(text));
		if (parsed.length < 2) {
			error = "Couldn't find any rows in that file.";
			return;
		}
		fileName = file.name;
		rows = parsed;
		await loaded;
		const guess = guessMapping(parsed);
		const known = saved.find((f) => f.signature === signature(parsed, guess.headerRow))?.mapping;
		remembered = !!known;
		mapping = known ? { ...guess, ...known, headerRow: guess.headerRow } : guess;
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
	const result = $derived(mapping ? applyMapping(rows, mapping) : { rows: [], skipped: [] });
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
		if (!mapping || keep.length === 0) return;
		if (looksSensitive(account)) {
			error = SENSITIVE_MESSAGE;
			return;
		}
		error = null;
		const sig = signature(rows, mapping.headerRow);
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
					signature: sig,
					mapping: { ...mapping, headerRow: undefined },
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
			<p class="page-sub">A CSV or text file exported from your bank or card. It's read on this phone; only the rows are saved.</p>
		</div>
	</header>
	<div class="steps" aria-hidden="true"><span class:on={!mapping}>1 · File</span><span class:on={!!mapping && !busy}>2 · Check</span><span class:on={!!busy}>3 · Save and tag</span></div>

	<label class="field"
		><span>File</span>
		<input type="file" accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values" onchange={choose} disabled={!!busy} />
		<span class="hint">Most banks have “Download” or “Export” on the transaction history page. Pick CSV.</span></label
	>
	<label class="field"><span>Account name (optional)</span><input bind:value={account} maxlength="40" placeholder="e.g. Joint account, Mira's card" disabled={!!busy} /></label>

	{#if error}<p class="error" role="alert" style="margin-top:12px">{error}</p>{/if}

	{#if mapping}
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

		<section class="section">
			<h2 class="h2">Preview</h2>
			{#if keep.length}
				<p class="muted" style="margin:6px 0 0;font-size:14px">
					<strong>{keep.length}</strong> transactions{#if range}, {shortDate(range[0])} to {shortDate(range[1])}{/if}: {money(outCents)} out, {money(inCents)} in.
					{#if tooOld}{tooOld} older than 12 months will be left out.{/if}
					{#if result.skipped.length}{result.skipped.length} lines without a date or amount are skipped.{/if}
				</p>
				<div class="scroll-x">
					<table class="map-table">
						<thead><tr><th>Date</th><th>Payee</th><th style="text-align:right">Amount</th></tr></thead>
						<tbody>
							{#each keep.slice(0, 8) as r, i (i)}
								<tr>
									<td style="white-space:nowrap">{shortDate(r.date)}</td>
									<td>{r.payee}{#if r.description}<div class="faint">{r.description}</div>{/if}</td>
									<td class="num" style="color:{r.direction === 'credit' ? 'var(--good)' : 'inherit'}">{r.direction === 'credit' ? '+' : '-'}{money(r.amountCents)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="faint">Money out shows with a minus. If they're the wrong way round, change “Money out is written as”.</p>
			{:else}
				<div class="empty">No transactions with these columns. Check the date and amount columns.</div>
			{/if}
			{#if result.skipped.length}
				<details style="margin-top:8px">
					<summary class="faint">Skipped lines</summary>
					<ul class="faint" style="padding-left:18px">
						{#each result.skipped.slice(0, 20) as s (s.line)}<li>Line {s.line}: {s.reason} · {s.text}</li>{/each}
					</ul>
				</details>
			{/if}
		</section>

		<button class="btn btn-primary btn-block" style="margin-top:20px" onclick={run} disabled={!!busy || keep.length === 0}>
			{busy ?? `Import ${keep.length} transactions`}
		</button>
		<p class="faint" style="margin-top:8px">Rows already imported are skipped, so overlapping files are fine. Then each new transaction is tagged by {aiOn ? 'Workers AI' : 'the built-in keyword list'}.</p>
	{/if}
</main>
