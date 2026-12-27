import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { SHELL } from "../../../markup-content.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["client/loaded/markup.page"];

// HTML in the data of a page that the browser renders: the shell has no
// element with it, so its data has the HTML itself.
export function serverLoad() {
	return { body: markup(SHELL) };
}

export default function ClientLoadedMarkupPage(props: Level["props"]) {
	return (
		<main>
			<Markup id="body" value={props.body} />
		</main>
	);
}
