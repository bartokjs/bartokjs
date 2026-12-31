import { useSuspenseQuery } from "@tanstack/react-query";
import { Suspense } from "react";
import { client as browsers } from "../../plugins/queries/browser.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { told } from "../both/told.ts";

type Level = Levels["plugin/begun.page"];

export const head: Level["head"] = { title: "A load that begins a query" };

// A load of both sides that begins a query and does not wait for it: the
// page is on its way while the query is asked, and a part of the page
// waits for it. On the server the plugin sends the query with that part,
// and in the browser the part shows what it waits with until then.
export function load(c: Level["load"]) {
	const client = c.ctx ? c.ctx.queries : browsers;
	// What it fails with is the query's, for the part that reads it.
	void client
		.query({
			queryKey: ["told", "begun"],
			queryFn: ({ signal }) =>
				told.run(c, { text: "begun by the load" }, { signal }),
		})
		.catch(() => {});

	return {};
}

export default function BegunPage() {
	return (
		<main>
			<h1>A load that begins a query</h1>
			<Suspense fallback={<p id="begun-waiting">Asking.</p>}>
				<Begun />
			</Suspense>
		</main>
	);
}

// The query that the load began, on either side: this function of its own
// asks nobody, which its text would show.
function Begun() {
	const { data } = useSuspenseQuery({
		queryKey: ["told", "begun"],
		queryFn: ({ signal }) =>
			told({ text: "begun by the component" }, { signal }),
	});

	return (
		<p id="begun">
			{data.said} from {data.from}
		</p>
	);
}
