import { use } from "react";
import type { HeadOf } from "@bartokjs/pages";

export const head: HeadOf = { title: "Held | Pages with React" };

// What the page waits for, kept outside it: React renders a component
// that had to wait from its start again, with no state of its own. It is
// forgotten a while after it is there, so that the next visit waits too.
let waited: Promise<string> | undefined;

function wait(): Promise<string> {
	waited ??= new Promise<string>((resolve) =>
		setTimeout(() => {
			resolve("Here after half a second.");
			setTimeout(() => (waited = undefined), 500);
		}, 500),
	);

	return waited;
}

/**
 * A page that waits with nothing to show in the meantime. On the server
 * the document is sent when it is there. In the browser the page before
 * it stays until then.
 */
export default function HeldPage() {
	return (
		<main>
			<h1>Held</h1>
			<p id="held">{use(wait())}</p>
		</main>
	);
}
