<script lang="ts">
	import { page } from '$app/state';
	import Icon from './Icon.svelte';

	const tabs = [
		{ href: '/', label: 'Home', icon: 'home', prefixes: [''] },
		{ href: '/calendar', label: 'Calendar', icon: 'calendar', prefixes: ['calendar'] },
		{ href: '/tasks', label: 'Tasks', icon: 'tasks', prefixes: ['tasks'] },
		{ href: '/grocery', label: 'Grocery', icon: 'grocery', prefixes: ['grocery'] },
		{ href: '/more', label: 'More', icon: 'more', prefixes: ['more', 'fees', 'goals', 'trips', 'settings'] }
	];
	const section = $derived(page.url.pathname.split('/')[1] ?? '');
</script>

<nav class="tabbar" aria-label="Main">
	<div class="tabbar-inner">
		{#each tabs as t (t.href)}
			{@const active = t.prefixes.includes(section)}
			<a href={t.href} class:active aria-current={active ? 'page' : undefined}>
				<Icon name={t.icon} size={22} stroke={active ? 2.4 : 2} />
				{t.label}
			</a>
		{/each}
	</div>
</nav>
