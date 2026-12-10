<script lang="ts">
	// Adds a new event, or shows one event and lets an adult change who it is for.
	import { api } from '#lib/api.ts';
	import { session, showToast } from '#lib/app.svelte.ts';
	import { eventLastDate, eventStartDate, type CalendarEvent } from '#lib/core/calendar.ts';
	import { LONG_DAY_NAMES, LONG_MONTH_NAMES, dayOfWeek, parts, shortDate } from '#lib/core/dates.ts';
	import { calendarName, timeOf } from '#lib/fmt.ts';
	import Icon from './Icon.svelte';
	import MemberPicker from './MemberPicker.svelte';
	import Sheet from './Sheet.svelte';

	let { open, event = null, defaultDate, onclose, onsaved }: { open: boolean; event?: CalendarEvent | null; defaultDate: string; onclose: () => void; onsaved?: () => void } = $props();

	let title = $state('');
	let date = $state('');
	let lastDay = $state('');
	let kind = $state<'family' | 'school'>('family');
	let allDay = $state(false);
	let start = $state('09:00');
	let end = $state('10:00');
	let location = $state('');
	let tags = $state<number[]>([]);
	let error = $state<string | null>(null);
	let busy = $state(false);

	let wasOpen = false;
	$effect.pre(() => {
		if (open && !wasOpen) {
			tags = event ? [...event.memberIds] : [];
			title = '';
			location = '';
			allDay = false;
			kind = 'family';
			date = defaultDate;
			lastDay = defaultDate;
			start = '09:00';
			end = '10:00';
			error = null;
		}
		wasOpen = open;
	});

	const longDate = (d: string) => {
		const [, m, day] = parts(d);
		return `${LONG_DAY_NAMES[dayOfWeek(d)]} ${day} ${LONG_MONTH_NAMES[m - 1]}`;
	};

	function when(e: CalendarEvent) {
		const s = eventStartDate(e);
		const l = eventLastDate(e);
		if (e.allDay) return l === s ? `${longDate(s)}, all day` : `${shortDate(s)} to ${shortDate(l)}`;
		return `${longDate(s)}, ${timeOf(e.start)} to ${timeOf(e.end)}`;
	}

	function sourceNote(source: string) {
		switch (source.split(':')[0]) {
			case 'task':
				return 'Made by the app from an important task. Change the date or delete it in Tasks.';
			case 'fee':
				return 'Made by the app from a fee. Change it in Fees.';
			case 'trip':
				return 'Made by the app from a trip. Change the dates in Trips.';
			case 'school':
				return 'Part of the school term dates, written from Settings.';
			case 'goal-review':
				return 'The quarterly goals review.';
			default:
				return 'Made by the app. Change it where it came from.';
		}
	}

	const fail = (e: unknown) => (error = e instanceof Error ? e.message : "Couldn't reach Google Calendar. Try again in a minute.");

	async function add(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		if (!allDay && end <= start) return (error = 'The end time must be after the start.');
		if (allDay && lastDay < date) return (error = "The last day can't be before the first.");
		busy = true;
		try {
			await api.post('/api/calendar/events', {
				calendar: kind,
				title,
				date,
				endDate: allDay ? lastDay : null,
				allDay,
				startTime: allDay ? null : start,
				endTime: allDay ? null : end,
				location,
				memberIds: tags
			});
			showToast('Event added');
			onsaved?.();
			onclose();
		} catch (err) {
			fail(err);
		} finally {
			busy = false;
		}
	}

	const seriesId = (e: CalendarEvent) => encodeURIComponent(e.recurringEventId ?? e.id ?? '');

	async function saveTags() {
		if (!event) return;
		busy = true;
		try {
			await api.put(`/api/calendar/${event.calendar}/${seriesId(event)}/members`, { memberIds: tags });
			showToast('Saved');
			onsaved?.();
			onclose();
		} catch (err) {
			fail(err);
		} finally {
			busy = false;
		}
	}

	async function remove() {
		if (!event) return;
		try {
			await api.del(`/api/calendar/${event.calendar}/${seriesId(event)}`);
			showToast('Event deleted');
			onsaved?.();
			onclose();
		} catch (err) {
			fail(err);
		}
	}
</script>

<Sheet {open} title={event ? null : 'New event'} {onclose}>
	{#if event}
		<div class="row-between" style="align-items:flex-start">
			<div>
				<h2 class="sheet-title">{event.title}</h2>
				<p class="muted" style="margin:0">{when(event)}</p>
				{#if event.location}<p class="muted" style="margin:2px 0 0">{event.location}</p>{/if}
			</div>
			<span class="pill">{calendarName(event.calendar)}</span>
		</div>
		{#if event.description}<p style="white-space:pre-line">{event.description}</p>{/if}
		{#if event.calendar === 'holidays'}
			<p class="faint" style="margin-top:14px">Public holidays come from Google and are the same for everyone.</p>
		{:else}
			<MemberPicker
				members={session.members}
				bind:selected={tags}
				label="Who is it for"
				hint={tags.length === 0 ? 'No one picked means everyone.' : event.recurringEventId ? 'Changes every date in this repeating event.' : null}
			/>
			{#if event.source}<p class="faint" style="margin-top:10px">{sourceNote(event.source)}</p>{/if}
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				{#if !event.source && event.calendar === 'family'}
					<button type="button" class="btn btn-danger" style="flex:0 0 auto" onclick={remove}><Icon name="trash" size={18} /><span class="sr-only">Delete event</span></button>
				{/if}
				<button class="btn" onclick={onclose}>Close</button>
				<button class="btn btn-primary" onclick={saveTags} disabled={busy}>Save</button>
			</div>
		{/if}
	{:else}
		<form onsubmit={add}>
			<label class="field"><span>What</span><input bind:value={title} placeholder="e.g. Swim lesson" maxlength="200" /></label>
			<div class="two">
				<label class="field"><span>Date</span><input type="date" bind:value={date} required /></label>
				<label class="field">
					<span>Calendar</span>
					<select bind:value={kind}><option value="family">Family</option><option value="school">School</option></select>
				</label>
			</div>
			<label class="toggle"><input type="checkbox" bind:checked={allDay} /> All day</label>
			{#if allDay}
				<label class="field"><span>Last day</span><input type="date" bind:value={lastDay} /></label>
			{:else}
				<div class="two">
					<label class="field"><span>Starts</span><input type="time" bind:value={start} /></label>
					<label class="field"><span>Ends</span><input type="time" bind:value={end} /></label>
				</div>
			{/if}
			<label class="field"><span>Where <span class="hint">(optional)</span></span><input bind:value={location} maxlength="200" /></label>
			<MemberPicker members={session.members} bind:selected={tags} label="Who is it for" hint="No one picked means everyone." />
			<p class="faint" style="margin-top:10px">Saved to Google Calendar, so it also shows on both phones' calendars.</p>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				<button type="button" class="btn" onclick={onclose}>Cancel</button>
				<button type="submit" class="btn btn-primary" disabled={busy}>Add event</button>
			</div>
		</form>
	{/if}
</Sheet>
