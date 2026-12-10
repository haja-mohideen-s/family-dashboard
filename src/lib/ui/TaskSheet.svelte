<script lang="ts">
	import { api } from '#lib/api.ts';
	import { meId, session, showToast } from '#lib/app.svelte.ts';
	import { utcToSgDate, utcToSgTime } from '#lib/core/dates.ts';
	import { REPEAT_NAMES, type RepeatRule, type Task } from '#lib/core/tasks.ts';
	import Icon from './Icon.svelte';
	import MemberPicker from './MemberPicker.svelte';
	import Sheet from './Sheet.svelte';

	let {
		open,
		task = null,
		tripId = null,
		defaultDate = '',
		onclose,
		onsaved
	}: { open: boolean; task?: Task | null; tripId?: number | null; defaultDate?: string; onclose: () => void; onsaved?: () => void } = $props();

	const adults = $derived(session.members.filter((m) => m.role === 'adult'));
	const children = $derived(session.members.filter((m) => m.role === 'child'));

	let title = $state('');
	let assignee = $state<number[]>([]);
	let child = $state<number[]>([]);
	let date = $state('');
	let time = $state('');
	let repeat = $state<RepeatRule>('none');
	let important = $state(false);
	let notes = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);

	// Fill the form each time the sheet opens.
	let wasOpen = false;
	$effect.pre(() => {
		if (open && !wasOpen) {
			const t = task;
			title = t?.title ?? '';
			assignee = [t?.assigneeId ?? meId()];
			child = t?.childTagId ? [t.childTagId] : [];
			date = t?.dueAt ? utcToSgDate(t.dueAt) : defaultDate;
			time = t?.dueAt && !t.dueAllDay ? utcToSgTime(t.dueAt) : '';
			repeat = t?.repeat ?? 'none';
			important = t?.isImportant ?? false;
			notes = t?.notes ?? '';
			error = null;
		}
		wasOpen = open;
	});

	async function save(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		const body = {
			title,
			assigneeId: assignee[0],
			childTagId: child[0] ?? null,
			dueDate: date || null,
			dueTime: date && time ? time : null,
			repeat: date ? repeat : 'none',
			isImportant: !!date && important,
			notes,
			tripId: task?.tripId ?? tripId
		};
		try {
			if (task) await api.put(`/api/tasks/${task.id}`, body);
			else await api.post('/api/tasks', body);
			showToast(task ? 'Task saved' : 'Task added');
			onsaved?.();
			onclose();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save.';
		} finally {
			busy = false;
		}
	}

	async function remove() {
		if (!task) return;
		await api.del(`/api/tasks/${task.id}`);
		showToast('Task deleted');
		onsaved?.();
		onclose();
	}
</script>

<Sheet {open} title={task ? 'Edit task' : 'New task'} {onclose}>
	<form onsubmit={save}>
		<label class="field">
			<span>What needs doing</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input bind:value={title} placeholder="e.g. Return consent form" maxlength="200" autofocus />
		</label>
		<MemberPicker members={adults} bind:selected={assignee} single label="Who is doing it" />
		<MemberPicker members={children} bind:selected={child} atMostOne label="For a child (optional)" />
		<div class="two">
			<label class="field"><span>Due date</span><input type="date" bind:value={date} /></label>
			<label class="field"><span>Time <span class="hint">(blank = any time)</span></span><input type="time" bind:value={time} disabled={!date} /></label>
		</div>
		<label class="field">
			<span>Repeat</span>
			<select bind:value={repeat} disabled={!date}>
				{#each Object.entries(REPEAT_NAMES) as [value, name] (value)}<option {value}>{name}</option>{/each}
			</select>
		</label>
		<label class="toggle"><input type="checkbox" bind:checked={important} disabled={!date} /> Important deadline <span class="faint">countdown on Home, shown on the Family calendar</span></label>
		<label class="field"><span>Notes</span><textarea bind:value={notes} maxlength="1000" placeholder="No bank or card numbers, please"></textarea></label>
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		<div class="sheet-actions">
			{#if task}
				<button type="button" class="btn btn-danger" onclick={remove} style="flex:0 0 auto"><Icon name="trash" size={18} /><span class="sr-only">Delete</span></button>
			{/if}
			<button type="button" class="btn" onclick={onclose}>Cancel</button>
			<button type="submit" class="btn btn-primary" disabled={busy}>Save</button>
		</div>
	</form>
</Sheet>
