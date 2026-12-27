import { markup } from "@bartokjs/pages";
import { Markup } from "@bartokjs/preact";
import { HOME } from "../doc-paths.ts";
import { docOf } from "../docs.server.ts";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["(home).page"];

// The repository's readme, until the site has a home page of its own.
export async function serverLoad() {
	const doc = await docOf(HOME);
	return { body: markup(doc?.html ?? "") };
}

export default function HomePage(props: Level["props"]) {
	return (
		<main class="page">
			<Markup class="prose" value={props.body} />
		</main>
	);
}
