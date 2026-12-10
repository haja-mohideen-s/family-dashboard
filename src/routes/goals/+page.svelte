<script lang="ts">
	import { api } from '#lib/api.ts';
	import { attempt, clockNow, onChange, session, showToast } from '#lib/app.svelte.ts';
	import { dayMonthYear, shortDate } from '#lib/core/dates.ts';
	import { GOAL_CATEGORIES, GOAL_CATEGORY_NAMES, goalProgress, nextMilestone, nextReview, type Goal, type GoalCategory, type Milestone } from '#lib/core/goals.ts';
	import { memberById, vars } from '#lib/fmt.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import MemberChips from '#lib/ui/MemberChips.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { onMount } from 'svelte';

	let goals = $state<Goal[] | null>(null);
	let filter = $state<number | null>(null);
	async function load() {
		goals = await api.get<Goal[]>('/api/goals');
	}
	onMount(() => {
		load();
		return onChange(['goals', 'members'], load);
	});

	const visible = $derived(
		(goals ?? [])
			.filter((g) => filter === null || g.ownerMemberId === filter || g.ownerMemberId === null)
			.map((g) => ({ g, p: goalProgress(g) ?? 0 }))
			.sort((a, b) => Number(a.p >= 1) - Number(b.p >= 1) || (a.g.targetDate ?? '9999').localeCompare(b.g.targetDate ?? '9999'))
	);

	interface Draft {
		id: number | null;
		title: string;
		ownerMemberId: string;
		category: GoalCategory;
		targetDate: string;
		why: string;
		milestones: { id?: number; title: string; targetDate: string; isDone: boolean }[];
	}
	let draft = $state<Draft | null>(null);
	let error = $state<string | null>(null);

	function newGoal() {
		error = null;
		draft = { id: null, title: '', ownerMemberId: '', category: 'family', targetDate: '', why: '', milestones: [{ title: '', targetDate: '', isDone: false }] };
	}
	function edit(g: Goal) {
		error = null;
		draft = {
			id: g.id,
			title: g.title,
			ownerMemberId: g.ownerMemberId ? String(g.ownerMemberId) : '',
			category: g.category,
			targetDate: g.targetDate ?? '',
			why: g.why,
			milestones: [...g.milestones].sort((a, b) => a.sortOrder - b.sortOrder).map((m) => ({ id: m.id, title: m.title, targetDate: m.targetDate ?? '', isDone: m.isDone }))
		};
	}
	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!draft) return;
		error = null;
		const d = draft;
		const body = { ...d, ownerMemberId: d.ownerMemberId ? Number(d.ownerMemberId) : null, targetDate: d.targetDate || null, milestones: d.milestones.map((m) => ({ ...m, targetDate: m.targetDate || null })) };
		try {
			if (d.id === null) await api.post('/api/goals', body);
			else await api.put(`/api/goals/${d.id}`, body);
			showToast('Goal saved');
			draft = null;
			await load();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save.';
		}
	}
	async function toggle(m: Milestone) {
		await attempt(() => api.post(`/api/milestones/${m.id}/toggle`), m.isDone ? undefined : `Milestone done: ${m.title}`);
		await load();
	}
	async function remove() {
		if (!draft?.id) return;
		const id = draft.id;
		draft = null;
		await attempt(() => api.del(`/api/goals/${id}`), 'Goal deleted');
		await load();
	}
</script>

<svelte:head><title>Goals</title></svelte:head>

<main class="page">
	<a class="back" href="/more"><Icon name="left" size={18} /> More</a>
	<header class="page-head">
		<div>
			<h1 class="page-title">Goals</h1>
			<p class="page-sub">Next review {dayMonthYear(nextReview(clockNow.today))}. It goes on the Family calendar.</p>
		</div>
	</header>
	<MemberChips members={session.members} bind:selected={filter} label="Show goals for" />

	{#if goals && visible.length === 0}
		<div class="empty" style="margin-top:16px">No goals yet. Add one with the + button.</div>
	{/if}

	<ul class="stack" style="margin-top:16px;gap:10px">
		{#each visible as { g, p } (g.id)}
			{@const owner = memberById(session.members, g.ownerMemberId)}
			{@const pct = Math.round(p * 100)}
			{@const next = nextMilestone(g)}
			<li class="list-card" style={vars(owner?.colour)}>
				<div class="row-between" style="align-items:flex-start">
					<button class="task-main" style="padding:0" onclick={() => edit(g)}>
						<span class="pill">{GOAL_CATEGORY_NAMES[g.category]}</span>
						<span class="tag" style="margin-left:4px">{owner?.name ?? 'Family'}</span>
						<div class="h3" style="font-size:18px;margin-top:6px">{g.title}</div>
						{#if g.why}<div class="muted" style="font-size:13px;margin-top:2px">{g.why}</div>{/if}
					</button>
					<div style="text-align:right;flex:none">
						<div class="tnum" style="font-size:24px;font-weight:800">{pct}%</div>
						{#if g.targetDate}<div class="faint">by {shortDate(g.targetDate)}</div>{/if}
					</div>
				</div>
				<div class="progress"><span style="width:{pct}%"></span></div>
				{#if g.milestones.length > 0}
					<ul class="stack" style="margin-top:8px;gap:0">
						{#each [...g.milestones].sort((a, b) => a.sortOrder - b.sortOrder) as ms (ms.id)}
							{@const isNext = next?.id === ms.id}
							<li class="g-item" class:checked={ms.isDone} style="border:0">
								<button class="check" class:on={ms.isDone} aria-label="{ms.isDone ? 'Mark not done' : 'Mark done'}: {ms.title}" onclick={() => toggle(ms)}>
									<span>{#if ms.isDone}<Icon name="check" size={16} stroke={3.2} />{/if}</span>
								</button>
								<span class="task-main" style="padding:6px 0">
									<span class="task-title" style="font-weight:{isNext ? 800 : 600}">{ms.title}</span>
									{#if ms.targetDate}<span class="qty">{shortDate(ms.targetDate)}</span>{/if}
									{#if isNext}<span class="pill good" style="margin-left:6px">Next</span>{/if}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/each}
	</ul>
</main>

<button class="fab" aria-label="New goal" onclick={newGoal}><Icon name="plus" size={26} stroke={2.5} /></button>

<Sheet open={draft !== null} title={draft?.id === null ? 'New goal' : 'Edit goal'} onclose={() => (draft = null)}>
	{#if draft}
		<form onsubmit={save}>
			<label class="field"><span>Goal</span><input bind:value={draft.title} maxlength="120" placeholder="e.g. Ilyas swims 50 m" /></label>
			<div class="two">
				<label class="field"
					><span>Whose</span>
					<select bind:value={draft.ownerMemberId}>
						<option value="">Family</option>
						{#each session.members as m (m.id)}<option value={String(m.id)}>{m.name}</option>{/each}
					</select></label
				>
				<label class="field"
					><span>Kind</span>
					<select bind:value={draft.category}>
						{#each GOAL_CATEGORIES as c (c)}<option value={c}>{GOAL_CATEGORY_NAMES[c]}</option>{/each}
					</select></label
				>
			</div>
			<label class="field"><span>Target date</span><input type="date" bind:value={draft.targetDate} /></label>
			<label class="field"><span>Why it matters</span><textarea bind:value={draft.why} maxlength="500"></textarea></label>
			<div class="field">
				<span>Milestones</span>
				{#each draft.milestones as m, i (i)}
					<div style="display:flex;gap:6px;margin-top:6px">
						<input class="input" bind:value={m.title} placeholder="Milestone" maxlength="120" style="flex:2" aria-label="Milestone" />
						<input class="input" type="date" bind:value={m.targetDate} style="flex:1;min-width:0" aria-label="Milestone date" />
						<button type="button" class="icon-btn" aria-label="Remove milestone" onclick={() => draft?.milestones.splice(i, 1)}><Icon name="close" size={16} /></button>
					</div>
				{/each}
				<button type="button" class="btn btn-small" style="margin-top:8px;align-self:flex-start" onclick={() => draft?.milestones.push({ title: '', targetDate: '', isDone: false })}
					><Icon name="plus" size={14} /> Add milestone</button
				>
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				{#if draft.id !== null}<button type="button" class="btn btn-danger" style="flex:0 0 auto" onclick={remove}><Icon name="trash" size={18} /><span class="sr-only">Delete goal</span></button>{/if}
				<button type="button" class="btn" onclick={() => (draft = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary">Save</button>
			</div>
		</form>
	{/if}
</Sheet>
