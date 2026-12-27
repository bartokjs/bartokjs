// The repository's Markdown as the site shows it: a file's HTML, title and
// headings, and the links of a contents page. The server's alone: the
// browser has neither the Markdown nor what renders it.
import { headingCollectionExtension } from "@tanstack/markdown/extensions/headings";
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";
import type {
	BlockNode,
	InlineNode,
	MarkdownDocument,
	RenderOptions,
} from "@tanstack/markdown";
import {
	filesOfPath,
	folderOfPath,
	siteUrl,
	type Folder,
} from "./doc-paths.ts";

// The files where they are, read when a page asks for one. In development
// an edit to one is an edit to a module of the server, which the page that
// is open is told of.
const sources = import.meta.glob<string>(
	[
		"../../packages/bartokjs/docs/**/*.md",
		"../../packages/pages/docs/**/*.md",
		"../../readme.md",
	],
	{ query: "?raw", import: "default" },
);

const extensions = [headingCollectionExtension()];

export interface Heading {
	id: string;
	text: string;
	level: number;
}

export interface Doc {
	/** The file's path in the repository. */
	file: string;
	html: string;
	/** Text of the first heading. */
	title: string | undefined;
	/** The headings under the title, for the list of what is on the page. */
	headings: Heading[];
}

export interface ContentsGroup {
	/** The heading that the links are under, if any. */
	title: string | undefined;
	links: { title: string; href: string }[];
}

export interface Contents {
	/** Name of the documentation that the contents page is of. */
	name: string;
	/** The site's path of the contents page. */
	href: string;
	/**
	 * The contents page above this one, for the contents page of a folder
	 * inside the documentation.
	 */
	up: { title: string; href: string } | undefined;
	groups: ContentsGroup[];
}

async function parse(
	file: string,
): Promise<{ document: MarkdownDocument; options: RenderOptions } | undefined> {
	const source = await sources[`../../${file}`]?.();
	if (source === undefined) return undefined;

	const options: RenderOptions = {
		extensions,
		urlTransform: (url, kind) => siteUrl(url, file, kind),
	};
	return {
		document: parseMarkdown(
			// What the checker of the pages' snippets reads.
			source.replace(/^<!-- snippets?\b[\s\S]*?-->\n?/gm, ""),
			options,
		),
		options,
	};
}

/** Returns a Markdown file of the repository, rendered. */
export async function docOf(file: string): Promise<Doc | undefined> {
	const parsed = await parse(file);
	if (!parsed) return undefined;

	const { document, options } = parsed;
	const first = document.children.find((node) => node.type === "heading");
	return {
		file,
		html: renderHtml(document, options),
		title: first && textOf(first.children),
		headings: (document.headings ?? []).filter(
			(heading) => heading.level === 2 || heading.level === 3,
		),
	};
}

/** Returns the file at a path of the site, rendered. */
export async function docAt(path: string): Promise<Doc | undefined> {
	for (const file of filesOfPath(path)) {
		const doc = await docOf(file);
		if (doc) return doc;
	}

	return undefined;
}

/**
 * Returns the links beside the page at a path of the site: those of the
 * contents page of the page's folder, if the folder has one, and of the
 * documentation's own otherwise.
 */
export async function contentsAt(path: string): Promise<Contents | undefined> {
	const folder = folderOfPath(path);
	if (!folder) return undefined;

	const top = await contentsOf(folder, "");
	const inside = /^\/[^/]+/.exec(path.slice(folder.at.length))?.[0];
	const own = inside ? await contentsOf(folder, inside) : undefined;
	if (!own) return top;
	return { ...own, up: top && { title: top.name, href: top.href } };
}

async function contentsOf(
	folder: Folder,
	inside: string,
): Promise<Contents | undefined> {
	const parsed = await parse(`${folder.folder}${inside}/README.md`);
	if (!parsed) return undefined;

	const groups: ContentsGroup[] = [];
	let name: string = folder.name;
	let group: ContentsGroup | undefined;
	for (const node of parsed.document.children) {
		if (node.type === "heading") {
			if (node.depth === 1) {
				if (inside) name = textOf(node.children);
				continue;
			}

			group = { title: textOf(node.children), links: [] };
			groups.push(group);
		} else if (node.type === "list") {
			if (!group) {
				group = { title: undefined, links: [] };
				groups.push(group);
			}

			for (const item of node.items) {
				const link = firstLink(item.children);
				if (link) group.links.push(link);
			}
		}
	}

	return { name, href: folder.at + inside, up: undefined, groups };
}

function firstLink(
	nodes: readonly BlockNode[],
): { title: string; href: string } | undefined {
	const paragraph = nodes[0];
	if (paragraph?.type !== "paragraph") return undefined;
	const link = paragraph.children[0];
	if (link?.type !== "link") return undefined;
	return { title: textOf(link.children), href: link.href };
}

function textOf(nodes: readonly InlineNode[]): string {
	let text = "";
	for (const node of nodes) {
		if (node.type === "text" || node.type === "inlineCode") text += node.value;
		else if ("children" in node) text += textOf(node.children);
	}

	return text;
}
