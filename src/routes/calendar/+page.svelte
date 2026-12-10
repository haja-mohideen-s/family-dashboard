<script lang="ts">
	import { api } from '#lib/api.ts';
	import { clockNow, onChange, session } from '#lib/app.svelte.ts';
	import { compareEvents, eventCovers, type CalendarEvent } from '#lib/core/calendar.ts';
	import { addDays, addMonths, dayMonth, dayOfWeek, firstOfMonth, LONG_MONTH_NAMES, parts, ymd, daysInMonth } from '#lib/core/dates.ts';
	import { holidayOn, isHoliday, type SchoolPeriod } from '#lib/core/school.ts';
	import { eventColour, plural } from '#lib/fmt.ts';
	import type { CalendarView, SchoolInfo } from '#lib/types.ts';
	import DayBlock from '#lib/ui/DayBlock.svelte';
	import EventSheet from '#lib/ui/EventSheet.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import MemberChips from '#lib/ui/MemberChips.svelte';
	import { onMount } from 'svelte';

	const today = $derived(clockNow.today);
	let month = $state(false);
	let anchor = $state(clockNow.today);
	let picked = $state<string | null>(null);
	let filter = $state<number | null>(null);
	let view = $state<CalendarView | null>(null);
	let periods = $state<SchoolPeriod[]>([]);
	let openEvent = $state<CalendarEvent | null>(null);
	let adding = $state(false);

	const startOf = (d: string) => (month ? firstOfMonth(d) : d);
	const gridStart = $derived(addDays(anchor, -((dayOfWeek(anchor) + 6) % 7)));
	const gridEnd = $derived.by(() => {
		const [y, mo] = parts(anchor);
		const last = ymd(y, mo, daysInMonth(y, mo));
		return addDays(last, (7 - ((dayOfWeek(last) + 6) % 7) - 1) % 7);
	});
	const range = $derived(month ? { from: gridStart, to: addDays(gridEnd, 1) } : { from: anchor, to: addDays(anchor, 7) });

	async function load() {
		const r = range;
		view = await api.get<CalendarView>(`/api/calendar?from=${r.from}&to=${r.to}`);
	}
	onMount(() => {
		api.get<SchoolInfo>('/api/school').then((s) => (periods = s.periods));
		return onChange(['calendar', 'members', 'tasks', 'fees', 'trips'], load);
	});
	$effect(() => {
		void range;
		load();
	});

	const label = $derived.by(() => {
		if (month) {
			const [y, mo] = parts(anchor);
			return `${LONG_MONTH_NAMES[mo - 1]} ${y}`;
		}
		const end = addDays(anchor, 6);
		return anchor.slice(0, 7) === end.slice(0, 7) ? `${parts(anchor)[2]}–${dayMonth(end)}` : `${dayMonth(anchor)} – ${dayMonth(end)}`;
	});

	function on(d: string): CalendarEvent[] {
		return (view?.events ?? [])
			.filter((e) => eventCovers(e, d))
			.filter((e) => filter === null || e.memberIds.length === 0 || e.memberIds.includes(filter) || e.calendar === 'holidays')
			.sort(compareEvents);
	}
	const publicHoliday = (d: string) => (view?.events ?? []).find((e) => e.calendar === 'holidays' && eventCovers(e, d));
	const dayNote = (d: string) => publicHoliday(d)?.title ?? holidayOn(periods, d)?.name ?? null;

	function move(dir: number) {
		anchor = month ? addMonths(anchor, dir) : addDays(anchor, 7 * dir);
		picked = null;
	}
	function backToToday() {
		anchor = startOf(today);
		picked = month ? today : null;
	}
	function toggleView() {
		month = !month;
		anchor = month ? firstOfMonth(anchor) : anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor;
		picked = month ? (anchor.slice(0, 7) === today.slice(0, 7) ? today : anchor) : null;
	}
	const days = (from: string, to: string) => {
		const out: string[] = [];
		for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
		return out;
	};
</script>

<svelte:head><title>Calendar</title></svelte:head>

<main class="page">
	<header class="page-head">
		<div>
			<h1 class="page-title">Calendar</h1>
			<p class="page-sub">Family, school, payments and public holidays.</p>
		</div>
		<button class="icon-btn" aria-label={month ? 'Show week' : 'Show month'} onclick={toggleView}><Icon name={month ? 'list' : 'grid'} /></button>
	</header>

	<MemberChips members={session.members} bind:selected={filter} />

	<div class="cal-nav">
		<button class="icon-btn" aria-label="Earlier" onclick={() => move(-1)}><Icon name="left" /></button>
		<div class="label" aria-live="polite">{label}</div>
		<button class="icon-btn" aria-label="Later" onclick={() => move(1)}><Icon name="right" /></button>
	</div>
	{#if anchor !== startOf(today)}
		<div style="text-align:center"><button class="btn-text" onclick={backToToday}>Back to today</button></div>
	{/if}

	{#if view && !view.reachable}
		<div class="banner alert" style="margin-top:12px"><Icon name="alert" size={16} /> Can't reach Google Calendar. Try again in a minute.</div>
	{/if}

	{#if month}
		<div class="month" role="grid" aria-label={label}>
			{#each ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as d (d)}<div class="dow" role="columnheader">{d}</div>{/each}
			{#each days(gridStart, gridEnd) as d (d)}
				{@const evs = on(d)}
				<button
					class:out={d.slice(0, 7) !== anchor.slice(0, 7)}
					class:hol={isHoliday(periods, d) || !!publicHoliday(d)}
					class:today={d === today}
					aria-pressed={picked === d}
					aria-label="{dayMonth(d)}, {plural(evs.length, 'event', 'events')}"
					onclick={() => (picked = d)}
				>
					<span>{parts(d)[2]}</span>
					<span class="dots">{#each evs.slice(0, 4) as e, i (i)}<i style="--c:{eventColour(e, session.members)}"></i>{/each}</span>
				</button>
			{/each}
		</div>
		{#if picked}
			<DayBlock day={picked} {today} events={on(picked)} members={session.members} note={dayNote(picked)} onopen={(e) => (openEvent = e)} showEmpty />
		{/if}
	{:else}
		{#each days(anchor, addDays(anchor, 6)) as d (d)}
			<DayBlock day={d} {today} events={on(d)} members={session.members} note={dayNote(d)} onopen={(e) => (openEvent = e)} showEmpty />
		{/each}
	{/if}
</main>

<button class="fab" aria-label="New event" onclick={() => (adding = true)}><Icon name="plus" size={26} stroke={2.5} /></button>
<EventSheet
	open={adding || openEvent !== null}
	event={openEvent}
	defaultDate={picked ?? today}
	onclose={() => ((adding = false), (openEvent = null))}
	onsaved={load}
/>
