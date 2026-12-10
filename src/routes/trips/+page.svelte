<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '#lib/api.ts';
	import { clockNow, onChange, session } from '#lib/app.svelte.ts';
	import { daysUntil, shortDate } from '#lib/core/dates.ts';
	import { money } from '#lib/core/fees.ts';
	import type { SchoolPeriod } from '#lib/core/school.ts';
	import { groupTrips, TRIP_STATUS_NAMES, type Trip } from '#lib/core/trips.ts';
	import { initial } from '#lib/core/members.ts';
	import type { SchoolInfo, TripSummary } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import TripForm, { type TripDraft } from '#lib/ui/TripForm.svelte';
	import { onMount } from 'svelte';

	let trips = $state<TripSummary[] | null>(null);
	async function load() {
		trips = await api.get<TripSummary[]>('/api/trips');
	}
	onMount(() => {
		load();
		return onChange(['trips', 'members'], load);
	});

	const today = $derived(clockNow.today);
	const grouped = $derived(groupTrips(trips ?? [], today));
	const dates = (t: Trip) => (t.start ? (t.end ? `${shortDate(t.start)} to ${shortDate(t.end)}` : shortDate(t.start)) : 'Dates not set');

	let draft = $state<TripDraft | null>(null);
	let periods = $state<SchoolPeriod[]>([]);
	let error = $state<string | null>(null);
	let busy = $state(false);

	async function newTrip() {
		error = null;
		periods = (await api.get<SchoolInfo>('/api/school')).periods;
		draft = { name: '', destination: '', status: 'planning', start: null, end: null, budget: '', travellerIds: session.members.map((m) => m.id) };
	}
	async function create() {
		if (!draft) return;
		error = null;
		busy = true;
		try {
			const r = await api.post<{ id: number }>('/api/trips', { ...draft, budget: draft.budget || null });
			draft = null;
			goto(`/trips/${r.id}`);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not save.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Trips</title></svelte:head>

<main class="page">
	<a class="back" href="/more"><Icon name="left" size={18} /> More</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Trips</h1>
			<p class="page-sub">Booked trips go on the Family calendar.</p>
		</div>
	</header>

	{#if trips && trips.length === 0}<div class="empty" style="margin-top:16px">No trips yet. Add a plan or an idea with the + button.</div>{/if}

	{#if grouped.upcoming.length > 0}
		<section class="section">
			<h2 class="h2" style="margin-bottom:8px">Coming up</h2>
			<div class="stack" style="gap:10px">
				{#each grouped.upcoming as t (t.id)}
					{@const days = t.start ? daysUntil(today, t.start) : 0}
					<a class="trip-card" href="/trips/{t.id}">
						<div class="row-between" style="align-items:flex-start">
							<div>
								<div class="h3" style="font-size:20px">{t.name}</div>
								<div class="muted" style="font-size:13px">{t.destination} · {dates(t)}</div>
							</div>
							<div style="text-align:right">
								{#if days > 0}<div class="count tnum">{days}</div>
									<div style="font-weight:700;font-size:13px">{days === 1 ? 'day' : 'days'} to go</div>
								{:else}<div class="pill blue">Away now</div>{/if}
							</div>
						</div>
						<div style="display:flex;gap:4px;margin-top:10px">
							{#each session.members.filter((m) => t.travellerIds.includes(m.id)) as m (m.id)}<span class="avatar" style="--c:{m.colour}">{initial(m.name)}</span>{/each}
						</div>
						{#if t.budgetCents}
							<div class="faint" style="margin-top:8px">{money(t.bookedCents)} booked of {money(t.budgetCents)}</div>
							<div class="progress ink"><span style="width:{Math.min(100, Math.round((t.bookedCents / t.budgetCents) * 100))}%"></span></div>
						{/if}
					</a>
				{/each}
			</div>
		</section>
	{/if}

	{#if grouped.ideas.length > 0}
		<section class="section">
			<h2 class="h2" style="margin-bottom:8px">Ideas and plans</h2>
			<div class="stack" style="gap:8px">
				{#each grouped.ideas as t (t.id)}
					<a class="trip-card idea" href="/trips/{t.id}">
						<div class="row-between"><div class="h3">{t.name}</div><span class="pill">{TRIP_STATUS_NAMES[t.status]}</span></div>
						<div class="muted" style="font-size:13px">{t.destination}{t.start ? ` · ${dates(t)}` : ''}</div>
					</a>
				{/each}
			</div>
		</section>
	{/if}

	{#if grouped.past.length > 0}
		<section class="section">
			<h2 class="h2" style="margin-bottom:8px">Past trips</h2>
			<ul class="menu" style="margin-top:0">
				{#each grouped.past as t (t.id)}<li><a href="/trips/{t.id}"><span><strong>{t.name}</strong><small>{dates(t)}</small></span></a></li>{/each}
			</ul>
		</section>
	{/if}
</main>

<button class="fab" aria-label="New trip" onclick={newTrip}><Icon name="plus" size={26} stroke={2.5} /></button>

<Sheet open={draft !== null} title="New trip" onclose={() => (draft = null)}>
	{#if draft}
		<TripForm bind:draft {today} {periods} />
		<p class="faint" style="margin-top:10px">We'll copy the packing list and add the usual pre-trip tasks.</p>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<div class="sheet-actions">
			<button class="btn" onclick={() => (draft = null)}>Cancel</button>
			<button class="btn btn-primary" onclick={create} disabled={busy}>Create trip</button>
		</div>
	{/if}
</Sheet>
