import { useState } from "react";
import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { ASIDE } from "../../markup-content.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { slowLoad, SlowParts } from "../../slow.tsx";

type Level = Levels["markup/slow.page"];

export function serverLoad({ ctx }: Level["serverLoad"]) {
	return { ...slowLoad(ctx), aside: markup(ASIDE) };
}

/**
 * HTML that the page shows when a button is clicked, in a page of which a
 * part waits. Such HTML is at the end of the document, which has not come
 * while the part waits: clicked then, the button shows an empty element,
 * and the page's data, which has the HTML, is asked for when the document
 * has come.
 */
export default function SlowMarkupPage(props: Level["props"]) {
	const [open, setOpen] = useState(false);

	return (
		<>
			<button id="toggle" onClick={() => setOpen(!open)}>
				The aside
			</button>
			{open && <Markup id="aside" value={props.aside} />}
			<SlowParts wait={props.wait} limit={props.limit} />
		</>
	);
}
