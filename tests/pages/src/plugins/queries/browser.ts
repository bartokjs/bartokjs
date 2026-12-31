// The plugin's half for the browser: one client for as long as the document
// is there, filled with what the server sends of its own client's queries,
// before the page is taken over and while the rest of it comes.
import {
	hydrate,
	QueryClient,
	QueryClientProvider,
	type DehydratedState,
} from "@tanstack/react-query";
import type { ClientHooks } from "@bartokjs/pages/client";

type Sent = { push(state: DehydratedState): unknown };

/**
 * The browser's client. A load of both sides fills it for a navigation, as
 * it fills the request's own on the server: nothing of the server imports
 * this but such a page, which leaves it alone there.
 */
export const client = new QueryClient({
	defaultOptions: { queries: { staleTime: 60_000, retry: false } },
});

/** Returns the hooks, for the list of the window that the options name. */
export default function hooks(options: { name: string }): ClientHooks {
	const windowWith = window as unknown as Record<string, Sent | undefined> & {
		navigations?: string[];
	};

	return {
		beforeStart() {
			// What came before this ran, and then whatever comes, as it comes.
			const waiting = (windowWith[options.name] ?? []) as DehydratedState[];
			for (const state of waiting) hydrate(client, state);
			windowWith[options.name] = { push: (state) => hydrate(client, state) };
		},
		wrap: { component: QueryClientProvider, props: { client } },
		// For the tests: the pages that were on the screen.
		onNavigation(url) {
			(windowWith.navigations ??= []).push(url.pathname + url.search);
		},
	};
}
