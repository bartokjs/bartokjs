import { serverQuery } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";
import { parentOf } from "bartokjs/fetch";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/shelf/[shelf].page"];

// A query of this page, which has the page's parameter: whoever calls it
// says for which page.
const stock = serverQuery((ctx: Level["ctx"]) => ({
	shelf: ctx.params.shelf,
	from: parentOf(ctx.request) ? "the server" : "the browser",
}));

// Given the load's own argument, the query is called for the page that
// is loaded. In the browser that is not the page that is shown while a
// navigation is on its way: from another shelf it would have that one's
// parameter, and from any other page it could not be called at all.
export async function load(c: Level["load"]) {
	return { stock: await stock.run(c) };
}

export default function ShelfPage(props: Level["props"]) {
	const other = props.stock.shelf === "a" ? "b" : "a";
	return (
		<main>
			<p id="stock">
				Shelf {props.stock.shelf} from {props.stock.from}
			</p>
			<Link id="other" href={`/both/shelf/${other}`}>
				The other shelf
			</Link>
		</main>
	);
}
