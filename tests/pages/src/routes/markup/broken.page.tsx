import { Suspense } from "react";
import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { BROKEN } from "../../markup-content.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["markup/broken.page"];

export function serverLoad() {
	return { body: markup(BROKEN) };
}

/**
 * HTML inside a part that throws on the server after the HTML was
 * rendered. With React the document has a fallback in that place, and so
 * the HTML nowhere: the server takes a value that was rendered for one that
 * the document has. The browser renders the part, and asks for the page's
 * data, which has the HTML. With Preact, which sends a page whole, the
 * page failed.
 */
export default function BrokenMarkupPage(props: Level["props"]) {
	return (
		<main>
			<Suspense fallback={<p id="fallback">Not here yet.</p>}>
				<Markup id="body" value={props.body} />
				<OnlyInTheBrowser />
			</Suspense>
		</main>
	);
}

function OnlyInTheBrowser() {
	if (typeof document === "undefined") {
		throw new Error("Thrown by a part on the server, for the tests");
	}

	return <p id="broken">This part was rendered in the browser.</p>;
}
