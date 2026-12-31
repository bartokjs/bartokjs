import { loaded, NO_MATCH, rewrite } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["books/[id].page"];

// A load of both sides, in an app that has one side: it is the browser's
// every time, for the document as for a navigation, and has no context.
// It leaves one book to the next page at the address, and shows another
// book's page for one, as a route of a server would.
export function load(c: Level["load"]) {
	if (c.params.id === "0") return NO_MATCH;
	if (c.params.id === "9") return rewrite("/books/7");

	const title = c.params.id === "7" ? "Dune" : "Emma";
	return loaded(
		{ title, side: c.ctx ? "server" : "browser", shelf: c.locals.shelf },
		// For the layout around the page.
		{ common: { section: `Books: ${title}` } },
	);
}

export const head: Level["head"] = (props) => ({ title: props.title });

export default function Book(props: Level["props"]) {
	return (
		<>
			<h1>
				Book: {props.title}, loaded in the {props.side}
			</h1>
			<p id="shelf">{`On ${props.shelf} shelf`}</p>
		</>
	);
}
