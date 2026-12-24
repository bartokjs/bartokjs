import { createMemo } from "solid-js";
import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Held | Pages with Solid" };

const wait = () =>
	new Promise<string>((resolve) =>
		setTimeout(() => resolve("Here after half a second."), 500),
	);

/**
 * A page that waits with nothing to show in the meantime. On the server
 * the document is sent when it is there. In the browser the page before
 * it stays until then.
 */
export default function HeldPage() {
	const text = createMemo(() => wait());

	return (
		<main>
			<h1>Held</h1>
			<p id="held">{text()}</p>
		</main>
	);
}
