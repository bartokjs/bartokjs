import { NO_MATCH } from "@bartokjs/pages";
import type { Levels } from "../../../../routes.react.gen.ts";

type Level = Levels["both/passed/kept/[id].page"];

// A load of the browser that declines. The server renders the page, since
// nothing of it declines there, and the browser shows the next page in its
// place once it has taken this one over. After a navigation the page is
// never shown.
export function clientLoad(c: Level["clientLoad"]) {
	if (c.params.id === "0") return NO_MATCH;
	return { kept: c.params.id };
}

export default function KeptPage(props: Level["props"]) {
	return (
		<main>
			<p id="kept">{`Kept ${"kept" in props ? props.kept : "by the server"}`}</p>
		</main>
	);
}
