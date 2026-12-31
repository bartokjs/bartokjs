import { Link } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["stored/cached.page"];

export function serverLoad() {
	return { from: "the server" };
}

// Every level of this page that has something of the server has a load
// of the browser, so the server is asked only when this asks: as a cache
// would have it, unless something fresh is wanted.
export function clientLoad(context: Level["clientLoad"]) {
	return context.url.searchParams.has("fresh")
		? context.serverData()
		: { from: "the browser" };
}

export default function CachedPage(props: Level["props"]) {
	return (
		<main>
			<p id="from">From {props.from}</p>
			<Link id="to-fresh" href="/stored/cached?fresh">
				Fresh
			</Link>
		</main>
	);
}
