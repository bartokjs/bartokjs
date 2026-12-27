import { useState } from "react";
import { markup, type Markup as MarkupValue } from "@bartokjs/pages";
import { Link, Markup, useRefetch } from "@bartokjs/react";
import { ASIDE, BODY } from "../../markup-content.ts";
import { made } from "../../mutations.ts";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["markup/(markup).page"];

// HTML as values of the page's data (`markup()`): one that the page shows
// at once, one that it shows when a button is clicked, and one that is
// other HTML each time that it is asked for.
export function serverLoad() {
	return {
		body: markup(BODY),
		aside: markup(ASIDE),
		stamp: markup(`<p>Loaded as <b>${crypto.randomUUID()}</b></p>`),
	};
}

export const head: Level["head"] = { title: "HTML in the data" };

export default function MarkupPage(props: Level["props"]) {
	const [open, setOpen] = useState(false);
	const [result, setResult] = useState<MarkupValue>();
	const { refetch } = useRefetch();

	return (
		<main>
			<Markup id="body" value={props.body} />
			<Markup id="stamp" value={props.stamp} />
			<button id="toggle" onClick={() => setOpen(!open)}>
				The aside
			</button>
			{open && <Markup id="aside" value={props.aside} />}
			<button id="refetch" onClick={() => void refetch()}>
				Refetch
			</button>
			<button
				id="make"
				onClick={() => void made().then(({ html }) => setResult(html))}
			>
				Make
			</button>
			{result && <Markup id="result" value={result} />}
			<Link id="to-other" href="/markup/other">
				The other article
			</Link>
		</main>
	);
}
