import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["stored/same.page"];

const made = (where: string) => ({ made: `Made ${where}` });

// A pair that makes the same on both sides: the server for a document,
// the browser for a navigation, which asks the server for nothing. Where
// the server's is here already the browser's load returns it.
export function serverLoad() {
	return made("on the server");
}

export function clientLoad(context: Level["clientLoad"]) {
	return context.served ?? made("in the browser");
}

export default function SamePage(props: Level["props"]) {
	return (
		<main>
			<p id="made">{props.made}</p>
		</main>
	);
}
