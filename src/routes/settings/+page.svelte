<script lang="ts">
	import { api } from '#lib/api.ts';
	import { attempt, clockNow, loadSession, onChange, session, showToast } from '#lib/app.svelte.ts';
	import { CALENDAR_KINDS, type CalendarKind } from '#lib/core/calendar.ts';
	import { parts, shortDate, utcToSgDate, utcToSgTime, clock } from '#lib/core/dates.ts';
	import { initial, PALETTE, type Member } from '#lib/core/members.ts';
	import { calendarName, plural } from '#lib/fmt.ts';
	import type { Settings } from '#lib/types.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { onMount } from 'svelte';

	let s = $state<Settings | null>(null);
	async function load() {
		s = await api.get<Settings>('/api/settings');
	}
	onMount(() => {
		load();
		return onChange(['members', 'trips'], load);
	});

	const today = $derived(clockNow.today);
	const nextYear = $derived(parts(today)[0] + 1);
	const periods = $derived((s?.periods ?? []).filter((p) => p.end >= today).slice(0, 8));
	const statuses = $derived(CALENDAR_KINDS.filter((k) => s && k in s.calendarStatus).map((k) => [k, s!.calendarStatus[k]] as [CalendarKind, boolean]));

	// Members
	let edit = $state<Member | null>(null);
	let error = $state<string | null>(null);
	async function saveMember(e: SubmitEvent) {
		e.preventDefault();
		if (!edit) return;
		error = null;
		try {
			await api.put(`/api/members/${edit.id}`, edit);
			edit = null;
			showToast('Saved');
			await loadSession();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save.';
		}
	}

	// School
	let busy = $state(false);
	async function importSchool() {
		busy = true;
		const r = await attempt(() => api.post<{ written: number }>('/api/school/import', { year: nextYear }));
		busy = false;
		if (r) showToast(r.written > 0 ? `${plural(r.written, 'term or holiday', 'terms and holidays')} on the School calendar` : 'Nothing written. Check the School calendar is shared.');
	}

	// Wall tablets
	let deviceName = $state('Kitchen');
	let pair = $state<{ code: string; expiresAt: string } | null>(null);
	async function startPair() {
		pair = (await attempt(() => api.post<{ code: string; expiresAt: string }>('/api/wall/codes', { name: deviceName }))) ?? null;
	}
	async function revoke(id: number) {
		await attempt(() => api.del(`/api/wall/devices/${id}`), 'Removed');
		await load();
	}
	const seen = (iso: string | null) => (iso ? `${shortDate(utcToSgDate(iso))}, ${clock(utcToSgTime(iso))}` : 'never');

	// Templates
	let newPacking = $state('');
	let newPreTrip = $state('');
	let newPreTripDays = $state(7);
	async function addPacking(e: SubmitEvent) {
		e.preventDefault();
		const name = newPacking.trim();
		if (!name) return;
		newPacking = '';
		await attempt(() => api.post('/api/packing-template', { name }));
		await load();
	}
	async function removePacking(id: number) {
		await attempt(() => api.del(`/api/packing/${id}`));
		await load();
	}
	async function addPreTrip(e: SubmitEvent) {
		e.preventDefault();
		if (!newPreTrip.trim()) return;
		const ok = await attempt(() => api.post('/api/pre-trip-templates', { title: newPreTrip, daysBefore: newPreTripDays }));
		if (ok !== undefined) newPreTrip = '';
		await load();
	}
	async function removePreTrip(id: number) {
		await attempt(() => api.del(`/api/pre-trip-templates/${id}`));
		await load();
	}
</script>

<svelte:head><title>Settings</title></svelte:head>

<main class="page">
	<a class="back" href="/more"><Icon name="left" size={18} /> More</a>
	<h1 class="page-title">Settings</h1>

	<section class="section">
		<h2 class="h2">Family</h2>
		<p class="faint" style="margin:2px 0 8px">Each person's colour is used everywhere: chips, the line on Home, the wall.</p>
		<ul class="menu" style="margin-top:0">
			{#each session.members as m (m.id)}
				<li>
					<button onclick={() => ((error = null), (edit = { ...m }))}>
						<span class="avatar lg" style="--c:{m.colour}">{initial(m.name)}</span>
						<span><strong>{m.name}</strong><small>{m.role === 'adult' ? `Adult · ${m.googleEmail ?? ''}` : `Child${m.schoolLevel ? ` · ${m.schoolLevel}` : ''}`}</small></span>
					</button>
				</li>
			{/each}
		</ul>
	</section>

	<section class="section">
		<h2 class="h2">Reminders</h2>
		<p class="faint" style="margin:2px 0 0">
			Tasks with a due time, fees and trips are written to Google Calendar, so reminders come from the Google Calendar app on each phone. Turn on notifications there for the Family and Payments calendars.
		</p>
	</section>

	{#if s}
		<section class="section">
			<h2 class="h2">Calendars</h2>
			<ul class="stack" style="margin-top:8px">
				{#each statuses as [k, ok] (k)}
					<li class="card row-between">
						<span><span class="status-dot" class:off={!ok}></span> {calendarName(k)}</span>
						<span class="faint">{ok ? 'Connected' : "Can't reach it"}</span>
					</li>
				{/each}
			</ul>
			<p class="faint" style="margin:8px 2px 0">
				{#if s.demo}Demo mode keeps a sample calendar in the database.{:else}Share each Google calendar with the service account (“Make changes to events”). See the README.{/if}
			</p>
		</section>

		<section class="section">
			<h2 class="h2">School terms</h2>
			<p class="faint" style="margin:2px 0 8px">Used for “school reopens” on Home, termly fees and the trip date picker.</p>
			<ul class="stack">
				{#each periods as p (p.name + p.year)}
					<li class="card row-between" style={p.isHoliday ? 'background:var(--holiday)' : ''}>
						<strong>{p.name}</strong><span class="muted" style="font-size:13px">{shortDate(p.start)} to {shortDate(p.end)}</span>
					</li>
				{/each}
			</ul>
			<button class="btn btn-small" style="margin-top:10px" onclick={importSchool} disabled={busy}>Write {nextYear} terms to the School calendar</button>
		</section>

		<section class="section">
			<h2 class="h2">Wall tablets and iPhone widgets</h2>
			<p class="faint" style="margin:2px 0 8px">A paired tablet or widget can only read. It can't change anything.</p>
			<ul class="stack">
				{#each s.devices as d (d.id)}
					<li class="card row-between">
						<span><strong>{d.name}</strong><br /><span class="faint">Last seen {seen(d.lastSeenAt)}</span></span>
						<button class="btn btn-small btn-danger" onclick={() => revoke(d.id)}>Remove</button>
					</li>
				{/each}
			</ul>
			{#if pair}
				<div class="list-card" style="margin-top:8px">
					<p style="margin:0">On a tablet, open <strong>{location.origin}/wall/pair</strong>. For the iPhone widget, run the script in Scriptable. Then enter:</p>
					<div class="code" style="margin:8px 0">{pair.code}</div>
					<p class="faint" style="margin:0">Works once, for 10 minutes.</p>
					<button class="btn btn-small" style="margin-top:8px" onclick={() => ((pair = null), load())}>Done</button>
				</div>
			{:else}
				<div class="add-bar">
					<input class="input" bind:value={deviceName} placeholder="Name, e.g. Kitchen or Mira's iPhone" maxlength="40" aria-label="Device name" />
					<button class="btn btn-primary" onclick={startPair}>Pair</button>
				</div>
			{/if}
		</section>

		<section class="section">
			<h2 class="h2">Trip templates</h2>
			<div class="list-card" style="margin-top:8px">
				<div class="h3">Packing list</div>
				<div class="recent">
					{#each s.packing as p (p.id)}
						<span class="chip" style="padding-right:4px"
							>{p.name}<button class="btn-text" style="min-height:28px;padding:0 6px;color:var(--muted)" aria-label="Remove {p.name}" onclick={() => removePacking(p.id)}>✕</button></span
						>
					{/each}
				</div>
				<form class="add-bar" onsubmit={addPacking}>
					<input class="input" bind:value={newPacking} placeholder="Add an item" maxlength="80" aria-label="Add a packing item" />
					<button class="btn" type="submit">Add</button>
				</form>
			</div>
			<div class="list-card" style="margin-top:8px">
				<div class="h3">Pre-trip tasks</div>
				<ul class="stack" style="margin-top:6px">
					{#each s.templates as t (t.id)}
						<li class="row-between">
							<span>{t.title} <span class="faint">{plural(t.daysBefore, 'day', 'days')} before</span></span>
							<button class="btn-text" style="color:var(--muted)" aria-label="Remove {t.title}" onclick={() => removePreTrip(t.id)}>✕</button>
						</li>
					{/each}
				</ul>
				<form class="add-bar" onsubmit={addPreTrip}>
					<input class="input" bind:value={newPreTrip} placeholder="e.g. Check passports" maxlength="120" aria-label="Pre-trip task" />
					<input class="input" type="number" min="0" max="365" bind:value={newPreTripDays} style="flex:0 0 76px" aria-label="Days before" />
					<button class="btn" type="submit">Add</button>
				</form>
			</div>
		</section>
	{/if}
</main>

<Sheet open={edit !== null} title={edit?.name} onclose={() => (edit = null)}>
	{#if edit}
		<form onsubmit={saveMember}>
			<label class="field"><span>Name</span><input bind:value={edit.name} maxlength="40" /></label>
			{#if edit.role === 'adult'}
				<label class="field"><span>Google email they sign in with</span><input type="email" bind:value={edit.googleEmail} maxlength="120" /></label>
			{:else}
				<label class="field"><span>School level</span><input bind:value={edit.schoolLevel} placeholder="e.g. P5" maxlength="10" /></label>
			{/if}
			<div class="field">
				<span>Colour</span>
				<div class="swatches">
					{#each PALETTE as c (c.hex)}
						{@const taken = session.members.some((m) => m.id !== edit?.id && m.colour === c.hex)}
						<button type="button" class="swatch" style="--c:{c.hex}" aria-label={taken ? `${c.name} (taken)` : c.name} aria-pressed={edit.colour === c.hex} disabled={taken} onclick={() => edit && (edit.colour = c.hex)}></button>
					{/each}
				</div>
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="sheet-actions">
				<button type="button" class="btn" onclick={() => (edit = null)}>Cancel</button>
				<button type="submit" class="btn btn-primary">Save</button>
			</div>
		</form>
	{/if}
</Sheet>
