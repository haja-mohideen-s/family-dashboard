<script lang="ts">
	import { api } from '#lib/api.ts';
	import { session } from '#lib/app.svelte.ts';
	import { PALETTE } from '#lib/core/members.ts';
	import Icon from '#lib/ui/Icon.svelte';

	type Person = { role: 'adult' | 'child'; name: string; googleEmail: string; schoolLevel: string; colour: string };
	const setupEmail = session.me?.setupEmail ?? '';
	let people = $state<Person[]>([
		{ role: 'adult', name: '', googleEmail: setupEmail, schoolLevel: '', colour: PALETTE[0].hex },
		{ role: 'adult', name: '', googleEmail: '', schoolLevel: '', colour: PALETTE[1].hex },
		{ role: 'child', name: '', googleEmail: '', schoolLevel: '', colour: PALETTE[2].hex }
	]);
	let error = $state<string | null>(null);
	let busy = $state(false);

	function addChild() {
		const free = PALETTE.find((p) => !people.some((x) => x.colour === p.hex));
		if (people.length < 8) people.push({ role: 'child', name: '', googleEmail: '', schoolLevel: '', colour: free?.hex ?? PALETTE[5].hex });
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			const r = await api.post<{ signedIn: boolean }>('/api/setup', { members: people.filter((p) => p.role === 'adult' || p.name.trim()) });
			location.href = r.signedIn ? '/' : '/login';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Set up · Family</title></svelte:head>

<main class="page">
	<h1 class="page-title">Set up the family</h1>
	<p class="page-sub">Two adults sign in with Google. Children are names and colours only, no accounts.</p>
	{#if !session.me?.setupEmail}
		<div class="empty" style="margin-top:16px">{session.me?.member ? 'The family is already set up.' : 'Sign in with the admin Google account to set up the family.'}</div>
		<a class="btn btn-primary" style="margin-top:12px" href={session.me?.member ? '/' : '/login'}>{session.me?.member ? 'Go to Home' : 'Sign in'}</a>
	{:else}
		<form onsubmit={save}>
			{#each people as p, index (index)}
				<section class="list-card" style="margin-top:14px">
					<div class="row-between">
						<div class="h3">{p.role === 'adult' ? (index === 0 ? 'You (Parent 1, admin)' : 'Parent 2') : `Child ${index - 1}`}</div>
						{#if p.role === 'child'}<button type="button" class="btn-text" onclick={() => people.splice(index, 1)}>Remove</button>{/if}
					</div>
					<label class="field"><span>Name</span><input bind:value={p.name} maxlength="40" required={p.role === 'adult'} /></label>
					{#if p.role === 'adult'}
						<label class="field"><span>Google email</span><input type="email" bind:value={p.googleEmail} maxlength="120" readonly={index === 0} required /></label>
					{:else}
						<label class="field"><span>School level</span><input bind:value={p.schoolLevel} placeholder="e.g. P5" maxlength="10" /></label>
					{/if}
					<div class="field">
						<span>Colour</span>
						<div class="swatches">
							{#each PALETTE as c (c.hex)}
								{@const taken = people.some((x, i) => i !== index && x.colour === c.hex)}
								<button type="button" class="swatch" style="--c:{c.hex}" aria-label={c.name} aria-pressed={p.colour === c.hex} disabled={taken} onclick={() => (p.colour = c.hex)}></button>
							{/each}
						</div>
					</div>
				</section>
			{/each}
			<button type="button" class="btn btn-small" style="margin-top:12px" onclick={addChild}><Icon name="plus" size={14} /> Add a child</button>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<button type="submit" class="btn btn-primary btn-block" style="margin-top:20px" disabled={busy}>Save and start</button>
		</form>
	{/if}
</main>
