export interface Env {
	DB: D1Database;
	ASSETS: Fetcher;
	/** Workers AI, for tagging transactions. Not used in demo mode. */
	AI?: Ai;
	DEMO_MODE?: string;
	FAMILY_CALENDAR_ID?: string;
	SCHOOL_CALENDAR_ID?: string;
	PAYMENTS_CALENDAR_ID?: string;
	HOLIDAYS_CALENDAR_ID?: string;
	// Secrets
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	GOOGLE_SERVICE_ACCOUNT_JSON?: string;
	SESSION_SECRET?: string;
	ADMIN_EMAIL?: string;
}

export const isDemo = (env: Env) => env.DEMO_MODE === 'true';
