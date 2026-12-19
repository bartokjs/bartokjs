// A page of which a part waits: what the pages of `src/routes/stream` are
// made of.
import { Suspense, use, useState } from "react";
import type { BaseContext } from "bartokjs";
import { hold } from "./hold.ts";

export const SLOW = "This part was there later.";

/** What the page's load gives: which wait is this page's, and how long. */
export interface SlowData {
	wait: string;
	limit: number | undefined;
}

/** The load of such a page: a wait of its own for every request. */
export function slowLoad(ctx: BaseContext): SlowData {
	return {
		wait: crypto.randomUUID(),
		// Where the tests cannot be heard (`hold.ts`).
		limit: ctx.request.adapter.name === "fastly" ? 3_000 : undefined,
	};
}

// One wait for each name, on the server and in the browser: a component
// that waited is rendered again from its start, and has to find the wait
// that it began. On the server it is for the tests to end (`hold.ts`), in
// the browser it is a moment.
const waits = new Map<string, Promise<string>>();

function later({ wait, limit }: SlowData): Promise<string> {
	let waiting = waits.get(wait);
	if (!waiting) {
		waiting = (
			typeof document === "undefined"
				? hold(limit)
				: new Promise<void>((resolve) => setTimeout(resolve, 200))
		).then(() => SLOW);
		waits.set(wait, waiting);
	}

	return waiting;
}

function Slow(props: SlowData) {
	return <p id="slow">{use(later(props))}</p>;
}

/** The page: a part that is there at once, a button, and a part that waits. */
export function SlowParts(props: SlowData) {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1>A part that waits</h1>
			<p>This part was there at once.</p>
			<button id="count" onClick={() => setCount((count) => count + 1)}>
				Clicked: {count}
			</button>
			<Suspense fallback={<p id="fallback">Waiting for the part.</p>}>
				<Slow {...props} />
			</Suspense>
		</main>
	);
}

/** A part that throws where there is no document: on the server. */
export function BrokenParts() {
	return (
		<main>
			<h1>A part that goes wrong on the server</h1>
			<p>This part is fine.</p>
			<Suspense fallback={<p id="fallback">Not here yet.</p>}>
				<OnlyInTheBrowser />
			</Suspense>
		</main>
	);
}

function OnlyInTheBrowser() {
	if (typeof document === "undefined") {
		throw new Error("Thrown by a part on the server, for the tests");
	}

	return <p id="broken">This part was rendered in the browser.</p>;
}
