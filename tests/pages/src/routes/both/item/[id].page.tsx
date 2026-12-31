import { useRefetch } from "@bartokjs/react";
import type { Levels } from "../../../routes.react.gen.ts";
import { told } from "../told.ts";

type Level = Levels["both/item/[id].page"];

// How many times this ran where the page is: the browser's own count.
let runs = 0;

// A load of both sides, and the level's only one. The server runs it for
// a document, with the request's context, and the browser for a
// navigation, with none: the query that it calls is asked from inside the
// app on the one side and over the network on the other, by the same line.
export async function load(c: Level["load"]) {
	return {
		item: await told.run(c, { text: `item ${c.params.id}` }),
		side: c.ctx ? "server" : "browser",
		search: c.url.search,
		runs: ++runs,
	};
}

export const head: Level["head"] = (props) => ({ title: props.item.said });

export default function ItemPage(props: Level["props"]) {
	const { refetch } = useRefetch();
	return (
		<main>
			<p id="item">
				{props.item.said} at {props.item.at.getTime()} from {props.item.from}
			</p>
			<p id="side">
				Loaded on the {props.side}
				{props.search && ` with ${props.search}`}
			</p>
			<p id="runs">Run {props.runs}</p>
			<button id="again" onClick={() => void refetch()}>
				Again
			</button>
		</main>
	);
}
