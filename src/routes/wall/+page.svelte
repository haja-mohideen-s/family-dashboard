<script lang="ts">
	// Kitchen tablet: read-only, refreshes itself every 5 minutes and on changes, night colours 10 pm to 6 am.
	import { api } from '#lib/api.ts';
	import { clockNow, onChange, session } from '#lib/app.svelte.ts';
	import { daysUntil, LONG_DAY_NAMES, LONG_MONTH_NAMES, dayOfWeek, parts, shortDate, utcToSgTime } from '#lib/core/dates.ts';
	import { isOverdue, dueDate } from '#lib/core/tasks.ts';
	import { METHOD_NAMES, money } from '#lib/core/fees.ts';
	import { eventColour, memberById, night as nightColour, timeOf, who } from '#lib/fmt.ts';
	import type { Home } from '#lib/types.ts';
	import { onMount } from 'svelte';

	let m = $state<Home | null>(null);
	let loadedAt = $state('');

	async function load() {
		m = await api.get<Home>('/api/home');
		loadedAt = clockNow.iso;
	}
	onMount(() => {
		load();
		const t = setInterval(load, 5 * 60_000);
		const off = onChange(['tasks', 'fees', 'goals', 'trips', 'calendar', 'members'], load);
		return () => (clearInterval(t), off());
	});

	const hour = $derived(Number(clockNow.time.slice(0, 2)));
	const isNight = $derived(hour >= 22 || hour < 6);

	/** The line runs 6 am to 10 pm. */
	function pos(iso: string) {
		const [h, mi] = utcToSgTime(iso).split(':').map(Number);
		return Math.min(100, Math.max(0, ((h + mi / 60 - 6) / 16) * 100));
	}
	const pct = (n: number) => `${n.toFixed(3)}%`;

	const longDate = (d: string) => {
		const [, mo, day] = parts(d);
		return `${LONG_DAY_NAMES[dayOfWeek(d)]} ${day} ${LONG_MONTH_NAMES[mo - 1]}`;
	};

	const sub = $derived.by(() => {
		if (!m) return '';
		const out: string[] = [];
		if (m.schoolLine) out.push(m.schoolLine.replace(/\.$/, '') + '.');
		const evening = [...m.timed].reverse().find((e) => e.memberIds.length === 0 && Number(utcToSgTime(e.start).slice(0, 2)) >= 17);
		if (evening) out.push(`${evening.title} tonight.`);
		return out.join(' ');
	});

	const lower = (s: string) => (s.length > 1 && /[A-Z]/.test(s[0]) && !/[A-Z]/.test(s[1]) ? s[0].toLowerCase() + s.slice(1) : s);
	const bigClock = $derived(timeOf(clockNow.iso).replace(/ (am|pm)$/, ''));
</script>

<svelte:head><title>Wall · Family</title></svelte:head>

{#if m}
	<div class="wall" class:night={isNight}>
		<header class="wall-head">
			<div>
				<div class="wall-date">{longDate(m.today)}</div>
				<div class="wall-sub">{sub}</div>
			</div>
			<div class="wall-clock">{bigClock}</div>
		</header>

		<section class="wall-line" aria-label="Today's line">
			<span class="wall-track"></span>
			{#each m.timed as e, i (e.id ?? i)}
				{@const a = pos(e.start)}
				{@const b = i < m.timed.length - 1 ? pos(m.timed[i + 1].start) : pos(e.end)}
				{@const c = eventColour(e, m.members)}
				<span class="wall-seg" style="left:{pct(a)};width:{pct(Math.max(b - a, 0.6))};--c:{c};--cn:{nightColour(c)}"></span>
			{/each}
			{#each m.timed as e, i (e.id ?? i)}
				{@const c = eventColour(e, m.members)}
				<div class="wall-stop {i % 2 === 0 ? 'up' : 'down'}" class:shared={e.memberIds.length === 0} class:past={e.end <= clockNow.iso} style="left:{pct(pos(e.start))};--c:{c};--cn:{nightColour(c)}">
					<span class="dot"></span>
					<div class="lbl">
						<div class="t">{timeOf(e.start)}</div>
						<div class="n">{e.title}</div>
						<div class="w">{who(e, m.members)}</div>
					</div>
				</div>
			{/each}
			{#if hour >= 6 && hour < 22}<span class="wall-now" style="left:{pct(pos(clockNow.iso))}" aria-label="Now"></span>{/if}
			<div class="wall-hours"><span>6 am</span><span>10 am</span><span>2 pm</span><span>6 pm</span><span>10 pm</span></div>
		</section>

		<div class="wall-panels">
			<section class="wall-panel">
				<h2>To do today</h2>
				{#if m.dueTasks.length === 0}<div class="wall-item" style="opacity:.7">All clear.</div>{/if}
				{#each m.dueTasks.slice(0, 5) as t (t.id)}
					{@const name = memberById(m.members, t.assigneeId)?.name ?? ''}
					{#if isOverdue(t, clockNow.iso)}
						<div class="wall-overdue">Overdue: {t.title}<small style="display:block;font-size:.75em;font-weight:600;opacity:.85">{name}, since {shortDate(dueDate(t)!)}</small></div>
					{:else}
						<div class="wall-item">{t.title}<small>{name}{t.dueAllDay || !t.dueAt ? '' : `, ${timeOf(t.dueAt)}`}</small></div>
					{/if}
				{/each}
			</section>
			<section class="wall-panel">
				<h2>Deadlines</h2>
				{#if m.deadlines.length === 0}<div class="wall-item" style="opacity:.7">None coming up.</div>{/if}
				{#each m.deadlines as d (d.id)}
					{@const days = daysUntil(m.today, dueDate(d)!)}
					<div class="wall-count"><b>{Math.max(days, 0)}</b><span>{days === 1 ? 'day' : 'days'} to {lower(d.title)}</span></div>
				{/each}
			</section>
			<section class="wall-panel">
				<h2>Coming up</h2>
				{#each m.fees.slice(0, 2) as f (f.id)}
					<div class="wall-item">{f.payee}, {money(f.amountCents)}<small>{METHOD_NAMES[f.method]}{f.currentDue ? `, ${shortDate(f.currentDue)}` : ''}</small></div>
				{/each}
				{#if m.nextStep}
					<div class="wall-item">{m.nextStep.milestone.title}<small>{m.nextStep.milestone.targetDate ? shortDate(m.nextStep.milestone.targetDate) : m.nextStep.goal.title}</small></div>
				{/if}
				{#if m.nextTrip?.start && daysUntil(m.today, m.nextTrip.start) > 0}
					<div class="wall-trip"><b>{daysUntil(m.today, m.nextTrip.start)}</b><span style="font-size:clamp(16px,1.75vw,22px);font-weight:700">days to {m.nextTrip.name}</span></div>
				{/if}
			</section>
		</div>

		<div class="wall-foot">
			<span>Updated {loadedAt ? timeOf(loadedAt) : ''}. Refreshes every 5 minutes.{m.calendarReachable ? '' : ' Calendar offline, showing the last copy.'}</span>
			{#if session.me?.member}<a href="/">Phone view</a>{/if}
		</div>
	</div>
{/if}
