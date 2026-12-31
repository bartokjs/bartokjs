import type { Levels } from "../../../../routes.react.gen.ts";

type Level = Levels["both/passed/before/served.page"];

// A page with data of the server under a before-load of both sides: the
// browser asks for the data once the before-load has let the page go on.
// A load of the server has nothing of what the before-load returned.
export function serverLoad({ locals }: Level["serverLoad"]) {
	return { has: Object.keys(locals).length > 0 ? "locals" : "no locals" };
}

export default function ServedPage(props: Level["props"]) {
	return (
		<main>
			<p id="before-served">{`Served with ${props.has}`}</p>
		</main>
	);
}
