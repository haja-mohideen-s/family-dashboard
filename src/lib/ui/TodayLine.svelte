<script lang="ts">
	// Today as a transit line: each event is a station; the track after it takes the colour of
	// whoever it is for. A shared event is a black interchange ring. The pulsing dot is now.
	import type { CalendarEvent } from '#lib/core/calendar.ts';
	import type { Member } from '#lib/core/members.ts';
	import { calendarName, eventColour, timeOf, vars, who } from '#lib/fmt.ts';
	import { clockNow } from '#lib/app.svelte.ts';

	let { events, members, onopen }: { events: CalendarEvent[]; members: Member[]; onopen?: (e: CalendarEvent) => void } = $props();

	const nowIndex = $derived.by(() => {
		const i = events.findIndex((e) => e.start > clockNow.iso);
		return i === -1 ? events.length : i;
	});
	const nowLabel = $derived(timeOf(clockNow.iso));
</script>

{#snippet now()}
	<li class="now-row" aria-label="Now, {nowLabel}">
		<span class="time tnum">{nowLabel}</span>
		<span class="rail"><span class="now-dot"></span></span>
		<span class="dash"></span>
	</li>
{/snippet}

{#if events.length === 0}
	<div class="empty">Nothing on the calendar today.</div>
{:else}
	<ol class="line">
		{#each events as e, i (e.id ?? i)}
			{#if i === nowIndex}{@render now()}{/if}
			<li class="stop-row" class:past={e.end <= clockNow.iso} style={vars(eventColour(e, members))}>
				<span class="time tnum">{timeOf(e.start)}</span>
				<span class="stop-rail"><span class="seg"></span><span class="stop" class:shared={e.memberIds.length === 0}></span></span>
				<div class="stop-body">
					{#if onopen}
						<button class="task-main" style="padding:0" onclick={() => onopen(e)}><span class="stop-title">{e.title}</span></button>
					{:else}
						<div class="stop-title">{e.title}</div>
					{/if}
					<div class="stop-meta">
						<span class="tag">{who(e, members)}</span>
						{#if e.location}<span>{e.location}</span>{/if}
						{#if e.calendar !== 'family'}<span class="src">{calendarName(e.calendar)}</span>{/if}
					</div>
				</div>
			</li>
		{/each}
		{#if nowIndex === events.length}{@render now()}{/if}
	</ol>
{/if}
