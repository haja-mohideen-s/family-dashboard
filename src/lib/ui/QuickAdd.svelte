<script lang="ts">
	// The + button: a quick event, task or grocery item. (Reading a school circular from a photo comes in phase 2.)
	import { clockNow } from '#lib/app.svelte.ts';
	import EventSheet from './EventSheet.svelte';
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';
	import TaskSheet from './TaskSheet.svelte';

	let { onsaved }: { onsaved?: () => void } = $props();
	let menu = $state(false);
	let eventOpen = $state(false);
	let taskOpen = $state(false);
</script>

<button class="fab" aria-label="Quick add" onclick={() => (menu = true)}><Icon name="plus" size={26} stroke={2.5} /></button>

<Sheet open={menu} title="Add to the family" onclose={() => (menu = false)}>
	<div class="grid-3">
		<button class="choice" onclick={() => ((menu = false), (eventOpen = true))}>Event</button>
		<button class="choice" onclick={() => ((menu = false), (taskOpen = true))}>Task</button>
		<a class="choice" href="/grocery" onclick={() => (menu = false)}>Grocery</a>
	</div>
</Sheet>

<EventSheet open={eventOpen} defaultDate={clockNow.today} onclose={() => (eventOpen = false)} {onsaved} />
<TaskSheet open={taskOpen} onclose={() => (taskOpen = false)} {onsaved} />
