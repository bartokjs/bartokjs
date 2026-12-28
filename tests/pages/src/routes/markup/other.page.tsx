import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/react";
import { OTHER } from "../../markup-content.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["markup/other.page"];

export function serverLoad() {
	return { body: markup(OTHER) };
}

export default function OtherMarkupPage(props: Level["props"]) {
	return (
		<main>
			<Markup id="body" value={props.body} />
		</main>
	);
}
