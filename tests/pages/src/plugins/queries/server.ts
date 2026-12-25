// A plugin of the app's own, with what a plugin can have beside pages
// (`vite.config.ts` names these to the pages): TanStack Query for every
// page, with a client for each request, and the queries that settle while
// a page streams sent to the browser as they do.
import {
	dehydrate,
	QueryClient,
	QueryClientProvider,
} from "@tanstack/react-query";
import { chain, plugin, text } from "bartokjs";
import type { ServerRender } from "@bartokjs/pages";

/**
 * Before the hooks of every level: a client of the request's own, which a
 * load can fill, or begin to.
 */
export const hooks = chain().derive(
	"queries",
	() =>
		new QueryClient({
			defaultOptions: { queries: { staleTime: 60_000, retry: false } },
		}),
);

/** A route beside the pages. */
export const routes = plugin().get("/plugin/ping", () =>
	text("pong from the plugin"),
);

/**
 * For each document: the client around the page, and before each part of
 * the page that is sent, the queries that have their data since the last
 * one. They are given to a list of the window, by the name in the options,
 * which the plugin's half for the browser reads.
 *
 * What it writes has the nonce of the document's content security policy,
 * where the request has one: a policy with a nonce lets nothing else run.
 */
export function render(options: {
	name: string;
}): ServerRender<{ queries: QueryClient }> {
	return (ctx, { nonce }) => {
		const client = ctx.queries;
		const sent = new Set<string>();
		const nonced = nonce === undefined ? "" : ` nonce="${nonce}"`;

		return {
			wrap: { component: QueryClientProvider, props: { client } },
			beforeFlush() {
				const fresh = client
					.getQueryCache()
					.getAll()
					.filter(
						(query) =>
							query.state.status === "success" && !sent.has(query.queryHash),
					);
				if (fresh.length === 0) return;
				for (const query of fresh) sent.add(query.queryHash);

				const state = dehydrate(client, {
					shouldDehydrateQuery: (query) => fresh.includes(query),
				});
				// In a script: nothing of it may end the script.
				const json = JSON.stringify(state).replace(/</g, "\\u003c");
				// With an element that is no script, as a plugin with styles or
				// icons would write between two parts: the page is taken over
				// all the same.
				return (
					`<style data-sent-with="${fresh.length}"${nonced}>#proverb{font-style:italic}</style>` +
					`<script${nonced}>(self.${options.name}??=[]).push(${json})</script>`
				);
			},
		};
	};
}
