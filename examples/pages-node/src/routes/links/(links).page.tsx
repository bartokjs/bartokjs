import { LinkList } from "../../components/LinkList.tsx";
import { links } from "../../links.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/(links).page"];

// Runs on the server, for every request.
export function serverLoad() {
	return { links, renderedAt: new Date().toISOString() };
}

export const head: Level["head"] = ({ links }) => ({
	title: `Links (${links.length}) | Short links`,
});

export default function LinksPage(props: Level["props"]) {
	return (
		<main>
			<h1>Links</h1>
			<LinkList links={props.links} />
			<p>
				The server rendered this page at <time>{props.renderedAt}</time>.
			</p>
		</main>
	);
}
