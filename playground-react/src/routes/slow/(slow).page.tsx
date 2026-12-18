import { Suspense, use, useState } from "react";
import { Head, useHead } from "@bartokjs/react";
import { Counter } from "../../components/Counter.tsx";

const SLOW = "This part was sent later.";

const later = () =>
	new Promise<string>((resolve) => setTimeout(() => resolve(SLOW), 1000));

// Waits for what it is given. The page around it does not.
function Slow(props: { text: Promise<string> }) {
	return (
		<p id="slow">
			{/* Said after the document's head was sent: the browser's alone. */}
			<Head title="Slow, and all there | Pages with React" />
			{use(props.text)}
		</p>
	);
}

/**
 * A page of which a part is sent later: the rest is in the browser at
 * once, with a fallback where the part will be, and is taken over there
 * without waiting for the part. The counter counts meanwhile.
 */
export default function SlowPage() {
	useHead({ title: "Slow | Pages with React" });
	// One for each rendering: the page itself does not wait, so React keeps
	// its state.
	const [text] = useState(later);

	return (
		<main>
			<h1>Slow</h1>
			<p>This part was sent at once.</p>
			<p>
				<Counter />
			</p>
			<Suspense fallback={<p id="fallback">Waiting…</p>}>
				<Slow text={text} />
			</Suspense>
		</main>
	);
}
