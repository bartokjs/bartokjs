import { loaded, markup } from "@bartokjs/pages";
import { Markup, useRefetch } from "@bartokjs/preact";
import { useState } from "preact/hooks";
import article from "../../content/article.md?raw";
import aside from "../../content/aside.md?raw";
import { renderMarkdown } from "../../markdown.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["markup/(markup).page"];

// The Markdown and what renders it are the server's: the browser's copy of
// this module has neither.
export function serverLoad() {
	const { html, title, headings } = renderMarkdown(article);
	return loaded(
		{
			body: markup(html),
			aside: markup(renderMarkdown(aside).html),
			headings,
			at: new Date(),
		},
		{ common: { section: title ?? "Markup" } },
	);
}

export const head: Level["head"] = { title: "Markup | Rakkas demo" };

export default function MarkupPage(props: Level["props"]) {
	const [open, setOpen] = useState(false);
	const { refetch, refetching } = useRefetch();

	return (
		<main>
			<p>
				Loaded at <time id="at">{props.at.toISOString()}</time>.{" "}
				<button
					id="refetch"
					type="button"
					disabled={refetching}
					onClick={() => void refetch()}
				>
					Load again
				</button>
			</p>
			<nav aria-label="On this page">
				<ul>
					{props.headings.map((heading) => (
						<li key={heading.id}>
							<a href={`#${heading.id}`}>{heading.text}</a>
						</li>
					))}
				</ul>
			</nav>
			<Markup id="article" value={props.body} />
			<p>
				<button id="toggle" type="button" onClick={() => setOpen(!open)}>
					{open ? "Hide" : "Show"} the aside
				</button>
			</p>
			{open && <Markup id="aside" value={props.aside} />}
		</main>
	);
}
