<script lang="ts">
	import { api } from '#lib/api.ts';
	import * as actions from '#lib/actions.ts';
	import { attempt, clockNow, onChange, session, showToast } from '#lib/app.svelte.ts';
	import { addDays, LONG_MONTH_NAMES, parts, shortDate } from '#lib/core/dates.ts';
	import { FREQUENCY_NAMES, METHOD_NAMES, money, type FeeFrequency, type PaymentMethod } from '#lib/core/fees.ts';
	import { memberById, vars } from '#lib/fmt.ts';
	import type { FeeBoard, FeeRow } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { onMount } from 'svelte';

	let board = $state<FeeBoard | null>(null);
	async function load() {
		board = await api.get<FeeBoard>('/api/fees');
	}
	onMount(() => {
		load();
		return onChange(['fees', 'members'], load);
	});

	const today = $derived(clockNow.today);
	const active = $derived((board?.fees ?? []).filter((f) => !f.isArchived && f.currentDue).sort((a, b) => (a.currentDue! < b.currentDue! ? -1 : 1)));
	const groups = $derived([
		{ title: 'Needs you', fees: active.filter((f) => f.state === 'overdue' || f.state === 'awaiting') },
		{ title: 'Due in the next 7 days', fees: active.filter((f) => f.state === 'duesoon') },
		{ title: 'Later', fees: active.filter((f) => f.state === 'upcoming') }
	]);
	const recent = $derived((board?.payments ?? []).filter((p) => p.paidOn > addDays(today, -45)).sort((a, b) => (a.paidOn < b.paidOn ? 1 : -1)));
	const closed = $derived((board?.fees ?? []).filter((f) => !f.isArchived && !f.currentDue));
	const children = $derived(session.members.filter((m) => m.role === 'child'));
	const pctPaid = $derived(board && board.totals.monthCents > 0 ? Math.round((board.totals.monthPaidCents / board.totals.monthCents) * 100) : 0);

	function line(f: FeeRow): string {
		const due = f.currentDue!;
		const when = due === today ? 'today' : due === addDays(today, 1) ? 'tomorrow' : shortDate(due);
		const how = `${FREQUENCY_NAMES[f.frequency]}, ${METHOD_NAMES[f.method]}${f.isAutoDebit ? ' auto-debit' : ''}`;
		if (f.state === 'awaiting') return `Auto-debit was due ${when}. Did it go through?`;
		if (f.state === 'overdue') return `Overdue since ${when} · ${how}`;
		return `Due ${when} · ${how}`;
	}

	interface Draft {
		id: number | null;
		payee: string;
		purpose: string;
		amount: string;
		frequency: FeeFrequency;
		dueDay: number;
		dueDate: string;
		method: PaymentMethod;
		childTagId: string;
		isAutoDebit: boolean;
		notes: string;
	}
	let draft = $state<Draft | null>(null);
	let error = $state<string | null>(null);

	function newFee() {
		error = null;
		draft = { id: null, payee: '', purpose: '', amount: '', frequency: 'monthly', dueDay: 1, dueDate: today, method: 'paynow', childTagId: '', isAutoDebit: false, notes: '' };
	}
	function edit(f: FeeRow) {
		error = null;
		draft = {
			id: f.id,
			payee: f.payee,
			purpose: f.purpose,
			amount: (f.amountCents / 100).toFixed(2),
			frequency: f.frequency,
			dueDay: f.dueDay ?? 1,
			dueDate: f.dueDate ?? today,
			method: f.method,
			childTagId: f.childTagId ? String(f.childTagId) : '',
			isAutoDebit: f.isAutoDebit,
			notes: f.notes ?? ''
		};
	}
	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!draft) return;
		error = null;
		const d = draft;
		const body = { ...d, childTagId: d.childTagId ? Number(d.childTagId) : null, notes: d.notes || null };
		try {
			if (d.id === null) await api.post('/api/fees', body);
			else await api.put(`/api/fees/${d.id}`, body);
			showToast(d.id === null ? 'Fee added to the Payments calendar' : 'Fee saved');
			draft = null;
			await load();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save.';
		}
	}
	async function notYet(f: FeeRow) {
		await attempt(() => api.post(`/api/fees/${f.id}/not-yet`), "We'll ask again tomorrow");
		await load();
	}
	async function archive(f: { id: number | null; payee: string }) {
		if (f.id === null) return;
		await attempt(() => api.post(`/api/fees/${f.id}/archive`), `${f.payee} hidden`);
		draft = null;
		await load();
	}
	const feeName = (id: number) => board?.fees.find((f) => f.id === id)?.payee ?? 'Fee';
</script>

<svelte:head><title>Fees</title></svelte:head>

<main class="page">
	<a class="back" href="/more"><Icon name="left" size={18} /> More</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Fees</h1>
			<p class="page-sub">Dates are on the Payments calendar. No account numbers are kept here.</p>
		</div>
	</header>

	{#if board}
		<div class="totals">
			<div class="total dark">
				<div class="k">{LONG_MONTH_NAMES[parts(today)[1] - 1]} total</div>
				<div class="v tnum">{money(board.totals.monthCents)}</div>
				<div class="k" style="margin-top:4px">{money(board.totals.monthPaidCents)} paid so far</div>
				<div class="progress ink" style="background:#33414F"><span style="background:#FFF;width:{pctPaid}%"></span></div>
			</div>
			<div class="total">
				<div class="k">Next 30 days</div>
				<div class="v tnum">{money(board.totals.next30Cents)}</div>
				<div class="k" style="margin-top:4px">still to pay</div>
			</div>
		</div>

		{#each groups as g (g.title)}
			{#if g.fees.length > 0}
				<section class="section">
					<h2 class="h2" style="margin-bottom:8px">{g.title}</h2>
					<ul class="stack">
						{#each g.fees as f (f.id)}
							{@const child = memberById(session.members, f.childTagId)}
							<li class="fee" class:overdue={f.state === 'overdue'} class:awaiting={f.state === 'awaiting'}>
								<button class="task-main" style="padding:0" onclick={() => edit(f)}>
									<strong>{f.payee}</strong>
									{#if child}<span class="tag" style="{vars(child.colour)};margin-left:6px">{child.name}</span>{/if}
									<div class="muted" style="font-size:13px">{line(f)}</div>
								</button>
								<div style="text-align:right">
									<div class="amt tnum">{money(f.amountCents)}</div>
									{#if f.state === 'awaiting'}
										<div class="btn-row" style="justify-content:flex-end;margin-top:6px">
											<button class="btn btn-small" onclick={() => notYet(f)}>Not yet</button>
											<button class="btn btn-small btn-primary" onclick={() => actions.payFee(f, load)}>Yes</button>
										</div>
									{:else if !f.isAutoDebit || f.state === 'overdue'}
										<button class="btn btn-small btn-primary" style="margin-top:6px" onclick={() => actions.payFee(f, load)}>Mark paid</button>
									{/if}
								</div>
							</li>
						{/each}
					</ul>
				</section>
			{/if}
		{/each}

		{#if active.length === 0}<div class="empty" style="margin-top:16px">No fees to pay. Add one with the + button.</div>{/if}

		{#if recent.length > 0}
			<section class="section">
				<h2 class="h2" style="margin-bottom:8px">Paid recently</h2>
				<ul class="stack">
					{#each recent as p (p.id)}
						{@const by = memberById(session.members, p.confirmedById)}
						<li class="fee paid">
							<div style="flex:1;min-width:0">
								<strong>{feeName(p.feeId)}</strong>
								<div class="muted" style="font-size:13px">Paid {shortDate(p.paidOn)}{by ? ` by ${by.name}` : ''} · for {shortDate(p.cycleDue)}</div>
							</div>
							<div class="amt tnum">{money(p.amountCents)}</div>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if closed.length > 0}
			<section class="section">
				<h2 class="h2" style="margin-bottom:8px">Done</h2>
				<ul class="stack">
					{#each closed as f (f.id)}
						<li class="fee paid">
							<div style="flex:1"><strong>{f.payee}</strong><div class="muted" style="font-size:13px">{f.purpose}{f.lastPaidDate ? ` · paid ${shortDate(f.lastPaidDate)}` : ''}</div></div>
							<button class="btn btn-small" onclick={() => archive(f)}>Hide</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{:else}
		<div class="spinner-page" aria-label="Loading"></div>
	{/if}
</main>

<button class="fab" aria-label="New fee" onclick={newFee}><Icon name="plus" size={26} stroke={2.5} /></button>

<Sheet open={draft !== null} title={draft?.id === null ? 'New fee' : 'Edit fee'} onclose={() => (draft = null)}>
	{#if draft}
		<form onsubmit={save}>
			<label class="field"><span>Paid to</span><input bind:value={draft.payee} placeholder="e.g. Piano school" maxlength="80" /></label>
			<label class="field"><span>What for</span><input bind:value={draft.purpose} placeholder="e.g. Zara's lessons" maxlength="120" /></label>
			<div class="two">
				<label class="field"><span>Amount (S$)</span><input type="number" step="0.01" min="0" inputmode="decimal" bind:value={draft.amount} /></label>
				<label class="field"
					><span>How often</span>
					<select bind:value={draft.frequency}>
						{#each Object.entries(FREQUENCY_NAMES) as [k, v] (k)}<option value={k}>{v}</option>{/each}
					</select></label
				>
			</div>
			{#if draft.frequency === 'monthly'}
				<label class="field"
					><span>Day of the month</span><input type="number" min="1" max="31" bind:value={draft.dueDay} />
					<span class="hint">29, 30 or 31 falls on the last day of shorter months.</span></label
				>
			{:else if draft.frequency === 'termly'}
				<p class="faint" style="margin-top:12px">Due on the first day of each school term (from the school calendar).</p>
			{:else}
				<label class="field"><span>Due date</span><input type="date" bind:value={draft.dueDate} /></label>
			{/if}
			<div class="two">
				<label class="field"
					><span>Paid by</span>
					<select bind:value={draft.method}>
						{#each Object.entries(METHOD_NAMES) as [k, v] (k)}<option value={k}>{v}</option>{/each}
					</select></label
				>
				<label class="field"
					><span>For a child</span>
					<select bind:value={draft.childTagId}>
						<option value="">No one</option>
						{#each children as c (c.id)}<option value={String(c.id)}>{c.name}</option>{/each}
					</select></label
				>
			</div>
			<label class="toggle"><input type="checkbox" bind:checked={draft.isAutoDebit} /> Auto-debit <span class="faint">we ask “did it go through?” on the day</span></label>
			<label class="field"><span>Notes</span><textarea bind:value={draft.notes} maxlength="500" placeholder="No account or card numbers"></textarea></label>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				{#if draft.id !== null}<button type="button" class="btn btn-danger" style="flex:0 0 auto" onclick={() => draft && archive(draft)}>Stop</button>{/if}
				<button type="button" class="btn" onclick={() => (draft = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary">Save</button>
			</div>
		</form>
	{/if}
</Sheet>
