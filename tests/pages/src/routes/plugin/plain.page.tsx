import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { motto, shout } from "../../queries.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["plugin/plain.page"];

export const head: Level["head"] = { title: "Queries that are called plainly" };

// Called as the browser calls it, without a context: the app keeps the
// request's in an `AsyncLocalStorage` (`asyncContext()`, in `shared.ts`),
// where a query finds it.
export async function serverLoad() {
	return { loaded: await shout({ text: "loaded" }) };
}

export default function PlainPage(props: Level["props"]) {
	return (
		<main>
			<h1>Queries that are called plainly</h1>
			<p id="loaded">
				{props.loaded.said} at {props.loaded.at.getTime()}
			</p>
			<Suspense fallback={<p id="motto-waiting">Asking.</p>}>
				<Motto />
			</Suspense>
		</main>
	);
}

// The same line on both sides, a moment after the document was begun: the
// store is still the request's by then.
function Motto() {
	const { data } = useSuspenseQuery({
		queryKey: ["motto", "plain"],
		queryFn: async () => {
			await new Promise((resolve) => setTimeout(resolve, 50));
			return motto();
		},
	});

	return <p id="motto">{data}</p>;
}
