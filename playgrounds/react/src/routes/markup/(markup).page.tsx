import { Suspense, use, useState } from "react";
import { markup, type Markup as MarkupValue } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["markup/(markup).page"];

// HTML that the server made. A document has each once, in the page, and
// the page's data, which is sent before any of the page, refers to the
// elements.
export function serverLoad() {
	return {
		intro: markup(
			`<h2>Sent at once</h2><p>This HTML is in the first part of the document. ` +
				`<a href="/slow">A link to another page</a> navigates without loading a document.</p>`,
		),
		late: markup(
			`<h2>Sent later</h2><p>This HTML is in a part that the server sends a second later.</p>`,
		),
	};
}

export const head: Level["head"] = { title: "Markup | Pages with React" };

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 1000));

// Waits, and then shows HTML whose element is not in the document when the
// browser begins to take the page over.
function Late(props: { ready: Promise<void>; value: MarkupValue }) {
	use(props.ready);
	return <Markup id="late" value={props.value} />;
}

export default function MarkupPage(props: Level["props"]) {
	const [ready] = useState(wait);

	return (
		<main>
			<h1>Markup</h1>
			<Markup id="intro" value={props.intro} />
			<Suspense fallback={<p id="fallback">Waiting…</p>}>
				<Late ready={ready} value={props.late} />
			</Suspense>
		</main>
	);
}
