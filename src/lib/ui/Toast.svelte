<script lang="ts">
	import { clearToast, toast } from '#lib/app.svelte.ts';

	async function undo() {
		const fn = toast.undo;
		clearToast();
		await fn?.();
	}
</script>

{#if toast.message}
	{#key toast.id}
		<div class="toast" role="status" aria-live="polite">
			<span>{toast.message}</span>
			{#if toast.undo}<button onclick={undo}>Undo</button>{/if}
		</div>
	{/key}
{/if}
