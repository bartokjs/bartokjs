import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { hold } from "../../hold.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { PROVERB, proverb } from "./proverb.ts";

type Level = Levels["plugin/streamed.page"];

export const head: Level["head"] = { title: "A query that streams" };

// The query is begun, and nobody waits for it: the document is on its way
// while it is asked, and a part of the page waits for it. The client is the
// request's, which the plugin's hooks made. For a document alone: the
// browser asks for the query itself after a navigation.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	if (!ctx.request.path.startsWith("/_app/data/")) {
		// Where the tests cannot be heard (`hold.ts`).
		const limit = ctx.request.adapter.name === "fastly" ? 3_000 : undefined;
		// What it fails with is the query's, for the part that reads it.
		void ctx.queries
			.query({
				queryKey: ["proverb"],
				queryFn: async () => {
					await hold(limit);
					return PROVERB;
				},
			})
			.catch(() => {});
	}

	return {};
}

export default function StreamedQueryPage() {
	return (
		<main>
			<h1>A query that streams</h1>
			<Suspense fallback={<p id="proverb-waiting">Asking.</p>}>
				<Proverb />
			</Suspense>
		</main>
	);
}

// With the plugin's client around the page: on the server the query that
// the load began, in the browser what the server sent of it.
function Proverb() {
	const { data } = useSuspenseQuery({
		queryKey: ["proverb"],
		queryFn: ({ signal }) => proverb(undefined, { signal }),
	});

	return <p id="proverb">{data}</p>;
}
