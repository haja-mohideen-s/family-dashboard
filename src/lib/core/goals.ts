import { parts, ymd, type IsoDate } from './dates';

export type GoalCategory = 'family' | 'education' | 'home' | 'health' | 'finance';
export const GOAL_CATEGORIES: GoalCategory[] = ['family', 'education', 'home', 'health', 'finance'];
export const GOAL_CATEGORY_NAMES: Record<GoalCategory, string> = {
	family: 'Family',
	education: 'Education',
	home: 'Home',
	health: 'Health',
	finance: 'Finance'
};

export interface Milestone {
	id: number;
	goalId: number;
	title: string;
	targetDate: IsoDate | null;
	isDone: boolean;
	doneAt: string | null;
	sortOrder: number;
}

export interface Goal {
	id: number;
	title: string;
	/** null = the whole family. */
	ownerMemberId: number | null;
	category: GoalCategory;
	targetDate: IsoDate | null;
	why: string;
	reviewDate: IsoDate | null;
	milestones: Milestone[];
}

/** Done ÷ total; null when there are no milestones. */
export function goalProgress(g: Pick<Goal, 'milestones'>): number | null {
	if (g.milestones.length === 0) return null;
	return g.milestones.filter((m) => m.isDone).length / g.milestones.length;
}

/** The earliest milestone not yet done. */
export function nextMilestone(g: Pick<Goal, 'milestones'>): Milestone | undefined {
	return g.milestones
		.filter((m) => !m.isDone)
		.sort((a, b) => {
			const da = a.targetDate ?? '9999-12-31';
			const db = b.targetDate ?? '9999-12-31';
			return da !== db ? (da < db ? -1 : 1) : a.sortOrder - b.sortOrder;
		})[0];
}

/** Quarterly reviews on 1 Jan, 1 Apr, 1 Jul and 1 Oct: the first after `today`. */
export function nextReview(today: IsoDate): IsoDate {
	const [y] = parts(today);
	for (const m of [1, 4, 7, 10]) {
		const d = ymd(y, m, 1);
		if (d > today) return d;
	}
	return ymd(y + 1, 1, 1);
}

export function isReviewDay(today: IsoDate): boolean {
	const [, m, d] = parts(today);
	return d === 1 && [1, 4, 7, 10].includes(m);
}
