import {
	markup,
	refused,
	type BoundaryHead,
	type BoundaryProps,
} from "@bartokjs/pages";
import { Link, Markup } from "@bartokjs/preact";
import { act, hide, point } from "../../actions.ts";
import { CopyButton } from "../../copy.tsx";
import { markdownPath, ORIGIN, REPOSITORY } from "../../doc-paths.ts";
import {
	contentsAt,
	descriptionAt,
	docAt,
	neighboursOf,
} from "../../docs.server.ts";
import { OnThisPage } from "../../on-this-page.tsx";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["docs/[...path].page"];

// Every page of the documentation: the Markdown file at the path, as HTML.
// The document has the HTML once, in the page. The browser's copy of this
// module has no load, and so nothing of Markdown.
export async function serverLoad({ params }: Level["serverLoad"]) {
	const path = `/docs${params.path}`;
	const doc = await docAt(path);
	if (!doc) return refused(404);

	// The contents pages that the page is under, the nearest first: the
	// reference's and then the documentation's, for a page of the reference.
	const contents = await contentsAt(path);
	const above = [
		...(contents ? [{ title: contents.name, href: contents.href }] : []),
		...(contents?.up ? [contents.up] : []),
	].filter((link) => link.href !== path);

	// A page that another page lists in a table (a platform's, which the
	// deploying page lists) is under that page, on the way to it.
	const listing = contents?.groups
		.flatMap((group) => group.links)
		.find((link) => link.pages?.some((page) => page.href === path));

	// The tab's title ends with those, since two pages can have one title:
	// "Routes | Bartok" in the guide, and "Routes | Reference | Bartok". A
	// documentation's own contents page has the documentation's name as its
	// title.
	const own = doc.title ?? "Bartok";
	return {
		body: markup(doc.html),
		title:
			above.length > 0
				? [own, ...above.map((link) => link.title)].join(" | ")
				: `Documentation | ${own}`,
		description: await descriptionAt(path),
		crumbs: [
			...above.reverse(),
			...(listing ? [{ title: listing.title, href: listing.href }] : []),
			{ title: own, href: path },
		],
		headings: doc.headings,
		file: doc.file,
		// The page as Markdown, which the build writes beside it.
		markdown: markdownPath(path),
		...(await neighboursOf(path)),
	};
}

// The description is the page's own or none: the site's is the home
// page's. The way to the page through the contents pages, which the page
// shows above its title, is structured data too (JSON-LD), which a search
// engine shows in the place of the page's address.
export const head: Level["head"] = ({
	title,
	description = null,
	crumbs,
	markdown,
}) => ({
	title,
	description,
	"og:title": title,
	"og:description": description,
	"og:type": "article",
	elements: [
		// The same page as Markdown, for a coding agent that was given the
		// page's address.
		{
			tagName: "link",
			key: "markdown",
			rel: "alternate",
			type: "text/markdown",
			href: markdown,
		},
		...(crumbs.length > 1
			? [
					{
						tagName: "script" as const,
						key: "structured-data",
						type: "application/ld+json",
						textContent: JSON.stringify({
							"@context": "https://schema.org",
							"@type": "BreadcrumbList",
							itemListElement: crumbs.map((crumb, index) => ({
								"@type": "ListItem",
								position: index + 1,
								name: crumb.title,
								item: ORIGIN + crumb.href,
							})),
						}),
					},
				]
			: []),
	],
});

export default function DocPage(props: Level["props"]) {
	return (
		<>
			<main class="doc">
				<div class="above">
					{props.crumbs.length > 1 && (
						<nav class="crumbs" aria-label="Breadcrumb">
							<ol>
								{props.crumbs.map((crumb, index) => (
									<li key={crumb.href}>
										{index < props.crumbs.length - 1 ? (
											<Link href={crumb.href}>{crumb.title}</Link>
										) : (
											<span aria-current="page">{crumb.title}</span>
										)}
									</li>
								))}
							</ol>
						</nav>
					)}
					{/* The links under the page, without the pages' titles. */}
					{(props.previous || props.next) && (
						<p class="turn">
							{props.previous && (
								<Link
									rel="prev"
									href={props.previous.href}
									title={props.previous.title}
								>
									← Previous
								</Link>
							)}
							{props.next && (
								<Link
									rel="next"
									href={props.next.href}
									title={props.next.title}
								>
									Next →
								</Link>
							)}
						</p>
					)}
				</div>
				<Markup
					class="prose"
					value={props.body}
					onClick={act}
					onMouseOver={point}
					onMouseLeave={hide}
				/>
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
					{/* A plain link: the address is a file's, and no page's. */}
					<a href={props.markdown}>This page as Markdown</a>
					<CopyButton
						text={async () => {
							const response = await fetch(props.markdown);
							if (!response.ok) throw new Error(`${response.status}`);
							return response.text();
						}}
					>
						Copy as Markdown
					</CopyButton>
				</p>
			</main>
			<OnThisPage headings={props.headings} />
		</>
	);
}

export const boundaryHead: BoundaryHead = {
	title: "Not found | Bartok",
	description: null,
	canonical: null,
	"og:title": "Not found | Bartok",
	"og:description": null,
	"og:url": null,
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
