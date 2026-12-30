import { loaded, type HeadOf } from "@bartokjs/pages";
import { ClientOnly, useLocation } from "@bartokjs/react";

export function serverLoad() {
	return loaded({}, { status: 404 });
}

// A build writes this page as a file (`404.html`), which a host sends at
// every address without a page: the head and the component say what the
// build said, and not what the address would make of them.
export const head: HeadOf = (_props, { renderedUrl }) => ({
	title: "Not found",
	bodyAttributes: { "data-written-for": renderedUrl.pathname },
});

export default function NotFound() {
	const { rendered } = useLocation();

	return (
		<main>
			<h1>Not found</h1>
			<p id="written-for">{`Written for ${rendered.pathname}.`}</p>
			{/* What only the browser knows, where the server had a fallback. */}
			<ClientOnly fallback={<p id="asked">Asked for a page.</p>}>
				{() => <p id="asked">Asked for {location.pathname}.</p>}
			</ClientOnly>
		</main>
	);
}
