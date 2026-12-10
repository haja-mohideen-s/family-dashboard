<script lang="ts">
	import type { CalendarEvent } from '#lib/core/calendar.ts';
	import { addDays, dayMonth, dayOfWeek, LONG_DAY_NAMES } from '#lib/core/dates.ts';
	import type { Member } from '#lib/core/members.ts';
	import { calendarName, eventColour, timeOf, vars, who } from '#lib/fmt.ts';

	let {
		day,
		today,
		events,
		members,
		note = null,
		showEmpty = false,
		onopen
	}: { day: string; today: string; events: CalendarEvent[]; members: Member[]; note?: string | null; showEmpty?: boolean; onopen: (e: CalendarEvent) => void } = $props();

	const name = $derived(day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : LONG_DAY_NAMES[dayOfWeek(day)]);
</script>

<section class="day-block" aria-label="{name} {dayMonth(day)}">
	<div class="day-head" class:today={day === today}>
		<span class="d">{name}</span>
		<span class="muted" style="font-size:13px">{dayMonth(day)}</span>
		{#if note}<span class="note">{note}</span>{/if}
	</div>
	{#if events.length === 0}
		{#if showEmpty}<p class="faint" style="margin:8px 0">Nothing planned.</p>{/if}
	{:else}
		{#each events as e, i (`${e.id}-${i}`)}
			<button class="ev" style={vars(eventColour(e, members))} onclick={() => onopen(e)}>
				<span class="bar" class:shared={e.memberIds.length === 0 && e.calendar === 'family'}></span>
				<span class="when tnum">{e.allDay ? 'All day' : timeOf(e.start)}</span>
				<span class="what">
					<strong>{e.title}</strong>
					<span class="muted" style="font-size:13px">{who(e, members)}{e.location ? ` · ${e.location}` : ''}</span>
					{#if e.calendar !== 'family'}<span class="src"> · {calendarName(e.calendar)}</span>{/if}
				</span>
			</button>
		{/each}
	{/if}
</section>
