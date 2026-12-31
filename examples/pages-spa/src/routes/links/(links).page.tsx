import { LinkList } from "../../components/LinkList.tsx";
import { fetchLinks } from "../../links.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["links/(links).page"];

// Runs in the browser, each time the page is shown.
export async function clientLoad({ signal }: Level["clientLoad"]) {
	return {
		links: await fetchLinks(signal),
		loadedAt: new Date().toISOString(),
	};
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
				The browser loaded these links at <time>{props.loadedAt}</time>.
			</p>
		</main>
	);
}
