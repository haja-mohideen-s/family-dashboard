import { isHexColour, type Member } from '../../src/lib/core/members';
import { all, first, insertStmt, update } from '../db';
import { logChange, type Ctx } from '../context';
import { optStr, str, UserError, type Body } from '../http';

export function listMembers(ctx: Ctx): Promise<Member[]> {
	return all<Member>(ctx.db, 'SELECT * FROM members ORDER BY sort_order, id');
}

export function getMember(ctx: Ctx, id: number): Promise<Member | null> {
	return first<Member>(ctx.db, 'SELECT * FROM members WHERE id = ?', id);
}

export function findAdultByEmail(ctx: Ctx, email: string): Promise<Member | null> {
	return first<Member>(ctx.db, "SELECT * FROM members WHERE role = 'adult' AND google_email = ?", email.trim().toLowerCase());
}

export async function isSetUp(ctx: Ctx): Promise<boolean> {
	return (await first(ctx.db, "SELECT id FROM members WHERE role = 'adult' AND google_email IS NOT NULL LIMIT 1")) !== null;
}

function readMember(b: Body, sortOrder: number): Omit<Member, 'id'> {
	const role = b.role === 'adult' ? 'adult' : 'child';
	const name = str(b, 'name', 40);
	const colour = str(b, 'colour', 7);
	const email = str(b, 'googleEmail', 200).toLowerCase();
	if (!name) throw new UserError('Give every member a name.');
	if (role === 'adult' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new UserError(`${name} needs the Google email they sign in with.`);
	if (!isHexColour(colour)) throw new UserError('Pick a colour from the list.');
	return {
		name,
		colour: colour.toUpperCase(),
		role,
		googleEmail: role === 'adult' ? email : null,
		schoolLevel: role === 'child' ? optStr(b, 'schoolLevel', 20) : null,
		sortOrder
	};
}

/** First run: creates the family. Only allowed while there are no members. */
export async function setUpFamily(ctx: Ctx, list: Body[]): Promise<void> {
	if (await first(ctx.db, 'SELECT id FROM members LIMIT 1')) throw new UserError('The family is already set up.');
	if (!Array.isArray(list) || list.length === 0 || list.length > 10) throw new UserError('Add the family members.');
	const members = list.map((b, i) => readMember(b, i));
	if (!members.some((m) => m.role === 'adult')) throw new UserError('Add at least one adult.');
	const colours = new Set(members.map((m) => m.colour));
	if (colours.size !== members.length) throw new UserError('Give each person their own colour.');
	await ctx.db.batch(members.map((m) => insertStmt(ctx.db, 'members', { ...m })));
	await logChange(ctx, 'members');
}

export async function updateMember(ctx: Ctx, id: number, b: Body): Promise<void> {
	const m = await getMember(ctx, id);
	if (!m) throw new UserError('That member no longer exists.', 404);
	const edited = readMember({ ...b, role: m.role, googleEmail: b.googleEmail ?? m.googleEmail }, m.sortOrder);
	const clash = await first(ctx.db, 'SELECT id FROM members WHERE id <> ? AND colour = ?', id, edited.colour);
	if (clash) throw new UserError('Someone else already has that colour.');
	await update(ctx.db, 'members', id, { name: edited.name, colour: edited.colour, schoolLevel: edited.schoolLevel, googleEmail: edited.googleEmail });
	await logChange(ctx, 'members');
}
