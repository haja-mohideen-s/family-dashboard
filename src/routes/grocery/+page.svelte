<script lang="ts">
	import { api } from '#lib/api.ts';
	import { attempt, meId, onChange, session, showToast } from '#lib/app.svelte.ts';
	import { GROCERY_CATEGORIES, guessCategory, parseGrocery, type GroceryItem } from '#lib/core/grocery.ts';
	import { memberById, plural, vars } from '#lib/fmt.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { onMount } from 'svelte';

	let items = $state<GroceryItem[]>([]);
	let input = $state('');
	let editId = $state<number | null>(null);
	/** Items the other phone changed since the last load are highlighted. */
	let seenAt = $state('9999');

	async function load() {
		const previous = items.length === 0 ? '9999' : new Date(Date.now() - 6000).toISOString();
		items = await api.get<GroceryItem[]>('/api/grocery');
		seenAt = previous;
	}
	onMount(() => {
		load();
		return onChange(['grocery', 'members'], load);
	});

	const me = $derived(meId());
	const edit = $derived(items.find((i) => i.id === editId) ?? null);
	const toBuy = $derived(items.filter((i) => !i.isChecked));
	const halfDayAgo = () => new Date(Date.now() - 12 * 3600_000).toISOString();
	const trolley = $derived(
		items.filter((i) => i.isChecked && (!i.isUsual || (i.checkedAt ?? '') > halfDayAgo())).sort((a, b) => ((a.checkedAt ?? '') < (b.checkedAt ?? '') ? 1 : -1))
	);
	const usuals = $derived(items.filter((i) => i.isChecked && i.isUsual));
	const preview = $derived(input.trim() ? parseGrocery(input) : null);
	const fresh = (i: GroceryItem) => i.addedById !== me && i.updatedAt >= seenAt;

	async function add(e: SubmitEvent) {
		e.preventDefault();
		const text = input;
		input = '';
		const added = await attempt(() => api.post<GroceryItem | null>('/api/grocery', { text }));
		await load();
		if (added) showToast(`Added ${added.name}`);
	}
	async function setChecked(i: GroceryItem, isChecked: boolean) {
		await attempt(() => api.put(`/api/grocery/${i.id}`, { isChecked }));
		await load();
	}
	async function change(i: GroceryItem, body: object) {
		await attempt(() => api.put(`/api/grocery/${i.id}`, body));
		await load();
	}
	async function clear() {
		const r = await attempt(() => api.post<{ removed: number }>('/api/grocery/clear'));
		await load();
		if (r) showToast(r.removed === 0 ? 'Usual items kept for next time' : `Cleared ${plural(r.removed, 'item', 'items')}`);
	}
	async function remove(i: GroceryItem) {
		editId = null;
		await attempt(() => api.del(`/api/grocery/${i.id}`));
		await load();
		showToast(`Removed ${i.name}`, async () => {
			await api.post('/api/grocery', { text: `${i.name} ${i.quantity}`.trim(), category: i.category });
			await load();
		});
	}
</script>

<svelte:head><title>Grocery</title></svelte:head>

<main class="page">
	<header class="page-head">
		<div>
			<h1 class="page-title">Grocery</h1>
			<p class="page-sub">{toBuy.length === 0 ? 'The list is empty.' : plural(toBuy.length, 'thing to buy', 'things to buy')}</p>
		</div>
		<span class="live-note" title="Changes show on both phones within a few seconds">Live</span>
	</header>

	<form class="add-bar" onsubmit={add}>
		<label class="sr-only" for="g-add">Add an item</label>
		<input id="g-add" class="input" bind:value={input} placeholder="Add, e.g. 2 x milk" autocomplete="off" maxlength="100" />
		<button class="btn btn-primary" type="submit" disabled={!input.trim()} aria-label="Add"><Icon name="plus" size={20} stroke={2.5} /></button>
	</form>
	{#if preview?.name}
		<p class="faint" style="margin:6px 2px 0">Adds <strong>{preview.name}</strong>{preview.quantity ? ` (${preview.quantity})` : ''} to {guessCategory(preview.name)}</p>
	{/if}

	{#if usuals.length > 0}
		<section aria-label="Usual items" style="margin-top:14px">
			<div class="faint" style="font-weight:700">Tap to add again</div>
			<div class="recent">
				{#each usuals as u (u.id)}
					<button class="chip" onclick={() => setChecked(u, false)}><Icon name="plus" size={14} stroke={2.5} />{u.name}</button>
				{/each}
			</div>
		</section>
	{/if}

	{#each GROCERY_CATEGORIES as cat (cat)}
		{@const list = toBuy.filter((i) => i.category === cat)}
		{#if list.length > 0}
			<section class="g-cat" aria-label={cat}>
				<h3>{cat}</h3>
				<ul class="stack" style="gap:0">
					{#each list as i (i.id)}
						{@const by = memberById(session.members, i.addedById)}
						<li class="g-item" class:flash={fresh(i)}>
							<button class="check" aria-label="Tick off {i.name}" onclick={() => setChecked(i, true)}><span></span></button>
							<button class="task-main" onclick={() => (editId = i.id)}>
								<span class="task-title">{i.name}</span>{#if i.quantity}<span class="qty">{i.quantity}</span>{/if}
								{#if by && by.id !== me}<span class="tag" style="{vars(by.colour)};margin-left:8px">{by.name}</span>{/if}
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/each}

	{#if trolley.length > 0}
		<section class="g-cat" aria-label="Ticked off">
			<div class="row-between">
				<h3>In the trolley</h3>
				<button class="btn btn-small" onclick={clear}>Clear ticked</button>
			</div>
			<ul class="stack" style="gap:0">
				{#each trolley as i (i.id)}
					<li class="g-item checked">
						<button class="check on" aria-label="Put {i.name} back on the list" onclick={() => setChecked(i, false)}><span><Icon name="check" size={16} stroke={3.2} /></span></button>
						<button class="task-main" onclick={() => (editId = i.id)}><span class="task-title">{i.name}</span>{#if i.quantity}<span class="qty">{i.quantity}</span>{/if}</button>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</main>

<Sheet open={edit !== null} title={edit?.name} onclose={() => (editId = null)}>
	{#if edit}
		<label class="field">
			<span>Aisle</span>
			<select value={edit.category} onchange={(e) => change(edit, { category: e.currentTarget.value })}>
				{#each GROCERY_CATEGORIES as c (c)}<option value={c}>{c}</option>{/each}
			</select>
		</label>
		<label class="toggle"><input type="checkbox" checked={edit.isUsual} onchange={(e) => change(edit, { isUsual: e.currentTarget.checked })} /> We buy this every week <span class="faint">stays in “Tap to add again”</span></label>
		<div class="sheet-actions">
			<button class="btn btn-danger" onclick={() => remove(edit)}><Icon name="trash" size={18} /> Remove</button>
			<button class="btn btn-primary" onclick={() => (editId = null)}>Done</button>
		</div>
	{/if}
</Sheet>
