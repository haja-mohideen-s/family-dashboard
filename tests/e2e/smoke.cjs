// End-to-end smoke test against a running demo server (npm run dev).
// Usage: node tests/e2e/smoke.cjs [baseUrl]   (needs Playwright: npm i -D playwright && npx playwright install chromium)
const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://localhost:8787';
const stamp = Date.now().toString(36);
let failures = 0;

async function step(name, fn) {
	try {
		await fn();
		console.log(`ok   ${name}`);
	} catch (e) {
		failures++;
		console.log(`FAIL ${name}\n     ${String(e.message).split('\n')[0]}`);
	}
}

async function signIn(browser, who) {
	const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => m.type() === 'error' && !m.text().includes('401') && errors.push(m.text()));
	await page.goto(`${BASE}/login`);
	await page.getByRole('button', { name: `Continue as ${who}` }).click();
	await page.waitForURL((u) => !u.pathname.startsWith('/login'));
	await page.locator('.page-title').first().waitFor();
	return { page, errors };
}

const go = (page, path) => page.goto(BASE + path, { waitUntil: 'domcontentloaded' });

(async () => {
	const browser = await chromium.launch();
	const haja = await signIn(browser, 'Haja');
	const { page } = haja;

	await step('every screen loads', async () => {
		for (const [path, title] of [
			['/', null],
			['/calendar', 'Calendar'],
			['/tasks', 'Tasks'],
			['/grocery', 'Grocery'],
			['/more', 'More'],
			['/fees', 'Fees'],
			['/goals', 'Goals'],
			['/trips', 'Trips'],
			['/settings', 'Settings'],
			['/spending', 'Spending'],
			['/spending/tags', 'Categories and tags']
		]) {
			await go(page, path);
			const h = page.locator('.page-title').first();
			await h.waitFor();
			if (title && (await h.textContent()).trim() !== title) throw new Error(`${path} shows "${await h.textContent()}"`);
		}
		if (haja.errors.length) throw new Error(haja.errors.join(' | '));
	});

	await step('add a task', async () => {
		await go(page, '/tasks');
		await page.getByRole('button', { name: 'New task' }).click();
		await page.getByLabel('What needs doing').fill(`Smoke task ${stamp}`);
		await page.getByRole('button', { name: 'Save' }).click();
		await page.getByText(`Smoke task ${stamp}`).first().waitFor({ timeout: 5000 });
	});

	await step('card numbers are refused', async () => {
		await page.getByRole('button', { name: 'New task' }).click();
		await page.getByLabel('What needs doing').fill('Pay with 4111 1111 1111 1111');
		await page.getByRole('button', { name: 'Save' }).click();
		await page.locator('.error[role=alert]').waitFor({ timeout: 5000 });
		await page.getByRole('button', { name: 'Cancel' }).click();
	});

	await step('grocery syncs to the other phone', async () => {
		const mira = await signIn(browser, 'Mira');
		await go(mira.page, '/grocery');
		await go(page, '/grocery');
		await page.getByLabel('Add an item').fill(`2 x smokefruit${stamp}`);
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await mira.page.getByText(`Smokefruit${stamp}`, { exact: false }).first().waitFor({ timeout: 15000 });
		await mira.page.close();
	});

	await step('mark a fee paid, then undo', async () => {
		await go(page, '/fees');
		await page.locator('.totals').waitFor();
		const before = await page.locator('.fee.paid').count();
		await page.getByRole('button', { name: 'Mark paid' }).first().click();
		await page.locator('.toast').getByText('marked paid').waitFor();
		await page.waitForFunction((n) => document.querySelectorAll('.fee.paid').length > n, before);
		await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
		await page.waitForFunction((n) => document.querySelectorAll('.fee.paid').length === n, before, { timeout: 5000 });
	});

	await step('trip date picker counts school days', async () => {
		await go(page, '/trips');
		await page.getByRole('button', { name: 'New trip' }).click();
		// January 2027: Term I starts Mon 4 Jan, so 4–8 Jan misses five school days.
		const next = page.getByRole('button', { name: 'Next month' });
		for (let i = 0; i < 24 && !(await page.locator('.cal-nav .label').textContent()).includes('January 2027'); i++) await next.click();
		await page.getByRole('button', { name: /^4 Jan 2027/ }).click();
		await page.getByRole('button', { name: /^8 Jan 2027/ }).click();
		await page.getByText('Misses 5 school days.').waitFor({ timeout: 3000 });
		await page.getByRole('button', { name: 'Cancel' }).click();
	});

	await step('import a bank file, then the same file again', async () => {
		const d = new Date();
		const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
		const csv = `Date,Description,Amount\n${date},SMOKE CAFE ${stamp},-12.30\n${date},NTUC FAIRPRICE ${stamp},-45.10\n`;
		const file = { name: 'smoke.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
		for (const expected of ['2 added', '0 added, 2 already there']) {
			await go(page, '/spending/import');
			await page.locator('input[type=file]').setInputFiles(file);
			await page.getByRole('button', { name: 'Import 2 transactions' }).click();
			await page.locator('.toast').getByText(expected).waitFor({ timeout: 15000 });
		}
		await page.getByText(`NTUC FAIRPRICE ${stamp}`).first().waitFor();
	});

	await browser.close();
	console.log(failures ? `\n${failures} failed` : '\nall passed');
	process.exit(failures ? 1 : 0);
})();
