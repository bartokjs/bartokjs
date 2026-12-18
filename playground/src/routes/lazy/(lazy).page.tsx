import { useHead } from "@bartokjs/preact";
import { lazy, Suspense, use } from "preact/compat";
import { Counter } from "../../components/Counter.tsx";

// Preact's own `Suspense`, which `preactRenderer({ suspense: true })` in
// vite.config.ts makes the server wait for: the document has both parts,
// and the browser keeps what the server wrote until it has them too.
const Late = lazy(() => import("../../components/Late.tsx"));

// Made once for the server, where only its first reader waits, and once
// for each document in the browser.
const answer = new Promise<number>((resolve) => {
	setTimeout(() => resolve(42), 300);
});

function Answer() {
	// Before the head: what is said before a component waits is said again
	// when it is rendered after that.
	const value = use(answer);
	useHead({
		title: "Lazy | Rakkas demo",
		elements: [{ tagName: "link", rel: "help", href: "/lazy/help" }],
	});

	return <p id="answer">The answer is {value}.</p>;
}

export default function LazyPage() {
	return (
		<main>
			<h1>Lazy</h1>
			<p>
				<Counter />
			</p>
			<Suspense fallback={<p id="late-fallback">Fetching a module…</p>}>
				<Late />
			</Suspense>
			<Suspense fallback={<p id="answer-fallback">Thinking…</p>}>
				<Answer />
			</Suspense>
		</main>
	);
}
