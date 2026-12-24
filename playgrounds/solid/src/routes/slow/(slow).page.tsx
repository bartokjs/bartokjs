import { createMemo, Loading } from "solid-js";
import type { HeadOf } from "@bartokjs/pages";
import { Counter } from "../../components/Counter.tsx";

const SLOW = "This part was sent later.";

const later = () =>
	new Promise<string>((resolve) => setTimeout(() => resolve(SLOW), 1000));

// Waits for what it asks for. The page around it does not.
function Slow() {
	const text = createMemo(() => later());
	return <p id="slow">{text()}</p>;
}

// The page's, and known before any of it is rendered: the head is sent
// with the first part.
export const head: HeadOf = { title: "Slow | Pages with Solid" };

/**
 * A page of which a part is sent later: the rest is in the browser at
 * once, with a fallback where the part will be, and is taken over there
 * without waiting for the part. The counter counts meanwhile. The part's
 * text comes with it, and the browser does not ask for it again.
 */
export default function SlowPage() {
	return (
		<main>
			<h1>Slow</h1>
			<p>This part was sent at once.</p>
			<p>
				<Counter />
			</p>
			<Loading fallback={<p id="fallback">Waiting…</p>}>
				<Slow />
			</Loading>
		</main>
	);
}
