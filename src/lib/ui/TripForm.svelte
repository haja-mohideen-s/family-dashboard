<script lang="ts" module>
	import type { TripStatus } from '../core/trips.ts';
	export interface TripDraft {
		name: string;
		destination: string;
		status: TripStatus;
		start: string | null;
		end: string | null;
		budget: string;
		travellerIds: number[];
	}
</script>

<script lang="ts">
	import { session } from '../app.svelte.ts';
	import type { SchoolPeriod } from '../core/school.ts';
	import { TRIP_STATUSES, TRIP_STATUS_NAMES } from '../core/trips.ts';
	import MemberPicker from './MemberPicker.svelte';
	import TripDatePicker from './TripDatePicker.svelte';

	let { draft = $bindable(), today, periods }: { draft: TripDraft; today: string; periods: SchoolPeriod[] } = $props();
</script>

<label class="field"><span>Trip name</span><input bind:value={draft.name} placeholder="e.g. Penang" maxlength="80" /></label>
<div class="two">
	<label class="field"><span>Where</span><input bind:value={draft.destination} placeholder="e.g. Penang, Malaysia" maxlength="120" /></label>
	<label class="field"
		><span>Stage</span>
		<select bind:value={draft.status}>
			{#each TRIP_STATUSES as s (s)}<option value={s}>{TRIP_STATUS_NAMES[s]}</option>{/each}
		</select></label
	>
</div>
<div class="field"><span>Dates</span></div>
<TripDatePicker bind:start={draft.start} bind:end={draft.end} {today} {periods} />
{#if draft.start}<button type="button" class="btn-text" onclick={() => ((draft.start = null), (draft.end = null))}>Clear dates</button>{/if}
<label class="field"><span>Budget (S$, optional)</span><input type="number" min="0" step="50" inputmode="decimal" bind:value={draft.budget} /></label>
<MemberPicker members={session.members} bind:selected={draft.travellerIds} label="Who's going" />
