// The plugin's half for the browser: one client for as long as the document
// is there, filled with what the server sends of its own client's queries,
// before the page is taken over and while the rest of it comes.
import {
	hydrate,
	QueryClient,
	type DehydratedState,
} from "@tanstack/react-query";
import type { ClientHooks } from "@bartokjs/pages/client";
import { Queries } from "./provider.tsx";

type Sent = { push(state: DehydratedState): unknown };

/**
 * The plugin's service for the browser: the browser's client, made once
 * when the app starts. A load of both sides fills it for a navigation, as
 * it fills the request's own on the server, by the same name
 * (`services.queries`).
 */
export const services = () => ({
	queries: new QueryClient({
		defaultOptions: { queries: { staleTime: 60_000, retry: false } },
	}),
});

/** Returns the hooks, for the list of the window that the options name. */
export default function hooks(options: {
	name: string;
}): ClientHooks<unknown, ReturnType<typeof services>> {
	const windowWith = window as unknown as Record<string, Sent | undefined> & {
		navigations?: string[];
	};

	return {
		beforeStart({ services }) {
			const client = services.queries;
			// What came before this ran, and then whatever comes, as it comes.
			const waiting = (windowWith[options.name] ?? []) as DehydratedState[];
			for (const state of waiting) hydrate(client, state);
			windowWith[options.name] = { push: (state) => hydrate(client, state) };
		},
		wrap: { component: Queries, props: {} },
		// For the tests: the pages that were on the screen.
		onNavigation(url) {
			(windowWith.navigations ??= []).push(url.pathname + url.search);
		},
	};
}
