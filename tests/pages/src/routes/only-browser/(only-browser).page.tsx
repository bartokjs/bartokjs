import { ClientOnly, Link } from "@bartokjs/react";
import { lazy, useState } from "react";

const Late = lazy(() => import("../../only-browser-part.tsx"));

export default function ClientOnlyPage() {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1>Client only</h1>
			{/* A function: its content cannot be made on the server. */}
			<ClientOnly fallback={<p id="where">Rendered on the server.</p>}>
				{() => (
					<p id="where">Rendered in the browser at {location.pathname}.</p>
				)}
			</ClientOnly>
			{/* A part that waits, for which this is the boundary. */}
			<ClientOnly fallback={<p id="late">Waiting for the browser.</p>}>
				<Late />
			</ClientOnly>
			<ClientOnly>
				<p id="plain">No fallback.</p>
			</ClientOnly>
			<button id="count" type="button" onClick={() => setCount(count + 1)}>
				Clicked: {count}
			</button>
			<Link id="to-from" href="/only-browser/from">
				From
			</Link>
		</main>
	);
}
