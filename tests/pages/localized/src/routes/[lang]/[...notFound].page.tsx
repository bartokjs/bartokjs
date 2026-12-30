import { loaded } from "@bartokjs/pages";
import { ClientOnly } from "@bartokjs/react";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

export const head = { title: "Not found" };

export default function NotFound() {
	return (
		<main>
			<h1>Not found</h1>
			{/* What only the browser knows, where the server had a fallback. */}
			<ClientOnly fallback={<p id="asked">Asked for a page.</p>}>
				{() => <p id="asked">Asked for {location.pathname}.</p>}
			</ClientOnly>
		</main>
	);
}
