import { NO_MATCH, rewrite } from "@bartokjs/pages";
import type { Levels } from "../../../../routes.react.gen.ts";

type Level = Levels["both/passed/thing/[id].page"];

// A load of both sides that sends the lookup on, as a route of the server
// does: to the next page at the path for one thing, and to another path
// for another. The server does so for a document, and the browser for a
// navigation, where the address stays as it is.
export function load(c: Level["load"]) {
	if (c.params.id === "0") return NO_MATCH;
	if (c.params.id === "9") return rewrite("/both/passed/target");
	return { thing: c.params.id, side: c.ctx ? "server" : "browser" };
}

export default function ThingPage(props: Level["props"]) {
	return (
		<main>
			<p id="thing">{`Thing ${props.thing}, loaded on the ${props.side}`}</p>
		</main>
	);
}
