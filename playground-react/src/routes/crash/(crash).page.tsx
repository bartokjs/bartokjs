import { useState } from "react";
import type { BoundaryHead, BoundaryProps, HeadOf } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";
import type { Levels } from "../../routes.gen.ts";

// Whether the page is to throw while the browser renders it.
export function serverLoad(ctx: Levels["crash/(crash).page"]["ctx"]) {
	return { now: ctx.request.queryString === "?now" };
}

export const head: HeadOf = { title: "Crash | Pages with React" };

export const boundaryHead: BoundaryHead = {
	title: "Crashed | Pages with React",
};

/**
 * What is shown in the page's place when it throws while it is rendered in
 * the browser: the root layout stays, and the address does too.
 */
export function Boundary(props: BoundaryProps) {
	return (
		<main>
			<h1 id="crashed">Crashed ({props.status})</h1>
			<p id="thrown">
				{props.error instanceof Error ? props.error.message : "No error"}
			</p>
			<p>
				<Link href="/crash">Try the page again.</Link>
			</p>
		</main>
	);
}

function Thrower(): never {
	throw new Error("Thrown while rendering in the browser");
}

/**
 * A page that throws in the browser: when its button is clicked, or at
 * once, while the browser renders it, when its address says so. The server
 * renders it either way.
 */
export default function CrashPage(
	props: Levels["crash/(crash).page"]["props"],
) {
	const [thrown, setThrown] = useState(false);
	const now = props.now && typeof document === "object";

	return (
		<main>
			<h1>Crash</h1>
			<p>
				<button id="throw" onClick={() => setThrown(true)}>
					Throw
				</button>{" "}
				<Link href="/crash?now">A page that throws when it is rendered.</Link>
			</p>
			{(thrown || now) && <Thrower />}
		</main>
	);
}
