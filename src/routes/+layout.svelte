<script lang="ts">
	import '../app.css';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { loadSession, session, startPolling } from '#lib/app.svelte.ts';
	import TabBar from '#lib/ui/TabBar.svelte';
	import Toast from '#lib/ui/Toast.svelte';
	import { onMount } from 'svelte';

	let { children } = $props();

	const PUBLIC = ['/login', '/denied', '/setup', '/wall/pair'];
	const path = $derived(page.url.pathname);
	const isPublic = $derived(PUBLIC.includes(path));

	/** Where this person may not be, and where to send them instead. */
	const redirect = $derived.by(() => {
		const me = session.me;
		if (!session.loaded || !me || isPublic) return null;
		if (me.member) return null;
		if (me.wall) return path === '/wall' ? null : '/wall';
		if (me.setupEmail) return '/setup';
		return `/login?return=${encodeURIComponent(path + page.url.search)}`;
	});

	$effect(() => {
		if (redirect) goto(redirect, { replaceState: true });
	});

	let offline = $state(false);
	onMount(() => {
		let stop = () => {};
		loadSession()
			.then((me) => {
				if (me.member || me.wall) stop = startPolling();
			})
			.catch(() => {
				offline = true;
				session.loaded = true;
			});
		const on = () => (offline = false);
		const off = () => (offline = true);
		addEventListener('online', on);
		addEventListener('offline', off);
		if ('serviceWorker' in navigator && !import.meta.env.DEV) navigator.serviceWorker.register('/sw.js').catch(() => {});
		return () => {
			stop();
			removeEventListener('online', on);
			removeEventListener('offline', off);
		};
	});

	const showTabs = $derived(!!session.me?.member && !isPublic && path !== '/wall');
</script>

{#if offline}<div class="offline" role="status">You're offline. Changes will fail until you're back.</div>{/if}

{#if !session.loaded || redirect}
	<div class="spinner-page" aria-busy="true">Loading…</div>
{:else}
	<div class={path === '/wall' ? '' : 'app'}>
		{@render children()}
	</div>
	{#if showTabs}<TabBar />{/if}
	<Toast />
{/if}
