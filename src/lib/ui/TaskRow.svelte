<script lang="ts">
	import { addDays, shortDate, utcToSgDate } from '#lib/core/dates.ts';
	import type { Member } from '#lib/core/members.ts';
	import { isOverdue, REPEAT_NAMES, type Task } from '#lib/core/tasks.ts';
	import { clockNow } from '#lib/app.svelte.ts';
	import { memberById, timeOf } from '#lib/fmt.ts';
	import { initial } from '#lib/core/members.ts';
	import Icon from './Icon.svelte';

	let { task, members, ontoggle, onopen }: { task: Task; members: Member[]; ontoggle: (t: Task) => void; onopen: (t: Task) => void } = $props();

	const overdue = $derived(isOverdue(task, clockNow.iso));
	const assignee = $derived(memberById(members, task.assigneeId));

	const meta = $derived.by(() => {
		const parts: string[] = [];
		const today = clockNow.today;
		if (task.doneAt) {
			const by = memberById(members, task.doneById)?.name;
			parts.push(`Done ${shortDate(utcToSgDate(task.doneAt))}${by ? ` by ${by}` : ''}`);
		} else if (task.dueAt) {
			const day = utcToSgDate(task.dueAt);
			const when = day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : shortDate(day);
			if (overdue) parts.push(day === today ? `Overdue, was ${timeOf(task.dueAt)}` : `Overdue since ${shortDate(day)}`);
			else parts.push(task.dueAllDay ? when : `${when}, ${timeOf(task.dueAt)}`);
		} else parts.push('No date');
		if (task.repeat !== 'none') parts.push(REPEAT_NAMES[task.repeat]);
		const child = memberById(members, task.childTagId);
		if (child) parts.push(`for ${child.name}`);
		return parts.join(' · ');
	});
</script>

<li class="task" class:overdue={overdue && !task.doneAt} class:done={!!task.doneAt} id="task-{task.id}">
	<button class="check" class:on={!!task.doneAt} aria-label={task.doneAt ? `Mark ${task.title} not done` : `Mark ${task.title} done`} aria-pressed={!!task.doneAt} onclick={() => ontoggle(task)}>
		<span>{#if task.doneAt}<Icon name="check" size={16} stroke={3.2} />{/if}</span>
	</button>
	<button class="task-main" onclick={() => onopen(task)}>
		<div class="task-title">
			{#if task.isImportant}<span class="star" aria-label="Important">★ </span>{/if}{task.title}
		</div>
		<div class="task-meta">{meta}</div>
	</button>
	{#if assignee}<span class="avatar" style="--c:{assignee.colour}" title={assignee.name} aria-label={assignee.name}>{initial(assignee.name)}</span>{/if}
</li>
