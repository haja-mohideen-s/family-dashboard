export const GROCERY_CATEGORIES = [
	'Produce',
	'Meat and fish',
	'Dairy and eggs',
	'Bakery',
	'Pantry',
	'Frozen',
	'Drinks',
	'Household',
	'Personal care'
] as const;
export type GroceryCategory = (typeof GROCERY_CATEGORIES)[number];

export interface GroceryItem {
	id: number;
	name: string;
	quantity: string;
	category: GroceryCategory;
	addedById: number;
	isChecked: boolean;
	checkedAt: string | null;
	isUsual: boolean;
	updatedAt: string;
}

const KEYWORDS: [GroceryCategory, string[]][] = [
	['Dairy and eggs', ['milk', 'egg', 'cheese', 'cheddar', 'yoghurt', 'yogurt', 'butter', 'cream']],
	['Produce', ['apple', 'banana', 'orange', 'grape', 'pear', 'mango', 'papaya', 'kai lan', 'kailan', 'bok choy', 'spinach', 'lettuce', 'tomato', 'onion', 'garlic', 'ginger', 'potato', 'carrot', 'cucumber', 'chilli', 'lime', 'lemon', 'veg', 'fruit', 'avocado', 'broccoli']],
	['Meat and fish', ['chicken', 'beef', 'mutton', 'lamb', 'fish', 'salmon', 'prawn', 'sotong', 'mince', 'sausage']],
	['Bakery', ['bread', 'bun', 'roti', 'loaf', 'croissant', 'cake', 'wrap']],
	['Frozen', ['frozen', 'ice cream', 'nuggets', 'dumpling']],
	['Drinks', ['juice', 'coffee', 'tea', 'milo', 'water', 'soda', 'cordial']],
	['Household', ['detergent', 'dishwashing', 'soap', 'towel', 'tissue', 'toilet', 'bin bag', 'trash bag', 'foil', 'cling', 'sponge', 'bleach', 'softener']],
	['Personal care', ['shampoo', 'toothpaste', 'toothbrush', 'sunscreen', 'plaster', 'lotion', 'deodorant', 'floss']]
];

export function guessCategory(name: string): GroceryCategory {
	const n = name.toLowerCase();
	for (const [cat, words] of KEYWORDS) if (words.some((w) => n.includes(w))) return cat;
	return 'Pantry';
}

export function isCategory(s: unknown): s is GroceryCategory {
	return typeof s === 'string' && (GROCERY_CATEGORIES as readonly string[]).includes(s);
}

const LEADING = /^\s*(\d+(?:\.\d+)?\s*(?:x|kg|g|l|ml|pack|packs|pcs|tray|trays|bunch|rolls|loaf|loaves)?)\s+(.+)$/i;
const TRAILING = /^(.+?)\s+(?:x\s*)?(\d+(?:\.\d+)?\s*(?:kg|g|l|ml|pack|packs|pcs|tray|trays|bunch|rolls)?)\s*$/i;

/** '2 x milk' → { name: 'Milk', quantity: '2' }. */
export function parseGrocery(input: string): { name: string; quantity: string } {
	const text = input.trim();
	let name = text;
	let qty = '';
	const lead = LEADING.exec(text);
	const trail = lead ? null : TRAILING.exec(text);
	if (lead) [, qty, name] = lead;
	else if (trail) [, name, qty] = trail;
	qty = qty.trim().replace(/\s*x$/i, '');
	name = name.trim();
	if (name) name = name[0].toUpperCase() + name.slice(1);
	return { name, quantity: qty };
}
