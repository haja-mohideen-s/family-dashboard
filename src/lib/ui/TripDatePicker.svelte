<!-- Pick trip dates on a month grid that shows school holidays and public holidays,
     so it's obvious when a trip would take the children out of school. -->
<script lang="ts">
	import { api } from '../api.ts';
	import { addDays, addMonths, dayMonthYear, dayNumber, dayOfWeek, firstOfMonth, LONG_MONTH_NAMES, parts, shortDate } from '../core/dates.ts';
	import { countSchoolDays, isHoliday, type SchoolPeriod } from '../core/school.ts';
	import { plural } from '../fmt.ts';
	import Icon from './Icon.svelte';
	import { untrack } from 'svelte';

	let {
		start = $bindable(null),
		end = $bindable(null),
		today,
		periods
	}: { start?: string | null; end?: string | null; today: string; periods: SchoolPeriod[] } = $props();

	let month = $state(untrack(() => firstOfMonth(start ?? today)));
	let holidays = $state(new Map<string, string>());
	const fetched = new Set<string>();

	$effect(() => {
		const from = month;
		if (fetched.has(from)) return;
		fetched.add(from);
		api.get<{ date: string; name: string }[]>(`/api/holidays?from=${from}`)
			.then((list) => {
				const next = new Map(holidays);
				for (const h of list) next.set(h.date, h.name);
				holidays = next;
			})
			.catch(() => fetched.delete(from));
	});

	const days = $derived.by(() => {
		const [y, m] = parts(month);
		const out: string[] = [];
		for (let d = month; parts(d)[1] === m && parts(d)[0] === y; d = addDays(d, 1)) out.push(d);
		return out;
	});
	const lead = $derived((dayOfWeek(month) + 6) % 7);
	const phSet = $derived(new Set(holidays.keys()));
	const missed = $derived(start && end ? countSchoolDays(periods, start, end, phSet) : 0);

	function pick(d: string) {
		if (!start || end || d < start) {
			start = d;
			end = null;
		} else end = d;
	}
	const label = $derived(`${LONG_MONTH_NAMES[parts(month)[1] - 1]} ${parts(month)[0]}`);
</script>

<div class="cal-nav" style="margin-top:6px">
	<button type="button" class="icon-btn" aria-label="Previous month" onclick={() => (month = addMonths(month, -1))}><Icon name="left" /></button>
	<div class="label">{label}</div>
	<button type="button" class="icon-btn" aria-label="Next month" onclick={() => (month = addMonths(month, 1))}><Icon name="right" /></button>
</div>
<div class="date-strip" role="grid" aria-label="Trip dates">
	{#each ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as d, i (i)}<div class="faint" style="text-align:center;font-weight:800">{d}</div>{/each}
	{#each Array(lead) as _, i (i)}<span></span>{/each}
	{#each days as d (d)}
		{@const ph = holidays.has(d)}
		{@const hol = isHoliday(periods, d)}
		{@const inRange = !!start && d >= start && d <= (end ?? start)}
		<button
			type="button"
			class:in={inRange}
			class:hol={!inRange && hol}
			class:ph
			disabled={d < today}
			aria-pressed={inRange}
			aria-label="{dayMonthYear(d)}{ph ? `, ${holidays.get(d)}` : hol ? ', school holiday' : ''}"
			onclick={() => pick(d)}
		>
			{parts(d)[2]}
			{#if ph}<small>PH</small>{/if}
		</button>
	{/each}
</div>
<div class="legend">
	<span><i style="background:#FFF4E5;border:1px solid #F3D9A4"></i>School holidays</span><span><i style="background:#C2410C"></i>Public holiday</span><span
		><i style="background:#17212B"></i>Trip</span
	>
</div>
{#if start && end}
	<p style="margin:8px 0 0;font-weight:700">
		{shortDate(start)} to {shortDate(end)}, {plural(dayNumber(end) - dayNumber(start), 'night', 'nights')}.
		{#if missed > 0}<span style="color:var(--alert-ink)">Misses {plural(missed, 'school day', 'school days')}.</span>
		{:else}<span style="color:var(--good)">No school days missed.</span>{/if}
	</p>
{:else if start}
	<p class="faint" style="margin:8px 0 0">Now tap the last day.</p>
{:else}
	<p class="faint" style="margin:8px 0 0">Tap the first day, then the last day.</p>
{/if}
