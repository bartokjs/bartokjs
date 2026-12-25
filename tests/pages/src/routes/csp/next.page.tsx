import type { Levels } from "../../routes.react.gen.ts";

// A script and a style that the browser's head adds when the page is come
// to by a link: they run and apply with the nonce that the document came
// with, which the browser sets on them.
export const head: Levels["csp/next.page"]["head"] = {
	title: "A head of its own",
	elements: [
		{
			tagName: "script",
			key: "csp-next",
			textContent: "window.cspNext = (window.cspNext || 0) + 1;",
		},
		{
			tagName: "style",
			key: "csp-next-style",
			textContent: "#csp-next { font-style: italic }",
		},
	],
};

export default function CspNextPage() {
	return (
		<main>
			<h1 id="csp-next">A head of its own</h1>
		</main>
	);
}
