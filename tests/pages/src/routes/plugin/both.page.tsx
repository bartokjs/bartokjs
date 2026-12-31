import { useSuspenseQuery } from "@tanstack/react-query";
import { client as browsers } from "../../plugins/queries/browser.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { told } from "../both/told.ts";

type Level = Levels["plugin/both.page"];

export const head: Level["head"] = { title: "A load that fills the client" };

// A load of both sides that fills the query client of its side and returns
// nothing: the request's own on the server, whose queries the plugin sends
// with the document, and the browser's for a navigation, which asks the
// server only when what it has is stale.
export async function load(c: Level["load"]) {
	const client = c.ctx ? c.ctx.queries : browsers;
	await client.query({
		queryKey: ["told", "both"],
		queryFn: ({ signal }) => told.run(c, { text: "cached" }, { signal }),
	});

	return {};
}

export default function FilledPage() {
	// It has its data on both sides, so it asks nobody.
	const { data } = useSuspenseQuery({
		queryKey: ["told", "both"],
		queryFn: ({ signal }) => told({ text: "cached" }, { signal }),
	});

	return (
		<main>
			<p id="cached">
				{data.said} from {data.from}
			</p>
		</main>
	);
}
