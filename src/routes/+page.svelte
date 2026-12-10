<script lang="ts">
	import { api } from '#lib/api.ts';
	import { toggleTask, payFee } from '#lib/actions.ts';
	import { clockNow, onChange } from '#lib/app.svelte.ts';
	import type { CalendarEvent } from '#lib/core/calendar.ts';
	import { daysUntil, LONG_DAY_NAMES, LONG_MONTH_NAMES, dayOfWeek, parts, shortDate } from '#lib/core/dates.ts';
	import { METHOD_NAMES, money } from '#lib/core/fees.ts';
	import { dueDate, type Task } from '#lib/core/tasks.ts';
	import { plural, timeOf, who } from '#lib/fmt.ts';
	import type { FeeRow, Home } from '#lib/types.ts';
	import EventSheet from '#lib/ui/EventSheet.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import MemberChips from '#lib/ui/MemberChips.svelte';
	import QuickAdd from '#lib/ui/QuickAdd.svelte';
	import TaskRow from '#lib/ui/TaskRow.svelte';
	import TaskSheet from '#lib/ui/TaskSheet.svelte';
	import TodayLine from '#lib/ui/TodayLine.svelte';
	import { onMount } from 'svelte';

	let m = $state<Home | null>(null);
	let filter = $state<number | null>(null);
	let openTask = $state<Task | null>(null);
	let openEvent = $state<CalendarEvent | null>(null);
	let goalProgress = $state<number | null>(null);

	async function load() {
		m = await api.get<Home>('/api/home');
	}
	onMount(() => {
		load();
		return onChange(['tasks', 'fees', 'goals', 'trips', 'calendar', 'members'], load);
	});

	const byFilter = (e: CalendarEvent) => filter === null || e.memberIds.length === 0 || e.memberIds.includes(filter);
	const taskFilter = (t: Task) => filter === null || t.assigneeId === filter || t.childTagId === filter;

	const heading = $derived.by(() => {
		if (!m) return ['', ''];
		const [, mo, d] = parts(m.today);
		return [LONG_DAY_NAMES[dayOfWeek(m.today)], `${d} ${LONG_MONTH_NAMES[mo - 1]}`];
	});

	function feeLine(f: FeeRow, today: string) {
		const d = f.currentDue;
		const when = d ? (d === today ? 'today' : d < today ? `was due ${shortDate(d)}` : shortDate(d)) : '';
		if (f.state === 'awaiting') return `Auto-debit ${when}. Did it go through?`;
		if (f.state === 'overdue') return `${METHOD_NAMES[f.method]}, overdue, ${when}`;
		return `${METHOD_NAMES[f.method]}, ${when}`;
	}

	// The milestone card's bar shows the whole goal's progress.
	$effect(() => {
		const id = m?.nextStep?.goal.id;
		if (!id) return;
		api.get<{ id: number; milestones: { isDone: boolean }[] }[]>('/api/goals').then((gs) => {
			const g = gs.find((x) => x.id === id);
			goalProgress = g && g.milestones.length ? g.milestones.filter((x) => x.isDone).length / g.milestones.length : null;
		});
	});
</script>

<svelte:head><title>Family</title></svelte:head>

{#if m}
	<main class="page">
		<header class="page-head">
			<div>
				<h1 class="page-title">{heading[0]}<br />{heading[1]}</h1>
				{#if m.schoolLine}<p class="page-sub">{m.schoolLine}</p>{/if}
			</div>
			<a class="icon-btn" href="/wall" aria-label="Open wall mode"><Icon name="wall" /></a>
		</header>

		<MemberChips members={m.members} bind:selected={filter} />

		{#if !m.calendarReachable}
			<div class="banner alert" style="margin-top:14px">
				<Icon name="alert" size={16} />
				Can't reach Google Calendar. {m.staleSince ? `Showing what we had at ${timeOf(m.staleSince)}.` : 'Lists still work.'}
			</div>
		{/if}

		<section aria-label="Today's line" style="margin-top:18px">
			{#each m.allDay.filter(byFilter) as e (e.id)}
				<button class="banner task-main {e.calendar === 'payments' ? 'alert' : 'holiday'}" style="width:100%;margin-bottom:6px;padding:10px 12px" onclick={() => (openEvent = e)}>
					<Icon name={e.calendar === 'school' ? 'school' : 'calendar'} size={16} />
					All day: {e.title}
					{e.memberIds.length === 0 || e.calendar === 'holidays' ? '' : `(${who(e, m.members)})`}
				</button>
			{/each}
			<TodayLine events={m.timed.filter(byFilter)} members={m.members} onopen={(e) => (openEvent = e)} />
		</section>

		<section class="section" aria-labelledby="h-need">
			<div class="section-head">
				<h2 id="h-need" class="h2">Due today and overdue</h2>
				<a href="/tasks" style="font-size:14px;font-weight:600">All tasks</a>
			</div>
			{#if m.dueTasks.filter(taskFilter).length === 0}
				<div class="empty">Nothing due today. Nice.</div>
			{:else}
				<ul class="stack">
					{#each m.dueTasks.filter(taskFilter) as t (t.id)}
						<TaskRow task={t} members={m.members} ontoggle={(t) => toggleTask(t, load)} onopen={(x) => (openTask = x)} />
					{/each}
				</ul>
			{/if}
		</section>

		{#if m.deadlines.length > 0}
			<section class="section" aria-labelledby="h-dl">
				<h2 id="h-dl" class="h2" style="margin-bottom:8px">Next deadlines</h2>
				<div class="grid-3">
					{#each m.deadlines as d (d.id)}
						{@const day = dueDate(d) ?? m.today}
						{@const days = daysUntil(m.today, day)}
						<a class="tile" href="/tasks?tab=important#task-{d.id}">
							<span class="big tnum">{days <= 0 ? '!' : days}</span>
							<span class="small">{days === 0 ? 'today' : days < 0 ? 'overdue' : days === 1 ? 'day' : 'days'}, {shortDate(day)}</span>
							<span class="label">{d.title}</span>
						</a>
					{/each}
				</div>
			</section>
		{/if}

		{#if m.fees.length > 0}
			<section class="section" aria-labelledby="h-fees">
				<div class="section-head">
					<h2 id="h-fees" class="h2">Fees this week</h2>
					<a href="/fees" style="font-size:14px;font-weight:600">All fees</a>
				</div>
				<ul class="stack">
					{#each m.fees as f (f.id)}
						<li class="card" style="display:flex;align-items:center;gap:12px">
							<div style="flex:1;min-width:0">
								<div style="font-weight:700">{f.payee}</div>
								<div class="muted" style="font-size:13px">{feeLine(f, m.today)}</div>
							</div>
							<div style="text-align:right">
								<div class="tnum" style="font-weight:800;white-space:nowrap">{money(f.amountCents)}</div>
								<button class="btn btn-primary btn-small" style="margin-top:4px" onclick={() => payFee(f, load)}>{f.state === 'awaiting' ? 'It went through' : 'Mark paid'}</button>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if m.nextStep || m.nextTrip}
			<section class="section grid-2" aria-label="Goals and trips">
				{#if m.nextStep}
					{@const s = m.nextStep}
					<a class="card-link green" href="/goals">
						<div class="kicker">Next milestone{s.milestone.targetDate ? `, ${shortDate(s.milestone.targetDate)}` : ''}</div>
						<div style="font-weight:700;margin-top:4px;line-height:1.25">{s.milestone.title}</div>
						<div class="muted" style="font-size:12px;margin-top:2px">{s.goal.title}</div>
						<div class="progress"><span style="width:{Math.round((goalProgress ?? 0) * 100)}%"></span></div>
					</a>
				{/if}
				{#if m.nextTrip?.start}
					{@const trip = m.nextTrip}
					{@const days = daysUntil(m.today, trip.start!)}
					<a class="card-link blue" href="/trips/{trip.id}">
						<div class="kicker">{trip.name}, {shortDate(trip.start!)}</div>
						<div style="display:flex;align-items:baseline;gap:6px;margin-top:2px">
							{#if days > 0}
								<span class="tnum" style="font-size:30px;font-weight:800;line-height:1">{days}</span><span style="font-weight:700">{days === 1 ? 'day' : 'days'} to go</span>
							{:else}
								<span style="font-size:22px;font-weight:800">On the trip</span>
							{/if}
						</div>
						<div class="muted" style="font-size:13px;margin-top:6px">{trip.openTasks === 0 ? 'All pre-trip tasks done' : plural(trip.openTasks, 'pre-trip task open', 'pre-trip tasks open')}</div>
					</a>
				{/if}
			</section>
		{/if}
	</main>

	<QuickAdd onsaved={load} />
	<TaskSheet open={openTask !== null} task={openTask} onclose={() => (openTask = null)} onsaved={load} />
	<EventSheet open={openEvent !== null} event={openEvent} defaultDate={clockNow.today} onclose={() => (openEvent = null)} onsaved={load} />
{:else}
	<div class="spinner-page" aria-busy="true">Loading…</div>
{/if}
