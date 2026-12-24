import { createSignal, Show } from "solid-js";
import { isServer } from "@solidjs/web";
import type { BoundaryHead, BoundaryProps, HeadOf } from "@bartokjs/pages";
import { Link, useLocation } from "../../renderer/index.ts";

export const head: HeadOf = { title: "Crash | Pages with Solid" };

export const boundaryHead: BoundaryHead = {
	title: "Crashed | Pages with Solid",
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
export default function CrashPage() {
	const [thrown, setThrown] = createSignal(false);
	// The page's own address, from its first render: also while the page
	// before it is still on the screen.
	const location = useLocation();
	const now = () => !isServer && location.current.searchParams.has("now");

	return (
		<main>
			<h1>Crash</h1>
			<p>
				<button id="throw" onClick={() => setThrown(true)}>
					Throw
				</button>{" "}
				<Link href="/crash?now">A page that throws when it is rendered.</Link>
			</p>
			<Show when={thrown() || now()}>
				<Thrower />
			</Show>
		</main>
	);
}
