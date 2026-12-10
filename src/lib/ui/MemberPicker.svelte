<script lang="ts">
	import type { Member } from '#lib/core/members.ts';

	let {
		members,
		selected = $bindable([]),
		single = false,
		/** At most one, and it can be cleared. */
		atMostOne = false,
		label = 'Who',
		hint = null
	}: { members: Member[]; selected?: number[]; single?: boolean; atMostOne?: boolean; label?: string; hint?: string | null } = $props();

	function toggle(id: number) {
		if (single) selected = [id];
		else if (selected.includes(id)) selected = selected.filter((x) => x !== id);
		else selected = atMostOne ? [id] : [...selected, id];
	}
</script>

<fieldset class="picker">
	<legend>{label}</legend>
	{#each members as m (m.id)}
		<button type="button" class="chip" aria-pressed={selected.includes(m.id)} onclick={() => toggle(m.id)}><span class="dot" style="--c:{m.colour}"></span>{m.name}</button>
	{/each}
</fieldset>
{#if hint}<p class="faint" style="margin:6px 0 0">{hint}</p>{/if}
