import { loaded } from "@bartokjs/pages";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/said/load.page"];

// A load of both sides that says a value of the common data, which the
// layout above shows: the server's run says it for a document, and the
// browser's for a navigation.
export function load(c: Level["load"]) {
	return loaded(
		{ side: c.ctx ? "server" : "browser" },
		{ common: { section: "Said by a load" } },
	);
}

export default function SaidByLoadPage(props: Level["props"]) {
	return (
		<main>
			<p id="said-by">{`Loaded on the ${props.side}`}</p>
		</main>
	);
}
