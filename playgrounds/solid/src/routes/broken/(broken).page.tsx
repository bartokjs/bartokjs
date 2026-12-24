import { createMemo, Errored, Loading, Show } from "solid-js";
import { isServer } from "@solidjs/web";
import type { HeadOf } from "@bartokjs/pages";
import { useLocation } from "../../renderer/index.ts";

export const head: HeadOf = { title: "Broken | Pages with Solid" };

// What a part asks for, which the server is refused, at once or after a
// while.
async function ask(after: number): Promise<string> {
	if (after) await new Promise((resolve) => setTimeout(resolve, after));
	if (isServer) throw new Error("The server does not have this");
	return "The browser asked for this itself.";
}

// Waits for what it asks for.
function Asked(props: { id: string; after: number }) {
	const text = createMemo(() => ask(props.after));
	return <p id={props.id}>{text()}</p>;
}

/**
 * A page of which a part is refused on the server. With an `<Errored>` of
 * the page's own around the part, the server sends that boundary's
 * fallback, and the browser keeps it: it is told what the server was
 * answered, and does not ask again.
 *
 * `/broken?late` has a second part, with no `<Errored>` around it, that is
 * refused after the first of the page was sent: the browser, told of it,
 * shows the plain boundary in the page's place. Sent whole, to a crawler,
 * the page is an error of the server. So is `/broken?early`, whose part is
 * refused at once, to every reader.
 */
export default function BrokenPage() {
	const location = useLocation();
	const has = (name: string) => location.current.searchParams.has(name);

	return (
		<main>
			<h1>Broken</h1>
			<p>This part is fine.</p>
			<Errored fallback={(error) => <p id="refused">{String(error())}</p>}>
				<Loading fallback={<p id="fallback">Not here yet…</p>}>
					<Asked id="caught" after={100} />
				</Loading>
			</Errored>
			<Show when={has("early") || has("late")}>
				<Loading fallback={<p id="waiting">Not here yet…</p>}>
					<Asked id="asked" after={has("late") ? 300 : 0} />
				</Loading>
			</Show>
		</main>
	);
}
