<script lang="ts">
	import { api } from '#lib/api.ts';

	let code = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);

	async function pair(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			await api.post('/api/wall/pair', { code });
			location.href = '/wall';
		} catch (err) {
			error = err instanceof Error ? err.message : 'That code did not work.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Pair the wall tablet · Family</title></svelte:head>

<main class="center-page">
	<form class="signin" onsubmit={pair}>
		<h1 class="page-title">Pair this tablet</h1>
		<p class="page-sub">On a phone, open Settings, Wall tablet, and make a code. Type it here. The tablet can only look, not change anything.</p>
		<label class="field"><span>Pairing code</span><input bind:value={code} inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="6 digits" required /></label>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<button class="btn btn-primary btn-block" style="margin-top:16px" disabled={busy}>Pair</button>
	</form>
</main>
