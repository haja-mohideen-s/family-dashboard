<script lang="ts">
	import { api } from '#lib/api.ts';
	import { session } from '#lib/app.svelte.ts';
	import Icon from '#lib/ui/Icon.svelte';

	async function signOut() {
		await api.post('/auth/logout');
		location.href = '/login';
	}
</script>

<svelte:head><title>More</title></svelte:head>

<main class="page">
	<header class="page-head">
		<div>
			<h1 class="page-title">More</h1>
			<p class="page-sub">Signed in as {session.me?.member?.name}.</p>
		</div>
	</header>
	<ul class="menu">
		<li><a href="/fees"><span class="ic"><Icon name="fee" /></span><span><strong>Fees</strong><small>What's due, what's paid, totals</small></span></a></li>
		<li><a href="/goals"><span class="ic"><Icon name="goal" /></span><span><strong>Goals</strong><small>Family and personal goals, milestones</small></span></a></li>
		<li><a href="/spending"><span class="ic"><Icon name="spend" /></span><span><strong>Spending</strong><small>Bank transactions, categories, tags, insights</small></span></a></li>
		<li><a href="/trips"><span class="ic"><Icon name="trip" /></span><span><strong>Trips</strong><small>Plans, bookings, packing</small></span></a></li>
	</ul>
	<ul class="menu">
		<li><a href="/wall"><span class="ic"><Icon name="wall" /></span><span><strong>Wall mode</strong><small>The kitchen tablet view</small></span></a></li>
		<li><a href="/settings"><span class="ic"><Icon name="settings" /></span><span><strong>Settings</strong><small>Family, colours, calendars, wall tablets</small></span></a></li>
	</ul>
	<button class="btn btn-block" style="margin-top:16px" onclick={signOut}><Icon name="logout" size={18} /> Sign out</button>
	{#if session.me?.demo}<p class="faint" style="margin-top:18px">Demo mode: sample family and data.</p>{/if}
</main>
