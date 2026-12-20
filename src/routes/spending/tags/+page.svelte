<script lang="ts">
	import { api } from '#lib/api.ts';
	import { attempt, onChange, showToast } from '#lib/app.svelte.ts';
	import { ROLE_NAMES, type SpendTag, type TagKind, type TagRole } from '#lib/core/spending.ts';
	import { ENGINE_NAMES, runAutoTag } from '#lib/spending.ts';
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

	type Row = SpendTag & { count: number };
	const categories = $derived((data?.tags ?? []).filter((t) => t.kind === 'category').sort((a, b) => a.sortOrder - b.sortOrder));
	const plainTags = $derived((data?.tags ?? []).filter((t) => t.kind === 'tag').sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)));
	const name = (id: number) => data?.tags.find((t) => t.id === id)?.name ?? '?';

	let adding = $state<{ name: string; kind: TagKind; role: TagRole; error: string | null } | null>(null);
	async function add(e: SubmitEvent) {
		e.preventDefault();
		if (!adding) return;
		const a = adding;
		try {
			await api.post('/api/spending/tags', { name: a.name, kind: a.kind, role: a.role });
			showToast(`${a.kind === 'category' ? 'Category' : 'Tag'} “${a.name.trim()}” added`);
			adding = null;
			await load();
		} catch (err) {
			a.error = err instanceof Error ? err.message : 'Could not add it.';
		}
	}

	let editing = $state<{ tag: Row; name: string; kind: TagKind; role: TagRole; mergeInto: string; error: string | null } | null>(null);
	function edit(t: Row) {
		editing = { tag: t, name: t.name, kind: t.kind, role: t.role, mergeInto: '', error: null };
	}
	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!editing) return;
		const ed = editing;
		try {
			await api.put(`/api/spending/tags/${ed.tag.id}`, { name: ed.name, kind: ed.kind, role: ed.role });
			showToast('Saved');
			editing = null;
			await load();
		} catch (err) {
			ed.error = err instanceof Error ? err.message : 'Could not save.';
		}
	}
	async function merge() {
		if (!editing || !editing.mergeInto) return;
		const ed = editing;
		const into = name(Number(ed.mergeInto));
		if (!confirm(`Move all ${ed.tag.count} transactions from “${ed.tag.name}” to “${into}”, then delete “${ed.tag.name}”?`)) return;
		const ok = await attempt(() => api.post(`/api/spending/tags/${ed.tag.id}/merge`, { intoId: Number(ed.mergeInto) }), `Merged into ${into}`);
		if (ok) {
			editing = null;
			await load();
		}
	}
	async function remove() {
		if (!editing) return;
		const t = editing.tag;
		if (!confirm(`Delete “${t.name}”? It comes off ${t.count} transactions. The transactions stay.`)) return;
		const ok = await attempt(() => api.del(`/api/spending/tags/${t.id}`), `“${t.name}” deleted`);
		if (ok) {
			editing = null;
			await load();
		}
	}
	async function removeRule(id: number) {
		await attempt(() => api.del(`/api/spending/rules/${id}`), 'Rule removed. Transactions keep their tags.');
		await load();
	}

	let retagging = $state<string | null>(null);
	async function retagAll() {
		if (!confirm('Clear the tags set automatically (by Workers AI or the keyword list) and tag those transactions again? Tags you set by hand, and payee rules, stay.')) return;
		retagging = 'Clearing…';
		try {
			const { reset } = await api.post<{ reset: number }>('/api/spending/auto-tag/reset', {});
			const r = await runAutoTag((done, left) => (retagging = `Tagging… ${done} done, ${left} to go`));
			showToast(r.note ?? `Retagged ${reset} transactions with ${ENGINE_NAMES[r.engine]}`);
		} catch (e) {
			showToast(e instanceof Error ? e.message : 'Retagging failed.');
		}
		retagging = null;
		await load();
	}
</script>

<svelte:head><title>Categories and tags</title></svelte:head>

<main class="page">
	<a class="back" href="/spending"><Icon name="left" size={18} /> Spending</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Categories and tags</h1>
			<p class="page-sub">Each transaction has one category and any number of tags. Tap one to rename, merge or delete it.</p>
		</div>
	</header>

	{#if !data}
		<div class="spinner-page" aria-label="Loading"></div>
	{:else}
		<section class="section">
			<div class="section-head"><h2 class="h2">Categories</h2><button class="btn-text" onclick={() => (adding = { name: '', kind: 'category', role: 'spending', error: null })}>Add</button></div>
			<ul class="menu" style="margin-top:0">
				{#each categories as t (t.id)}
					<li>
						<button onclick={() => edit(t)}>
							<span style="flex:1"><strong>{t.name}</strong><small>{t.count} transactions</small></span>
							{#if t.role !== 'spending'}<span class="pill" class:blue={t.role === 'income'}>{ROLE_NAMES[t.role]}</span>{/if}
							<Icon name="right" size={18} />
						</button>
					</li>
				{/each}
			</ul>
		</section>

		<section class="section">
			<div class="section-head"><h2 class="h2">Tags</h2><button class="btn-text" onclick={() => (adding = { name: '', kind: 'tag', role: 'spending', error: null })}>Add</button></div>
			<p class="muted" style="margin:0 0 8px;font-size:14px">Group spending across categories: a person (Zara), a project (Renovation), or Reimbursable.</p>
			{#if plainTags.length}
				<ul class="menu" style="margin-top:0">
					{#each plainTags as t (t.id)}
						<li>
							<button onclick={() => edit(t)}>
								<span style="flex:1"><strong>#{t.name}</strong><small>{t.count} transactions</small></span>
								<Icon name="right" size={18} />
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="empty">No tags yet.</div>
			{/if}
		</section>

		<section class="section">
			<h2 class="h2">Tag again</h2>
			<p class="muted" style="margin:6px 0 10px;font-size:14px">
				After adding or renaming categories and tags, run auto-tagging again over the last 12 months. Uses {data.ai ? 'Workers AI' : 'the built-in keyword list (Workers AI is used once the app is deployed)'}.
			</p>
			<button class="btn btn-block" onclick={retagAll} disabled={!!retagging}><Icon name="sparkle" size={18} /> {retagging ?? 'Retag automatically tagged transactions'}</button>
		</section>

		<section class="section">
			<h2 class="h2">Payee rules</h2>
			<p class="muted" style="margin:6px 0 8px;font-size:14px">Made when you retag a transaction and tick “Use for every … transaction”. They tag new imports before Workers AI does.</p>
			{#if data.rules.length}
				<ul class="stack">
					{#each data.rules as r (r.id)}
						<li class="fee">
							<div style="flex:1;min-width:0"><strong>{r.pattern}</strong><div class="muted" style="font-size:13px">{r.tagIds.map(name).join(', ')}</div></div>
							<button class="icon-btn" aria-label="Remove rule for {r.pattern}" onclick={() => removeRule(r.id)}><Icon name="trash" size={18} /></button>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="empty">No rules yet.</div>
			{/if}
		</section>

		{#if data.imports.length}
			<section class="section">
				<h2 class="h2">Recent imports</h2>
				<ul class="stack" style="margin-top:8px">
					{#each data.imports as im (im.id)}
						<li class="fee">
							<div style="flex:1;min-width:0"><strong style="overflow-wrap:anywhere">{im.fileName}</strong><div class="muted" style="font-size:13px">{im.account ? `${im.account} · ` : ''}{im.added} added{im.duplicates ? `, ${im.duplicates} already there` : ''} · {new Date(im.at).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' })}</div></div>
							<button
								class="btn btn-small btn-danger"
								onclick={async () => {
									if (!confirm(`Remove this import and its ${im.added} transactions?`)) return;
									await attempt(() => api.del(`/api/spending/imports/${im.id}`), 'Import removed');
									await load();
								}}>Remove</button
							>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</main>

<Sheet open={adding !== null} title={adding?.kind === 'category' ? 'New category' : 'New tag'} onclose={() => (adding = null)}>
	{#if adding}
		<form onsubmit={add}>
			<label class="field"><span>Name</span><input bind:value={adding.name} maxlength="40" placeholder={adding.kind === 'category' ? 'e.g. Pets' : 'e.g. Zara, Renovation'} /></label>
			{#if adding.kind === 'category'}
				<label class="field"
					><span>Counts as</span>
					<select bind:value={adding.role}>
						<option value="spending">Spending</option>
						<option value="income">Income</option>
						<option value="excluded">Not counted (transfers)</option>
					</select></label
				>
			{/if}
			{#if adding.error}<p class="error" role="alert">{adding.error}</p>{/if}
			<div class="sheet-actions">
				<button type="button" class="btn" onclick={() => (adding = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary" disabled={!adding.name.trim()}>Add</button>
			</div>
		</form>
	{/if}
</Sheet>

<Sheet open={editing !== null} title={editing ? `Edit “${editing.tag.name}”` : null} onclose={() => (editing = null)}>
	{#if editing}
		<form onsubmit={save}>
			<label class="field"><span>Name</span><input bind:value={editing.name} maxlength="40" /></label>
			<fieldset class="picker">
				<legend>Kind</legend>
				<button type="button" class="chip" aria-pressed={editing.kind === 'category'} onclick={() => editing && (editing.kind = 'category')}>Category</button>
				<button type="button" class="chip" aria-pressed={editing.kind === 'tag'} onclick={() => editing && (editing.kind = 'tag')}>Tag</button>
			</fieldset>
			{#if editing.kind === 'category' && editing.tag.kind === 'tag'}<p class="faint" style="margin:6px 0 0">Its transactions that already have another category will keep only this one.</p>{/if}
			{#if editing.kind === 'category'}
				<label class="field"
					><span>Counts as</span>
					<select bind:value={editing.role}>
						<option value="spending">Spending</option>
						<option value="income">Income</option>
						<option value="excluded">Not counted (transfers, card bill payments)</option>
					</select></label
				>
			{/if}
			{#if editing.error}<p class="error" role="alert">{editing.error}</p>{/if}
			<div class="sheet-actions">
				<button type="button" class="btn" onclick={() => (editing = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary">Save</button>
			</div>

			<h3 class="h3" style="margin-top:24px">Merge</h3>
			<div class="add-bar" style="margin-top:8px">
				<select class="input" aria-label="Merge into" bind:value={editing.mergeInto}>
					<option value="">Move its {editing.tag.count} transactions to…</option>
					{#each [...categories, ...plainTags].filter((t) => editing && t.id !== editing.tag.id) as t (t.id)}<option value={String(t.id)}>{t.kind === 'tag' ? '#' : ''}{t.name}</option>{/each}
				</select>
				<button type="button" class="btn" onclick={merge} disabled={!editing.mergeInto}>Merge</button>
			</div>
			<button type="button" class="btn btn-danger btn-block" style="margin-top:16px" onclick={remove}><Icon name="trash" size={18} /> Delete “{editing.tag.name}”</button>
		</form>
	{/if}
</Sheet>
