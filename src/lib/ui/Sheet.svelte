<script lang="ts">
	import type { Snippet } from 'svelte';

	let { open, title = null, onclose, children }: { open: boolean; title?: string | null; onclose: () => void; children: Snippet } = $props();

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="sheet-wrap" {onkeydown}>
		<button class="scrim" aria-label="Close" onclick={onclose}></button>
		<div class="sheet" role="dialog" aria-modal="true" aria-label={title ?? 'Details'}>
			<div class="grab"></div>
			{#if title}<h2 class="sheet-title">{title}</h2>{/if}
			{@render children()}
		</div>
	</div>
{/if}
