<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError } from '#lib/api.ts';
	import { toggleTask } from '#lib/actions.ts';
	import { attempt, clockNow, onChange, session, showToast } from '#lib/app.svelte.ts';
	import { daysUntil, shortDate } from '#lib/core/dates.ts';
	import { money } from '#lib/core/fees.ts';
	import { initial } from '#lib/core/members.ts';
	import type { SchoolPeriod } from '#lib/core/school.ts';
	import { orderTasks, type Task } from '#lib/core/tasks.ts';
	import { nights, TRIP_STATUS_NAMES, type Booking, type PackingItem } from '#lib/core/trips.ts';
	import { plural } from '#lib/fmt.ts';
	import type { SchoolInfo, TripDetail } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import TaskRow from '#lib/ui/TaskRow.svelte';
	import TaskSheet from '#lib/ui/TaskSheet.svelte';
	import TripForm, { type TripDraft } from '#lib/ui/TripForm.svelte';
	import { onMount } from 'svelte';

	const id = $derived(Number(page.params.id));
	let detail = $state<TripDetail | null>(null);
	let missing = $state(false);
	let tab = $state(0);

	async function load() {
		try {
			detail = await api.get<TripDetail>(`/api/trips/${id}`);
		} catch (e) {
			if (e instanceof ApiError && e.status === 404) missing = true;
			else throw e;
		}
	}
	onMount(() => {
		load();
		return onChange(['trips', 'tasks', 'members'], load);
	});

	const today = $derived(clockNow.today);
	const t = $derived(detail?.trip);
	const tasks = $derived(detail ? [...orderTasks(detail.tasks.filter((x) => !x.doneAt), clockNow.iso), ...detail.tasks.filter((x) => x.doneAt)] : []);
	const bookings = $derived(detail ? [...detail.bookings].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999')) : []);
	const packing = $derived(detail ? [...detail.packing].sort((a, b) => Number(a.isPacked) - Number(b.isPacked) || a.sortOrder - b.sortOrder) : []);
	const toGo = $derived(t?.start ? daysUntil(today, t.start) : 0);

	// Tasks
	let addingTask = $state(false);
	let editTask = $state<Task | null>(null);

	// Bookings
	const blank = () => ({ type: 'Flights', provider: '', date: '', cost: '', note: '' });
	let booking = $state(blank());
	async function addBooking(e: SubmitEvent) {
		e.preventDefault();
		if (!booking.provider.trim()) return showToast('Who is the booking with?');
		const ok = await attempt(() => api.post(`/api/trips/${id}/bookings`, { ...booking, date: booking.date || null, cost: booking.cost || null }), 'Booking added');
		if (ok) booking = blank();
		await load();
	}
	async function removeBooking(b: Booking) {
		await attempt(() => api.del(`/api/bookings/${b.id}`));
		await load();
	}

	// Packing
	let newItem = $state('');
	async function pack(p: PackingItem) {
		await attempt(() => api.post(`/api/packing/${p.id}/toggle`));
		await load();
	}
	async function removeItem(p: PackingItem) {
		await attempt(() => api.del(`/api/packing/${p.id}`));
		await load();
	}
	async function addItem(e: SubmitEvent) {
		e.preventDefault();
		const name = newItem.trim();
		if (!name) return;
		newItem = '';
		await attempt(() => api.post(`/api/trips/${id}/packing`, { name }));
		await load();
	}

	// Edit trip
	let draft = $state<TripDraft | null>(null);
	let periods = $state<SchoolPeriod[]>([]);
	let error = $state<string | null>(null);
	async function startEdit() {
		if (!t) return;
		error = null;
		periods = (await api.get<SchoolInfo>('/api/school')).periods;
		draft = {
			name: t.name,
			destination: t.destination,
			status: t.status,
			start: t.start,
			end: t.end,
			budget: t.budgetCents === null ? '' : String(t.budgetCents / 100),
			travellerIds: [...t.travellerIds]
		};
	}
	async function save() {
		if (!draft) return;
		error = null;
		try {
			await api.put(`/api/trips/${id}`, { ...draft, budget: draft.budget || null });
			draft = null;
			showToast('Trip saved');
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not save.';
		}
	}
	async function remove() {
		if (!(await attempt(() => api.del(`/api/trips/${id}`), 'Trip deleted'))) return;
		draft = null;
		goto('/trips');
	}
	const n = $derived(t ? nights(t) : null);
</script>

<svelte:head><title>{t?.name ?? 'Trip'}</title></svelte:head>

<main class="page">
	<a class="back" href="/trips"><Icon name="left" size={18} /> Trips</a>
	{#if missing}
		<div class="empty">This trip was deleted.</div>
	{:else if t && detail}
		<header class="page-head">
			<div>
				<h1 class="page-title">{t.name}</h1>
				<p class="page-sub">
					{t.destination}{t.start ? ` · ${shortDate(t.start)}` : ''}{t.end ? ` to ${shortDate(t.end)}` : ''}{n !== null ? ` · ${plural(n, 'night', 'nights')}` : ''}
				</p>
			</div>
			<button class="icon-btn" aria-label="Edit trip" onclick={startEdit}><Icon name="settings" /></button>
		</header>
		<div class="grid-2" style="margin-top:16px">
			<div class="total dark">
				{#if toGo > 0}<div class="v tnum" style="font-size:34px">{toGo}</div>
					<div class="k">{toGo === 1 ? 'day' : 'days'} to go</div>
				{:else}<div class="v">{TRIP_STATUS_NAMES[t.status]}</div>
					<div class="k">{t.start ? '' : 'No dates yet'}</div>{/if}
			</div>
			<div class="total">
				<div class="k">Booked</div>
				<div class="v tnum" style="font-size:20px">{money(detail.bookedCents)}</div>
				{#if t.budgetCents !== null}<div class="k">of {money(t.budgetCents)} budget</div>{/if}
			</div>
		</div>
		<div style="display:flex;gap:4px;margin-top:10px;align-items:center">
			{#each session.members.filter((m) => t.travellerIds.includes(m.id)) as m (m.id)}<span class="avatar" style="--c:{m.colour}" title={m.name}>{initial(m.name)}</span>{/each}
		</div>

		<div class="tabs" role="tablist" style="margin-top:18px">
			<button role="tab" aria-selected={tab === 0} onclick={() => (tab = 0)}>To do<span class="count">{detail.tasks.filter((x) => !x.doneAt).length}</span></button>
			<button role="tab" aria-selected={tab === 1} onclick={() => (tab = 1)}>Bookings<span class="count">{detail.bookings.length}</span></button>
			<button role="tab" aria-selected={tab === 2} onclick={() => (tab = 2)}
				>Packing<span class="count">{detail.packing.filter((p) => p.isPacked).length}/{detail.packing.length}</span></button
			>
		</div>

		{#if tab === 0}
			<section style="margin-top:12px">
				{#if tasks.length === 0}<div class="empty">No pre-trip tasks.</div>{/if}
				<ul class="stack">
					{#each tasks as task (task.id)}
						<TaskRow {task} members={session.members} ontoggle={(x) => toggleTask(x, load)} onopen={(x) => (editTask = x)} />
					{/each}
				</ul>
				<button class="btn btn-small" style="margin-top:10px" onclick={() => (addingTask = true)}><Icon name="plus" size={14} /> Add a task</button>
			</section>
		{:else if tab === 1}
			<section style="margin-top:12px">
				{#if bookings.length === 0}<div class="empty">No bookings yet.</div>{/if}
				<ul class="stack">
					{#each bookings as bk (bk.id)}
						<li class="fee">
							<div style="flex:1;min-width:0">
								<strong>{bk.type}</strong> · {bk.provider}
								<div class="muted" style="font-size:13px">{bk.date ? shortDate(bk.date) : ''}{bk.note ? ` · ${bk.note}` : ''}</div>
							</div>
							{#if bk.costCents !== null}<div class="amt tnum">{money(bk.costCents)}</div>{/if}
							<button class="icon-btn" style="width:36px;height:36px" aria-label="Remove booking" onclick={() => removeBooking(bk)}><Icon name="close" size={14} /></button>
						</li>
					{/each}
				</ul>
				<form class="list-card" style="margin-top:12px" onsubmit={addBooking}>
					<div class="h3">Add a booking</div>
					<div class="two">
						<label class="field"
							><span>Type</span>
							<select bind:value={booking.type}>
								{#each ['Flights', 'Hotel', 'Car', 'Train', 'Activity', 'Insurance', 'Other'] as o (o)}<option>{o}</option>{/each}
							</select></label
						>
						<label class="field"><span>With</span><input bind:value={booking.provider} maxlength="80" placeholder="e.g. Scoot" /></label>
					</div>
					<div class="two">
						<label class="field"><span>Date</span><input type="date" bind:value={booking.date} /></label>
						<label class="field"><span>Cost (S$)</span><input type="number" min="0" step="0.01" bind:value={booking.cost} /></label>
					</div>
					<label class="field"><span>Note <span class="hint">times, seats; no booking card numbers</span></span><input bind:value={booking.note} maxlength="300" /></label>
					<button class="btn btn-primary btn-small" style="margin-top:10px" type="submit">Add booking</button>
				</form>
			</section>
		{:else}
			<section style="margin-top:12px">
				<ul class="stack" style="gap:0">
					{#each packing as p (p.id)}
						<li class="g-item" class:checked={p.isPacked}>
							<button class="check" class:on={p.isPacked} aria-label="{p.isPacked ? 'Unpack' : 'Pack'} {p.name}" onclick={() => pack(p)}
								><span>{#if p.isPacked}<Icon name="check" size={16} stroke={3.2} />{/if}</span></button
							>
							<span class="task-main"><span class="task-title">{p.name}</span></span>
							<button class="icon-btn" style="width:36px;height:36px;border:0" aria-label="Remove {p.name}" onclick={() => removeItem(p)}><Icon name="close" size={14} /></button>
						</li>
					{/each}
				</ul>
				<form class="add-bar" onsubmit={addItem}>
					<input class="input" bind:value={newItem} placeholder="Add to packing list" maxlength="80" aria-label="Add to packing list" />
					<button class="btn btn-primary" type="submit" aria-label="Add"><Icon name="plus" size={20} /></button>
				</form>
			</section>
		{/if}
	{:else}
		<div class="spinner-page" aria-label="Loading"></div>
	{/if}
</main>

{#if t}
	<TaskSheet open={addingTask || editTask !== null} task={editTask} tripId={t.id} onclose={() => ((addingTask = false), (editTask = null))} onsaved={load} />
	<Sheet open={draft !== null} title="Edit trip" onclose={() => (draft = null)}>
		{#if draft}
			<TripForm bind:draft {today} {periods} />
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				<button class="btn btn-danger" style="flex:0 0 auto" onclick={remove}><Icon name="trash" size={18} /><span class="sr-only">Delete trip</span></button>
				<button class="btn" onclick={() => (draft = null)}>Cancel</button>
				<button class="btn btn-primary" onclick={save}>Save</button>
			</div>
		{/if}
	</Sheet>
{/if}
