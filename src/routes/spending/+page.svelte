<script lang="ts">
	import { api } from '#lib/api.ts';
	import { attempt, clockNow, onChange, showToast } from '#lib/app.svelte.ts';
	import { MONTH_NAMES, shortDate } from '#lib/core/dates.ts';
	import { money } from '#lib/core/fees.ts';
	import {
		categoryOf,
		change,
		claudeSummary,
		classify,
		findRecurring,
		keptMonths,
		monthKey,
		monthLabel,
		monthlySpend,
		normalizePayee,
		topPayees,
		totals,
		type SpendTag,
		type Txn
	} from '#lib/core/spending.ts';
	import { compactMoney, ENGINE_NAMES, runAutoTag } from '#lib/spending.ts';
	import type { SpendingData } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { onMount } from 'svelte';

	let data = $state<SpendingData | null>(null);
	async function load() {
		data = await api.get<SpendingData>('/api/spending');
	}
	onMount(() => {
		load();
		return onChange(['spending'], load);
	});

	const today = $derived(clockNow.today);
	const months = $derived(keptMonths(today));
	let period = $state<'month' | 'year'>('month');
	let month = $state(monthKey(clockNow.today));
	/** A category or tag id to narrow everything to; 0 means "no category". */
	let filter = $state<number | null>(null);
	let query = $state('');
	let shown = $state(60);
	let allRecurring = $state(false);

	const tags = $derived(new Map((data?.tags ?? []).map((t) => [t.id, t as SpendTag])));
	const categories = $derived((data?.tags ?? []).filter((t) => t.kind === 'category').sort((a, b) => a.sortOrder - b.sortOrder));
	const plainTags = $derived((data?.tags ?? []).filter((t) => t.kind === 'tag').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)));
	const all = $derived(data?.transactions ?? []);
	const inFilter = (t: Txn) => (filter === null ? true : filter === 0 ? !categoryOf(t, tags) : t.tagIds.includes(filter));
	const scoped = $derived(all.filter(inFilter));
	const periodTxns = $derived(period === 'year' ? scoped : scoped.filter((t) => monthKey(t.date) === month));
	const tot = $derived(totals(periodTxns, tags));
	const prevMonth = $derived(months[months.indexOf(month) - 1] ?? null);
	const prevTot = $derived(prevMonth ? totals(scoped.filter((t) => monthKey(t.date) === prevMonth), tags) : null);
	const trend = $derived(monthlySpend(scoped, tags, months));
	const activeMonths = $derived(trend.filter((m) => m.spentCents !== 0 || m.incomeCents !== 0).length);
	const avgSpend = $derived(activeMonths ? Math.round(trend.reduce((n, m) => n + m.spentCents, 0) / activeMonths) : 0);
	const trendMax = $derived(Math.max(1, ...trend.map((m) => m.spentCents)));
	const pending = $derived(all.filter((t) => t.tagSource === 'none').length);
	const uncategorised = $derived(all.filter((t) => !categoryOf(t, tags) && classify(t, tags).flow !== 'excluded').length);

	interface BarRow {
		id: number;
		name: string;
		cents: number;
	}
	const catRows = $derived<BarRow[]>(
		[...tot.byCategory.entries()]
			.map(([id, cents]) => ({ id, name: id === 0 ? 'No category' : (tags.get(id)?.name ?? '?'), cents }))
			.filter((r) => r.cents !== 0)
			.sort((a, b) => b.cents - a.cents)
	);
	const tagRows = $derived<BarRow[]>(
		[...tot.byTag.entries()]
			.map(([id, cents]) => ({ id, name: tags.get(id)?.name ?? '?', cents }))
			.filter((r) => r.cents !== 0)
			.sort((a, b) => b.cents - a.cents)
	);
	const payees = $derived(topPayees(periodTxns, tags, 8));
	const recurring = $derived(findRecurring(scoped, tags, today));
	const barMax = (rows: { cents: number }[]) => Math.max(1, ...rows.map((r) => r.cents));
	const payeeMax = $derived(Math.max(1, ...payees.map((p) => p.spentCents)));

	const q = $derived(query.trim().toLowerCase());
	const listed = $derived(
		periodTxns.filter((t) => !q || t.payee.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || (t.amountCents / 100).toFixed(2).includes(q))
	);
	const periodName = $derived(period === 'year' ? 'the last 12 months' : monthLabel(month, true));
	const filterName = $derived(filter === null ? null : filter === 0 ? 'No category' : (tags.get(filter)?.name ?? null));

	function toggleFilter(id: number) {
		filter = filter === id ? null : id;
		shown = 60;
	}
	function step(by: number) {
		const i = months.indexOf(month) + by;
		if (i >= 0 && i < months.length) month = months[i];
	}
	function pickMonth(m: string) {
		period = 'month';
		month = m;
	}
	const signed = (t: Txn) => (t.direction === 'credit' ? '+' : '') + money(t.amountCents);

	// --- Auto-tag ---
	let tagging = $state<{ done: number; left: number } | null>(null);
	async function autoTag() {
		tagging = { done: 0, left: pending };
		try {
			const r = await runAutoTag((done, left) => (tagging = { done, left }));
			showToast(r.note ?? `Tagged ${r.tagged} of ${r.processed} with ${ENGINE_NAMES[r.engine]}`);
		} catch (e) {
			showToast(e instanceof Error ? e.message : 'Auto-tag failed.');
		}
		tagging = null;
		await load();
	}

	// --- Edit one transaction ---
	let editing = $state<{ txn: Txn; category: number | null; tagIds: number[]; alsoPayee: boolean; newTag: string; error: string | null } | null>(null);
	function edit(t: Txn) {
		if (selecting) return toggleSelect(t.id);
		const cat = categoryOf(t, tags);
		editing = { txn: t, category: cat?.id ?? null, tagIds: t.tagIds.filter((id) => tags.get(id)?.kind === 'tag'), alsoPayee: false, newTag: '', error: null };
	}
	function toggleTag(list: number[], id: number): number[] {
		return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
	}
	async function addTag(name: string): Promise<number | null> {
		const n = name.trim();
		if (!n) return null;
		try {
			const t = await api.post<SpendTag>('/api/spending/tags', { name: n, kind: 'tag' });
			await load();
			return t.id;
		} catch (e) {
			showToast(e instanceof Error ? e.message : 'Could not add the tag.');
			return null;
		}
	}
	async function addTagToEdit() {
		if (!editing) return;
		const id = await addTag(editing.newTag);
		if (id && editing) {
			editing.tagIds = [...editing.tagIds, id];
			editing.newTag = '';
		}
	}
	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		if (!editing) return;
		const ed = editing;
		const tagIds = [...(ed.category ? [ed.category] : []), ...ed.tagIds];
		try {
			const r = await api.put<{ alsoTagged: number }>(`/api/spending/transactions/${ed.txn.id}`, { tagIds, alsoPayee: ed.alsoPayee });
			showToast(ed.alsoPayee ? `Saved, and ${r.alsoTagged} more from this payee` : 'Saved');
			editing = null;
			await load();
		} catch (err) {
			ed.error = err instanceof Error ? err.message : 'Could not save.';
		}
	}
	async function removeTxn() {
		if (!editing || !confirm('Delete this transaction? It comes back if you import the same file again.')) return;
		const id = editing.txn.id;
		editing = null;
		await attempt(() => api.del(`/api/spending/transactions/${id}`), 'Transaction deleted');
		await load();
	}

	// --- Select many, retag together ---
	let selecting = $state(false);
	let selected = $state<number[]>([]);
	function toggleSelect(id: number) {
		selected = toggleTag(selected, id);
	}
	function stopSelecting() {
		selecting = false;
		selected = [];
	}
	let bulk = $state<{ category: string; add: number[]; remove: number[] } | null>(null);
	async function applyBulk(e: SubmitEvent) {
		e.preventDefault();
		if (!bulk) return;
		const body: Record<string, unknown> = { ids: selected, add: bulk.add, remove: bulk.remove };
		if (bulk.category !== 'keep') body.category = bulk.category === 'none' ? null : Number(bulk.category);
		const r = await attempt(() => api.post<{ changed: number }>('/api/spending/retag', body));
		if (!r) return;
		showToast(`Retagged ${selected.length} transactions`);
		bulk = null;
		stopSelecting();
		await load();
	}

	// --- Copy for Claude ---
	let copy = $state<{ month: string; payees: boolean } | null>(null);
	const summary = $derived(copy && data ? claudeSummary(data.transactions, data.tags, today, { month: copy.month, months, payees: copy.payees }) : '');
	async function copySummary() {
		try {
			await navigator.clipboard.writeText(summary);
			showToast('Copied. Paste it into a new chat with Claude.');
		} catch {
			showToast('Copying was blocked. Select the text and copy it.');
		}
	}
</script>

<svelte:head><title>Spending</title></svelte:head>

<main class="page">
	<a class="back" href="/more"><Icon name="left" size={18} /> More</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Spending</h1>
			<p class="page-sub">The last 12 months, in S$. Account numbers are masked on import.</p>
		</div>
	</header>

	<div class="btn-row" style="margin-top:14px">
		<a class="btn btn-small btn-primary" href="/spending/import"><Icon name="upload" size={16} /> Import</a>
		<button class="btn btn-small" onclick={() => (copy = { month, payees: true })} disabled={!all.length}><Icon name="copy" size={16} /> Copy for Claude</button>
		<a class="btn btn-small" href="/spending/tags"><Icon name="tag" size={16} /> Categories and tags</a>
	</div>

	{#if !data}
		<div class="spinner-page" aria-label="Loading"></div>
	{:else if all.length === 0}
		<div class="empty" style="margin-top:20px">
			<p style="margin:0 0 10px"><strong>No transactions yet.</strong></p>
			<p style="margin:0 0 14px">Export a CSV or text file from your bank's website and import it here. The app reads the columns, masks account numbers and tags each transaction.</p>
			<a class="btn btn-primary" href="/spending/import">Import a file</a>
		</div>
	{:else}
		{#if pending > 0 || tagging}
			<div class="banner info" style="margin-top:14px">
				<Icon name="sparkle" size={18} />
				<span style="flex:1">
					{#if tagging}Tagging… {tagging.done} done, {tagging.left} to go{:else}{pending} transactions are not tagged yet.{/if}
				</span>
				<button class="btn btn-small" onclick={autoTag} disabled={!!tagging}>Auto-tag</button>
			</div>
		{/if}

		<div class="tabs" role="tablist" aria-label="Period">
			<button role="tab" aria-selected={period === 'month'} onclick={() => (period = 'month')}>One month</button>
			<button role="tab" aria-selected={period === 'year'} onclick={() => (period = 'year')}>12 months</button>
		</div>
		{#if period === 'month'}
			<div class="cal-nav">
				<button class="icon-btn" aria-label="Previous month" onclick={() => step(-1)} disabled={months.indexOf(month) <= 0}><Icon name="left" /></button>
				<div class="label">{monthLabel(month, true)}</div>
				<button class="icon-btn" aria-label="Next month" onclick={() => step(1)} disabled={months.indexOf(month) >= months.length - 1}><Icon name="right" /></button>
			</div>
		{/if}

		{#if filterName}
			<div class="row-between" style="margin-top:12px">
				<span class="filter-chip">Showing <strong>{filterName}</strong> <button aria-label="Show everything" onclick={() => (filter = null)}><Icon name="close" size={14} /></button></span>
			</div>
		{/if}

		<div class="totals">
			<div class="total dark">
				<div class="k">Spent {period === 'year' ? 'in 12 months' : `in ${MONTH_NAMES[Number(month.slice(5)) - 1]}`}</div>
				<div class="v tnum">{money(tot.spentCents)}</div>
				<div class="k" style="margin-top:4px">
					{#if period === 'year'}{money(avgSpend)} a month on average
					{:else if prevTot && prevMonth}
						{@const pct = change(tot.spentCents, prevTot.spentCents)}
						{pct === null ? `Nothing in ${MONTH_NAMES[Number(prevMonth.slice(5)) - 1]}` : `${pct > 0 ? '+' : ''}${pct}% on ${MONTH_NAMES[Number(prevMonth.slice(5)) - 1]}`}
					{:else}First month kept{/if}
				</div>
			</div>
			<div class="total">
				<div class="k">Money in</div>
				<div class="v tnum">{money(tot.incomeCents)}</div>
				<div class="k" style="margin-top:4px">Net {tot.incomeCents - tot.spentCents >= 0 ? '+' : ''}{money(tot.incomeCents - tot.spentCents)} · {tot.count} items</div>
			</div>
		</div>

		<section class="section">
			<div class="section-head"><h2 class="h2">Each month</h2><span class="faint">Tap a month · dashed line is the average</span></div>
			<div class="trend" role="group" aria-label="Spending per month">
				{#if avgSpend > 0}<div class="trend-avg" style="bottom:calc(22px + {(avgSpend / trendMax) * 130}px)" aria-hidden="true"></div>{/if}
				{#each trend as m (m.month)}
					{@const on = period === 'month' && m.month === month}
					<button class="trend-col" class:on aria-pressed={on} aria-label="{monthLabel(m.month, true)}: {money(m.spentCents)} spent" title="{monthLabel(m.month)}: {money(m.spentCents)}" onclick={() => pickMonth(m.month)}>
						<span class="trend-val tnum">{compactMoney(m.spentCents)}</span>
						<span class="trend-bar" style="height:{Math.max(0, (m.spentCents / trendMax) * 130)}px"></span>
						<span class="trend-lab">{MONTH_NAMES[Number(m.month.slice(5)) - 1].slice(0, 1)}</span>
					</button>
				{/each}
			</div>
		</section>

		{#if catRows.length}
			<section class="section">
				<div class="section-head"><h2 class="h2">By category</h2><span class="faint">{periodName}</span></div>
				<ul class="bars">
					{#each catRows as r (r.id)}
						<li>
							<button class="bar-row" class:on={filter === r.id} aria-pressed={filter === r.id} onclick={() => toggleFilter(r.id)}>
								<span class="bar-name">{r.name}</span>
								<span class="bar-amt tnum">{money(r.cents)}</span>
								<span class="bar-track"><span class="bar-fill" class:muted={r.id === 0} style="width:{Math.max(0, (r.cents / barMax(catRows)) * 100)}%"></span></span>
								<span class="bar-share tnum">{tot.spentCents > 0 ? Math.round((r.cents / tot.spentCents) * 100) : 0}%</span>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if tagRows.length}
			<section class="section">
				<div class="section-head"><h2 class="h2">By tag</h2><span class="faint">Tags overlap</span></div>
				<ul class="bars">
					{#each tagRows as r (r.id)}
						<li>
							<button class="bar-row" class:on={filter === r.id} aria-pressed={filter === r.id} onclick={() => toggleFilter(r.id)}>
								<span class="bar-name">#{r.name}</span>
								<span class="bar-amt tnum">{money(r.cents)}</span>
								<span class="bar-track"><span class="bar-fill" style="width:{Math.max(0, (r.cents / barMax(tagRows)) * 100)}%"></span></span>
								<span class="bar-share tnum">{tot.spentCents > 0 ? Math.round((r.cents / tot.spentCents) * 100) : 0}%</span>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if payees.length}
			<section class="section">
				<div class="section-head"><h2 class="h2">Top payees</h2><span class="faint">{periodName}</span></div>
				<ul class="bars">
					{#each payees as p (p.payee)}
						<li>
							<button class="bar-row" onclick={() => (query = normalizePayee(p.payee).split(' ')[0] ?? '')}>
								<span class="bar-name">{p.payee} <span class="faint">× {p.count}</span></span>
								<span class="bar-amt tnum">{money(p.spentCents)}</span>
								<span class="bar-track"><span class="bar-fill" style="width:{(p.spentCents / payeeMax) * 100}%"></span></span>
								<span class="bar-share"></span>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if recurring.length}
			<section class="section">
				<div class="section-head"><h2 class="h2">Repeats every month</h2><span class="faint">{money(recurring.reduce((n, r) => n + r.typicalCents, 0))} a month</span></div>
				<ul class="stack">
					{#each allRecurring ? recurring : recurring.slice(0, 6) as r (r.payee)}
						<li class="fee">
							<div style="flex:1;min-width:0"><strong>{r.payee}</strong><div class="muted" style="font-size:13px">{r.months} of the last 6 months · last {shortDate(r.lastDate)}</div></div>
							<div class="amt tnum">{money(r.typicalCents)}</div>
						</li>
					{/each}
				</ul>
				{#if recurring.length > 6}
					<button class="btn-text" style="margin-top:8px" onclick={() => (allRecurring = !allRecurring)}>{allRecurring ? 'Show fewer' : `Show all ${recurring.length}`}</button>
				{/if}
			</section>
		{/if}

		<section class="section">
			<div class="section-head">
				<h2 class="h2">Transactions</h2>
				{#if selecting}
					<button class="btn-text" onclick={() => (selected = listed.slice(0, shown).map((t) => t.id))}>Select all shown</button>
				{:else}
					<button class="btn-text" onclick={() => (selecting = true)}>Select</button>
				{/if}
			</div>
			<label class="search"><Icon name="search" size={18} /><input class="input" type="search" placeholder="Search payee, details or amount" aria-label="Search transactions" bind:value={query} /></label>
			{#if uncategorised > 0 && filter !== 0}
				<button class="btn-text" style="margin-top:4px" onclick={() => toggleFilter(0)}>{uncategorised} with no category</button>
			{/if}
			<ul class="txns">
				{#each listed.slice(0, shown) as t (t.id)}
					{@const cat = categoryOf(t, tags)}
					{@const flow = classify(t, tags).flow}
					<li>
						<button class="txn" class:excluded={flow === 'excluded'} onclick={() => edit(t)} aria-pressed={selecting ? selected.includes(t.id) : undefined}>
							{#if selecting}<span class="check" class:on={selected.includes(t.id)} aria-hidden="true"><span>{#if selected.includes(t.id)}<Icon name="check" size={16} stroke={3} />{/if}</span></span>{/if}
							<span class="txn-main">
								<span class="txn-payee">{t.payee}</span>
								<span class="txn-meta">
									{shortDate(t.date)}
									{#if cat}<span class="tag cat">{cat.name}</span>{:else}<span class="tag none">No category</span>{/if}
									{#each t.tagIds.filter((id) => tags.get(id)?.kind === 'tag') as id (id)}<span class="tag">#{tags.get(id)?.name}</span>{/each}
									{#if t.tagSource === 'ai'}<span class="src" title="Tagged by Workers AI">AI</span>{/if}
								</span>
							</span>
							<span class="txn-amt tnum" class:credit={t.direction === 'credit'}>{signed(t)}</span>
						</button>
					</li>
				{:else}
					<li class="empty">Nothing matches.</li>
				{/each}
			</ul>
			{#if listed.length > shown}<button class="btn btn-block" style="margin-top:10px" onclick={() => (shown += 100)}>Show more ({listed.length - shown})</button>{/if}
		</section>
	{/if}
</main>

{#if selecting}
	<div class="select-bar">
		<span><strong>{selected.length}</strong> selected</span>
		<button class="btn btn-small" onclick={stopSelecting}>Cancel</button>
		<button class="btn btn-small btn-primary" disabled={selected.length === 0} onclick={() => (bulk = { category: 'keep', add: [], remove: [] })}>Retag</button>
	</div>
{/if}

<Sheet open={editing !== null} title="Transaction" onclose={() => (editing = null)}>
	{#if editing}
		{@const t = editing.txn}
		<form onsubmit={saveEdit}>
			<div class="row-between" style="margin-top:4px">
				<div style="min-width:0"><strong style="overflow-wrap:anywhere">{t.payee}</strong><div class="muted" style="font-size:13px">{shortDate(t.date)}{t.account ? ` · ${t.account}` : ''}</div></div>
				<div class="txn-amt tnum" class:credit={t.direction === 'credit'} style="font-size:18px">{signed(t)}</div>
			</div>
			{#if t.description}<p class="muted" style="font-size:13px;margin:8px 0 0;overflow-wrap:anywhere">{t.description}</p>{/if}
			{#if t.bankCategory}<p class="faint" style="margin:4px 0 0">Bank's category: {t.bankCategory}</p>{/if}

			<fieldset class="picker">
				<legend>Category</legend>
				<button type="button" class="chip" aria-pressed={editing.category === null} onclick={() => editing && (editing.category = null)}>None</button>
				{#each categories as c (c.id)}
					<button type="button" class="chip" aria-pressed={editing.category === c.id} onclick={() => editing && (editing.category = c.id)}>{c.name}</button>
				{/each}
			</fieldset>
			<fieldset class="picker">
				<legend>Tags</legend>
				{#each plainTags as g (g.id)}
					<button type="button" class="chip" aria-pressed={editing.tagIds.includes(g.id)} onclick={() => editing && (editing.tagIds = toggleTag(editing.tagIds, g.id))}>#{g.name}</button>
				{/each}
			</fieldset>
			<div class="add-bar" style="margin-top:8px">
				<input class="input" placeholder="New tag, e.g. Zara or Renovation" aria-label="New tag" maxlength="40" bind:value={editing.newTag} onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addTagToEdit())} />
				<button type="button" class="btn" onclick={addTagToEdit} disabled={!editing.newTag.trim()}>Add</button>
			</div>
			<label class="toggle"><input type="checkbox" bind:checked={editing.alsoPayee} /> Use for every “{normalizePayee(t.payee)}” transaction</label>
			<p class="faint" style="margin:0">Also changes the others from this payee and future imports. Ones you tagged by hand stay as they are.</p>
			{#if editing.error}<p class="error" role="alert">{editing.error}</p>{/if}
			<div class="sheet-actions">
				<button type="button" class="btn btn-danger" style="flex:0 0 auto" onclick={removeTxn} aria-label="Delete transaction"><Icon name="trash" size={18} /></button>
				<button type="button" class="btn" onclick={() => (editing = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary">Save</button>
			</div>
		</form>
	{/if}
</Sheet>

<Sheet open={bulk !== null} title="Retag {selected.length} transactions" onclose={() => (bulk = null)}>
	{#if bulk}
		<form onsubmit={applyBulk}>
			<label class="field"
				><span>Category</span>
				<select bind:value={bulk.category}>
					<option value="keep">Keep as it is</option>
					<option value="none">No category</option>
					{#each categories as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
				</select></label
			>
			<fieldset class="picker">
				<legend>Add tags</legend>
				{#each plainTags as g (g.id)}
					<button type="button" class="chip" aria-pressed={bulk.add.includes(g.id)} onclick={() => bulk && ((bulk.add = toggleTag(bulk.add, g.id)), (bulk.remove = bulk.remove.filter((x) => x !== g.id)))}>#{g.name}</button>
				{/each}
			</fieldset>
			<fieldset class="picker">
				<legend>Remove tags</legend>
				{#each plainTags as g (g.id)}
					<button type="button" class="chip" aria-pressed={bulk.remove.includes(g.id)} onclick={() => bulk && ((bulk.remove = toggleTag(bulk.remove, g.id)), (bulk.add = bulk.add.filter((x) => x !== g.id)))}>#{g.name}</button>
				{/each}
			</fieldset>
			<div class="sheet-actions">
				<button type="button" class="btn" onclick={() => (bulk = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary" disabled={bulk.category === 'keep' && bulk.add.length === 0 && bulk.remove.length === 0}>Apply</button>
			</div>
		</form>
	{/if}
</Sheet>

<Sheet open={copy !== null} title="Copy for Claude" onclose={() => (copy = null)}>
	{#if copy}
		<p class="muted" style="margin:4px 0 0;font-size:14px">A summary of your totals, top payees and recurring charges, with a request for insights. Paste it into a new chat at claude.ai. Nothing is sent from here.</p>
		<div class="two">
			<label class="field"
				><span>Focus on</span>
				<select bind:value={copy.month}>
					{#each [...months].reverse() as m (m)}<option value={m}>{monthLabel(m, true)}</option>{/each}
				</select></label
			>
			<label class="toggle" style="margin-top:30px"><input type="checkbox" bind:checked={copy.payees} /> Payee names</label>
		</div>
		<label class="field"><span>What you'll paste</span><textarea class="summary" readonly value={summary}></textarea></label>
		<div class="sheet-actions">
			<a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Open Claude</a>
			<button class="btn btn-primary" onclick={copySummary}><Icon name="copy" size={16} /> Copy</button>
		</div>
	{/if}
</Sheet>
