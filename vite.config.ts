import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		sveltekit({
			// A client-rendered app: every route falls back to index.html and the Worker serves it.
			adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', strict: false })
		})
	],
	server: {
		// `npm run dev:ui` talks to `wrangler dev` for the API.
		proxy: { '/api': 'http://localhost:8787', '/auth': 'http://localhost:8787' }
	},
	test: {
		include: ['tests/**/*.test.ts']
	}
});
