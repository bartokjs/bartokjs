import { useRefetch } from "@bartokjs/react";
import type { Levels } from "../../../../routes.react.gen.ts";

type Level = Levels["both/passed/before/(before).page"];

// A load of both sides under a before-load of both sides: it has what that
// returned where both ran, the server for a document and the browser for
// a navigation.
export function load(c: Level["load"]) {
	const { asked, side, runs, say } = c.locals;
	return {
		asked,
		before: side,
		runs,
		side: c.ctx ? "server" : "browser",
		said: say("made"),
	};
}

export default function BeforePage(props: Level["props"]) {
	const { refetch } = useRefetch();
	return (
		<main>
			<p id="before-ran">
				{`The before-load ran on the ${props.before} and asked from ${props.asked}, and the load on the ${props.side}: ${props.said}`}
			</p>
			<p id="before-runs">{`Run ${props.runs}`}</p>
			<button id="before-again" onClick={() => void refetch()}>
				Again
			</button>
		</main>
	);
}
