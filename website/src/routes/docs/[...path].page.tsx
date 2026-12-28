import {
	markup,
	refused,
	type BoundaryHead,
	type BoundaryProps,
} from "@bartokjs/pages";
import { Link, Markup } from "@bartokjs/preact";
import { REPOSITORY } from "../../doc-paths.ts";
import { docAt, neighboursOf } from "../../docs.server.ts";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["docs/[...path].page"];

// Every page of the documentation: the Markdown file at the path, as HTML.
// The document has the HTML once, in the page. The browser's copy of this
// module has no load, and so nothing of Markdown.
export async function serverLoad(ctx: Level["ctx"]) {
	const path = `/docs${ctx.params.path}`;
	const doc = await docAt(path);
	if (!doc) return refused(404);

	return {
		body: markup(doc.html),
		title: doc.title,
		headings: doc.headings,
		file: doc.file,
		...(await neighboursOf(path)),
	};
}

// The contents page of Bartok's own documentation has the name alone as its
// title, which is the home page's too.
export const head: Level["head"] = ({ title }) => ({
	title:
		title === undefined
			? "Bartok"
			: title === "Bartok"
				? "Documentation | Bartok"
				: `${title} | Bartok`,
});

export default function DocPage(props: Level["props"]) {
	return (
		<>
			<main class="doc">
				<Markup class="prose" value={props.body} />
				{(props.previous || props.next) && (
					<nav class="neighbours" aria-label="Previous and next page">
						{props.previous && (
							<Link class="previous" rel="prev" href={props.previous.href}>
								<small>Previous</small>
								{props.previous.title}
							</Link>
						)}
						{props.next && (
							<Link class="next" rel="next" href={props.next.href}>
								<small>Next</small>
								{props.next.title}
							</Link>
						)}
					</nav>
				)}
				<p class="source">
					<a href={`${REPOSITORY}/blob/main/${props.file}`}>
						This page on GitHub
					</a>
				</p>
			</main>
			<nav class="on-this-page" aria-label="On this page">
				{props.headings.length > 0 && (
					<>
						<h2>On this page</h2>
						<ul>
							{props.headings.map((heading) => (
								<li key={heading.id} class={`level-${heading.level}`}>
									<a href={`#${heading.id}`}>{heading.text}</a>
								</li>
							))}
						</ul>
					</>
				)}
			</nav>
		</>
	);
}

export const boundaryHead: BoundaryHead = {
	title: "Not found | Bartok",
};

export function Boundary({ status }: BoundaryProps) {
	return (
		<main class="doc">
			<h1>{status === 404 ? "Not found" : "Something went wrong"}</h1>
			<p>
				See <Link href="/docs">the documentation&apos;s contents</Link>.
			</p>
		</main>
	);
}
