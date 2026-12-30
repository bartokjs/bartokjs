import { Link, useRefetch } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

export const head: Levels["plugin/(plugin).page"]["head"] = {
	title: "A plugin",
};

export function serverLoad() {
	return { loaded: Date.now() };
}

/** Where the tests start, to go to the page with the query by a link. */
export default function PluginPage(
	props: Levels["plugin/(plugin).page"]["props"],
) {
	const { refetch } = useRefetch();

	return (
		<main>
			<h1>A plugin of the app</h1>
			<p id="loaded">{props.loaded}</p>
			<button id="again" onClick={() => void refetch()}>
				Again
			</button>
			<Link id="to-streamed" href="/plugin/streamed">
				A query that streams
			</Link>
			<Link id="to-called" href="/plugin/called/beta">
				A query that the server calls
			</Link>
			<Link id="to-plain" href="/plugin/plain">
				Queries that are called plainly
			</Link>
		</main>
	);
}
