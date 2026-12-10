<script lang="ts">
	import type { Member } from '#lib/core/members.ts';

	let { members, selected = $bindable(null), label = 'Show events for' }: { members: Member[]; selected?: number | null; label?: string } = $props();
</script>

<div class="chips" role="group" aria-label={label}>
	<button class="chip" aria-pressed={selected === null} onclick={() => (selected = null)}><span class="dot" style="--c:#17212B"></span>Everyone</button>
	{#each members as m (m.id)}
		<button class="chip" aria-pressed={selected === m.id} onclick={() => (selected = m.id)}><span class="dot" style="--c:{m.colour}"></span>{m.name}</button>
	{/each}
</div>
