import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["stored/plain.page"];

// Nothing of the browser's own here: the server is asked for this page
// once the layout's before-load of the browser has let it be.
export function serverLoad() {
	return { from: "the server" };
}

export default function PlainPage(props: Level["props"]) {
	return (
		<main>
			<p id="plain">Plainly from {props.from}</p>
		</main>
	);
}
