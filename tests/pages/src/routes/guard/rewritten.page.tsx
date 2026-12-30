import type { HeadOf } from "@bartokjs/pages";
import { useLocation } from "@bartokjs/react";

// The page's own URL is where the browser is, and the URL that it was
// rendered for is the rewrite's target: the head and the component are told
// both, on the server and in the browser.
export const head: HeadOf = (_props, { url, renderedUrl }) => ({
	title: `${url.pathname} as ${renderedUrl.pathname}`,
});

export default function GuardRewrittenPage() {
	const { current, rendered } = useLocation();

	return (
		<main>
			<h1>Rewritten!</h1>
			<p id="shown-at">{current.pathname + current.search}</p>
			<p id="rendered-for">{rendered.pathname + rendered.search}</p>
		</main>
	);
}
