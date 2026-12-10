import { guessCategory, isCategory, parseGrocery, type GroceryItem } from '../../src/lib/core/grocery';
import { all, first, insert, run, update } from '../db';
import { logChange, requireMember, type Ctx } from '../context';
import { ensureNotSensitive, UserError, type Body } from '../http';

export function listGrocery(ctx: Ctx): Promise<GroceryItem[]> {
	return all<GroceryItem>(ctx.db, 'SELECT * FROM grocery_items ORDER BY name COLLATE NOCASE');
}

/** '2 x milk'. An item already in Recent is put back instead of added twice. */
export async function addGrocery(ctx: Ctx, text: string, category?: unknown): Promise<GroceryItem | null> {
	const me = requireMember(ctx);
	let { name, quantity } = parseGrocery(String(text ?? '').slice(0, 120));
	if (!name) return null;
	ensureNotSensitive(name, 'name');
	name = name.slice(0, 80);
	quantity = quantity.slice(0, 30);
	const existing = await first<GroceryItem>(ctx.db, 'SELECT * FROM grocery_items WHERE lower(name) = lower(?)', name);
	let id: number;
	if (existing) {
		id = existing.id;
		await update(ctx.db, 'grocery_items', id, {
			isChecked: false,
			checkedAt: null,
			quantity: quantity || existing.quantity,
			addedById: me.id,
			updatedAt: ctx.nowIso
		});
	} else {
		id = await insert(ctx.db, 'grocery_items', {
			name,
			quantity,
			category: isCategory(category) ? category : guessCategory(name),
			addedById: me.id,
			isChecked: false,
			isUsual: false,
			updatedAt: ctx.nowIso
		});
	}
	await logChange(ctx, 'grocery', `added ${name.toLowerCase()}`);
	return first<GroceryItem>(ctx.db, 'SELECT * FROM grocery_items WHERE id = ?', id);
}

/** Body: isChecked?, category?, isUsual? */
export async function changeGrocery(ctx: Ctx, id: number, b: Body): Promise<void> {
	const me = requireMember(ctx);
	const item = await first<GroceryItem>(ctx.db, 'SELECT * FROM grocery_items WHERE id = ?', id);
	if (!item) return;
	const patch: Record<string, unknown> = { updatedAt: ctx.nowIso };
	let summary: string | null = null;
	if (typeof b.isChecked === 'boolean') {
		patch.isChecked = b.isChecked;
		patch.checkedAt = b.isChecked ? ctx.nowIso : null;
		if (!b.isChecked) patch.addedById = me.id;
		summary = `${b.isChecked ? 'ticked' : 're-added'} ${item.name.toLowerCase()}`;
	}
	if (b.category !== undefined) {
		if (!isCategory(b.category)) throw new UserError('Pick a category from the list.');
		patch.category = b.category;
	}
	if (typeof b.isUsual === 'boolean') patch.isUsual = b.isUsual;
	await update(ctx.db, 'grocery_items', id, patch);
	await logChange(ctx, 'grocery', summary);
}

/** After shopping: removes ticked items. Usual items stay in Recent for one-tap re-add. */
export async function clearChecked(ctx: Ctx): Promise<number> {
	const r = await run(ctx.db, 'DELETE FROM grocery_items WHERE is_checked = 1 AND is_usual = 0');
	await logChange(ctx, 'grocery', 'cleared ticked items');
	return r.meta.changes ?? 0;
}

export async function deleteGrocery(ctx: Ctx, id: number): Promise<void> {
	await run(ctx.db, 'DELETE FROM grocery_items WHERE id = ?', id);
	await logChange(ctx, 'grocery');
}
