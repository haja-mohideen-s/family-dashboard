<script lang="ts">
	import { page } from '$app/state';
	import { api } from '#lib/api.ts';
	import { session } from '#lib/app.svelte.ts';
	import { initial } from '#lib/core/members.ts';
	import Icon from '#lib/ui/Icon.svelte';

	const returnUrl = $derived(page.url.searchParams.get('return') ?? '/');
	const error = $derived(page.url.searchParams.get('error'));
	let busy = $state(false);

	async function demoSignIn(memberId: number) {
		busy = true;
		const r = await api.post<{ return: string }>('/auth/demo', { memberId, return: returnUrl });
		location.href = r.return;
	}
</script>

<svelte:head><title>Sign in · Family</title></svelte:head>

<main class="center-page">
	<div class="signin">
		<div class="mark" style="color:#fff"><Icon name="home" size={28} stroke={2.4} /></div>
		<h1 class="page-title">Family dashboard</h1>
		<p class="page-sub">For the two adults in the family. Sign in with the Google account you were set up with.</p>
		{#if error}
			<div class="banner alert" style="margin-top:16px">
				{error === 'expired' ? 'That sign-in took too long. Try again.' : "Google sign-in didn't work. Try again."}
			</div>
		{/if}
		{#if session.me?.demo}
			<div class="banner info" style="margin-top:18px">Demo mode: pick who you are. Nothing leaves this machine.</div>
			{#each session.me.demoAdults ?? [] as a (a.id)}
				<button class="btn btn-block" style="justify-content:flex-start;gap:12px;min-height:56px;margin-top:10px" disabled={busy} onclick={() => demoSignIn(a.id)}>
					<span class="avatar" style="--c:{a.colour}">{initial(a.name)}</span> Continue as {a.name}
				</button>
			{/each}
		{:else}
			<a class="btn btn-primary btn-block" style="margin-top:22px" href="/auth/google?return={encodeURIComponent(returnUrl)}" data-sveltekit-reload>Sign in with Google</a>
		{/if}
		<p class="faint" style="margin-top:22px">Kitchen tablet? <a href="/wall/pair">Pair it for wall mode</a>.</p>
	</div>
</main>
