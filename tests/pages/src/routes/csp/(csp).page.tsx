import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import { hold } from "../../hold.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { PROVERB, proverb } from "../plugin/proverb.ts";

type Level = Levels["csp/(csp).page"];

export const head: Level["head"] = { title: "A policy with a nonce" };

// A query that is begun and not waited for, as on `/plugin/streamed`: so
// the page streams where the renderer can, with a script of the renderer's
// that puts the part into its place, and with what the app's plugin writes
// before that part, a script and a style. Each of them needs the nonce.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	if (!ctx.request.path.startsWith("/_app/data/")) {
		// Where the tests cannot be heard (`hold.ts`).
		const limit = ctx.request.adapter.name === "fastly" ? 3_000 : undefined;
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

export default function CspPage() {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1>A policy with a nonce</h1>
			<button id="csp-count" onClick={() => setCount(count + 1)}>
				Clicked {count}
			</button>
			<Suspense fallback={<p id="proverb-waiting">Asking.</p>}>
				<Proverb />
			</Suspense>
		</main>
	);
}

function Proverb() {
	const { data } = useSuspenseQuery({
		queryKey: ["proverb"],
		queryFn: ({ signal }) => proverb(undefined, { signal }),
	});

	return <p id="proverb">{data}</p>;
}
