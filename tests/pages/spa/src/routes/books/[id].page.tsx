import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["books/[id].page"];

// A load of both sides, in an app that has one side: it is the browser's
// every time, for the document as for a navigation, and has no context.
export function load(c: Level["load"]) {
	return {
		title: c.params.id === "7" ? "Dune" : "Emma",
		side: c.ctx ? "server" : "browser",
	};
}

export const head: Level["head"] = (props) => ({ title: props.title });

export default function Book(props: Level["props"]) {
	return (
		<h1>
			Book: {props.title}, loaded in the {props.side}
		</h1>
	);
}
