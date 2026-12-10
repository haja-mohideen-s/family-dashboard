<script lang="ts">
	import { page } from '$app/state';
	import { toggleTask } from '#lib/actions.ts';
	import { api } from '#lib/api.ts';
	import { clockNow, meId, onChange, session } from '#lib/app.svelte.ts';
	import { isDueTodayOrOverdue, isOverdue, orderTasks, type Task } from '#lib/core/tasks.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import TaskRow from '#lib/ui/TaskRow.svelte';
	import TaskSheet from '#lib/ui/TaskSheet.svelte';
	import { onMount, tick } from 'svelte';

	let tasks = $state<Task[] | null>(null);
	let tab = $state(page.url.searchParams.get('tab') ?? 'mine');
	let edit = $state<Task | null>(null);
	let adding = $state(false);

	async function load() {
		tasks = await api.get<Task[]>('/api/tasks');
	}
	onMount(() => {
		load().then(async () => {
			// Links from Home open straight on the task.
			await tick();
			if (location.hash) document.querySelector(location.hash)?.scrollIntoView({ block: 'center' });
		});
		return onChange(['tasks', 'members'], load);
	});

	const me = $derived(meId());
	const partner = $derived(session.members.find((m) => m.role === 'adult' && m.id !== me));
	const open = $derived((tasks ?? []).filter((t) => !t.doneAt));
	const done = $derived(
		(tasks ?? [])
			.filter((t) => t.doneAt)
			.sort((a, b) => (a.doneAt! < b.doneAt! ? 1 : -1))
	);
	const tabs = $derived([
		{ key: 'mine', label: 'Mine', count: open.filter((t) => t.assigneeId === me).length },
		...(partner ? [{ key: 'partner', label: `${partner.name}'s`, count: open.filter((t) => t.assigneeId === partner.id).length }] : []),
		{ key: 'important', label: 'Important', count: open.filter((t) => t.isImportant).length },
		{ key: 'done', label: 'Done', count: done.length }
	]);
	const visible = $derived.by(() => {
		const now = clockNow.iso;
		switch (tab) {
			case 'partner':
				return orderTasks(open.filter((t) => t.assigneeId === partner?.id), now);
			case 'important':
				return open.filter((t) => t.isImportant).sort((a, b) => ((a.dueAt ?? '9') < (b.dueAt ?? '9') ? -1 : 1));
			case 'done':
				return done;
			default:
				return orderTasks(open.filter((t) => t.assigneeId === me), now);
		}
	});
	const summary = $derived.by(() => {
		const now = clockNow.iso;
		const overdue = open.filter((t) => isOverdue(t, now)).length;
		const dueToday = open.filter((t) => !isOverdue(t, now) && isDueTodayOrOverdue(t, now)).length;
		if (!overdue && !dueToday) return 'Nothing due today.';
		return [dueToday ? `${dueToday} due today` : '', overdue ? `${overdue} overdue` : ''].filter(Boolean).join(', ') + '.';
	});
</script>

<svelte:head><title>Tasks</title></svelte:head>

<main class="page">
	<header class="page-head">
		<div>
			<h1 class="page-title">Tasks</h1>
			<p class="page-sub">{tasks ? summary : ' '}</p>
		</div>
	</header>
	<div class="tabs" role="tablist" aria-label="Which tasks">
		{#each tabs as t (t.key)}
			<button role="tab" aria-selected={tab === t.key} onclick={() => (tab = t.key)}>{t.label}<span class="count">{t.count}</span></button>
		{/each}
	</div>
	<section style="margin-top:14px">
		{#if tasks}
			{#if visible.length === 0}
				<div class="empty">{tab === 'done' ? 'Nothing finished in the last 14 days yet.' : 'Nothing here. Add one with the + button.'}</div>
			{:else}
				<ul class="stack">
					{#each visible as t (t.id)}
						<TaskRow task={t} members={session.members} ontoggle={(x) => toggleTask(x, load)} onopen={(x) => (edit = x)} />
					{/each}
				</ul>
			{/if}
		{/if}
	</section>
</main>

<button class="fab" aria-label="New task" onclick={() => (adding = true)}><Icon name="plus" size={26} stroke={2.5} /></button>
<TaskSheet open={adding || edit !== null} task={edit} onclose={() => ((adding = false), (edit = null))} onsaved={load} />
