// The repository's Markdown as the site shows it: a file's HTML, title and
// headings, and the links of a contents page. The server's alone: the
// browser has neither the Markdown nor what renders it.
import { createHighlighter } from "@tanstack/highlight/core";
import { dockerfile } from "@tanstack/highlight/languages/dockerfile";
import { html } from "@tanstack/highlight/languages/html";
import { js } from "@tanstack/highlight/languages/js";
import { json } from "@tanstack/highlight/languages/json";
import { markdown } from "@tanstack/highlight/languages/markdown";
import { nginx } from "@tanstack/highlight/languages/nginx";
import { shell } from "@tanstack/highlight/languages/shell";
import { toml } from "@tanstack/highlight/languages/toml";
import { ts } from "@tanstack/highlight/languages/ts";
import { tsx } from "@tanstack/highlight/languages/tsx";
import { yaml } from "@tanstack/highlight/languages/yaml";
import { createTanStackMarkdownHighlighter } from "@tanstack/highlight/markdown";
import { headingCollectionExtension } from "@tanstack/markdown/extensions/headings";
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";
import type {
	BlockNode,
	InlineNode,
	MarkdownDocument,
	MarkdownExtension,
	RenderOptions,
} from "@tanstack/markdown";
import hovers from "virtual:type-hovers";
import { COPY_BUTTON } from "./actions.ts";
import {
	filesOfPath,
	folderOfPath,
	headingIds,
	siteUrl,
	type Folder,
} from "./doc-paths.ts";
import type { Hover } from "./type-hovers.ts";

// The files where they are, read when a page asks for one. In development
// an edit to one is an edit to a module of the server, which the page that
// is open is told of.
const sources = import.meta.glob<string>(
	[
		"../../packages/bartokjs/docs/**/*.md",
		"../../packages/pages/docs/**/*.md",
		"../../packages/pages/readme.md",
		"../../readme.md",
	],
	{ query: "?raw", import: "default" },
);

// The blocks of code that are rendered without their button, for the
// extension below to put one after.
const bare = new WeakSet<BlockNode>();

// The hovers of the page that is being rendered, by a snippet's code: the
// types that the browser shows over a snippet's names (`type-hovers.ts`).
let hoversOfPage: Record<string, Hover[]> | undefined;

// What the site adds to a file's HTML: a link to each heading under the
// title, a button that copies each block of code, and the types of a
// snippet's names (`src/actions.ts` has the browser's side of each). The
// Markdown has nothing of them.
const additions: MarkdownExtension = {
	name: "site",
	renderHtml(node, { renderBlock, renderInline }) {
		if (node.type === "heading" && node.depth > 1 && node.id !== undefined) {
			const tag = `h${node.depth}`;
			const id = attribute(node.id);
			const label = attribute(`Link to “${textOf(node.children)}”`);
			// The link's sign is the style sheet's, so that the heading's text
			// is the heading alone.
			return `<${tag} id="${id}">${node.children.map(renderInline).join("")}<a class="anchor" href="#${id}" aria-label="${label}"></a></${tag}>`;
		}

		if (node.type === "code" && !bare.has(node)) {
			const block = { ...node };
			bare.add(block);
			const found = hoversOfPage?.[node.value];
			const pre = renderBlock(block);
			return `<div class="code">${found ? withHovers(pre, found) : pre}${COPY_BUTTON}</div>`;
		}

		return undefined;
	},
};

/**
 * Returns a block of code with an element around each name that has a
 * hover, which has the hover's type and text as attributes.
 *
 * @param pre The block's HTML: its code, with the highlighter's elements
 *   around its tokens, in a `<code>` in a `<pre>`.
 */
function withHovers(pre: string, found: readonly Hover[]): string {
	const from = pre.indexOf(">", pre.indexOf("<code")) + 1;
	const to = pre.lastIndexOf("</code>");
	const html = pre.slice(from, to);
	const sorted = [...found].sort((a, b) => a.start - b.start);

	let out = "";
	// How many characters of the code have been written, and how many of
	// the highlighter's elements are open.
	let written = 0;
	let depth = 0;
	let next = 0;
	// The name whose element is open: where its tag is in `out`, and how
	// many elements were open there.
	let name:
		| { hover: Hover; at: number; tag: string; depth: number }
		| undefined;

	for (let i = 0; i < html.length;) {
		if (html[i] === "<") {
			const end = html.indexOf(">", i) + 1;
			depth += html[i + 1] === "/" ? -1 : 1;
			// A name that begins in one token and ends in another cannot have
			// an element around it: it has none.
			if (name && depth < name.depth) {
				out = out.slice(0, name.at) + out.slice(name.at + name.tag.length);
				name = undefined;
			}

			out += html.slice(i, end);
			i = end;
			continue;
		}

		while (sorted[next] && sorted[next]!.start < written) next++;
		const hover = sorted[next];
		if (!name && hover?.start === written) {
			const tag =
				'<span class="typed"' +
				(hover.type === undefined
					? ""
					: ` data-type="${attribute(hover.type)}"`) +
				(hover.doc === undefined ? "" : ` data-doc="${attribute(hover.doc)}"`) +
				">";
			name = { hover, at: out.length, tag, depth };
			out += tag;
			next++;
		}

		// A character reference is one character of the code.
		const end = html[i] === "&" ? html.indexOf(";", i) + 1 : i + 1;
		out += html.slice(i, end);
		i = end;
		written++;

		if (name?.hover.end === written) {
			out += "</span>";
			name = undefined;
		}
	}

	return pre.slice(0, from) + out + pre.slice(to);
}

function attribute(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;");
}

const extensions = [headingCollectionExtension(), additions];

// The languages that the documentation has code in. Code in any other is
// left as it is. The colours are classes, which `routes/highlight.css` has
// for a light and a dark theme, so a page's HTML is the same for both.
const highlighter = createTanStackMarkdownHighlighter(
	createHighlighter({
		languages: [
			dockerfile,
			html,
			js,
			json,
			markdown,
			nginx,
			shell,
			toml,
			ts,
			tsx,
			yaml,
		],
	}),
);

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
	/**
	 * Text of the paragraph that the page begins with, unless a heading
	 * comes before it.
	 */
	lead: string | undefined;
	/** The headings under the title, for the list of what is on the page. */
	headings: Heading[];
}

export interface DocLink {
	title: string;
	href: string;
}

/** The pages before and after a page, in the order of reading. */
export interface Neighbours {
	previous: DocLink | undefined;
	next: DocLink | undefined;
}

export interface ContentsGroup {
	/** The heading that the links are under, if any. */
	title: string | undefined;
	links: (DocLink & {
		/**
		 * The pages that the linked page lists in a table, each with its own
		 * title: no contents page has them in a list.
		 */
		pages?: DocLink[];
	})[];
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
	up: DocLink | undefined;
	groups: ContentsGroup[];
}

async function parse(
	file: string,
): Promise<{ document: MarkdownDocument; options: RenderOptions } | undefined> {
	const source = await sources[`../../${file}`]?.();
	if (source === undefined) return undefined;

	const options: RenderOptions = {
		extensions,
		highlighter,
		urlTransform: (url, kind) => siteUrl(url, file, kind),
		headingIds: headingIds(),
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
	// Rendering is synchronous, so no other page is rendered meanwhile.
	hoversOfPage = hovers[file];
	let html: string;
	try {
		html = renderHtml(document, options);
	} finally {
		hoversOfPage = undefined;
	}

	return {
		file,
		html,
		title: first && textOf(first.children),
		lead: leadOf(document),
		headings: (document.headings ?? []).filter(
			(heading) => heading.level === 2 || heading.level === 3,
		),
	};
}

export interface Sample {
	/** The file's name, from the comment that the code begins with. */
	name: string | undefined;
	html: string;
	/** The code as the file has it, without that comment. */
	text: string;
}

/**
 * Returns a block of code of a Markdown file, highlighted, so that the home
 * page shows the documentation's own code and has no copy of it. Throws
 * when the file has no such block, so that a build fails when a page that
 * the home page reads from has changed.
 *
 * @param file Path of the Markdown file in the repository.
 * @param under Text of the heading that the block is under. Without it the
 *   blocks of the whole file are counted.
 * @param index Which of the blocks, from 0.
 */
export async function sampleOf(
	file: string,
	under?: string,
	index = 0,
): Promise<Sample> {
	const parsed = await parse(file);
	if (!parsed) throw new Error(`No file ${file}`);

	const { document, options } = parsed;
	let inside = under === undefined;
	let seen = 0;
	for (const node of document.children) {
		if (node.type === "heading" && under !== undefined) {
			inside = textOf(node.children) === under;
		} else if (node.type === "code" && inside && seen++ === index) {
			const [comment, name] = /^\/\/ (\S+\.\w+)\n+/.exec(node.value) ?? [];
			const cut = comment?.length ?? 0;
			const text = node.value.slice(cut);
			// The block's hovers, where they are without the comment.
			const found = hovers[file]?.[node.value]
				?.filter((hover) => hover.start >= cut)
				.map((hover) => ({
					...hover,
					start: hover.start - cut,
					end: hover.end - cut,
				}));
			hoversOfPage = found && { [text]: found };
			try {
				return {
					name,
					html: renderHtml(
						{ ...document, children: [{ ...node, value: text }] },
						options,
					),
					text,
				};
			} finally {
				hoversOfPage = undefined;
			}
		}
	}

	throw new Error(
		`No block of code ${index} in ${file}` +
			(under === undefined ? "" : ` under "${under}"`),
	);
}

/** Returns the file at a path of the site, rendered. */
export async function docAt(path: string): Promise<Doc | undefined> {
	for (const file of filesOfPath(path)) {
		const doc = await docOf(file);
		if (doc) return doc;
	}

	return undefined;
}

// A page that lists further pages in a table, and not in the lists of a
// contents page: they are read after it, and after them the pages that it
// only names in its text. (`llms.txt` of the core has the same order, by
// its script.)
const TABLES = new Map([
	["packages/bartokjs/docs/deploying.md", ["/docs/bundling"]],
]);

/**
 * Returns the paths of a documentation's pages in the order of reading:
 * its contents page, and then the pages that the contents page links to,
 * in its order, each once. A linked page that lists pages itself (the
 * contents page of a folder, or a page with a table of pages) is followed
 * by those.
 */
async function orderOf(folder: Folder): Promise<string[]> {
	const order = [folder.at as string];
	const seen = new Set(order);

	const follow = async (file: string, from: "lists" | "tables") => {
		const parsed = await parse(file);
		if (!parsed) return;

		for (const href of [
			...linksOf(parsed.document.children, from),
			...(TABLES.get(file) ?? []),
		]) {
			const path = href.replace(/[?#].*$/, "");
			if (seen.has(path) || folderOfPath(path) !== folder) continue;
			seen.add(path);
			order.push(path);

			const [own, contents] = filesOfPath(path);
			if (contents && `../../${contents}` in sources) {
				await follow(contents, "lists");
			} else if (own && TABLES.has(own)) {
				await follow(own, "tables");
			}
		}
	};

	await follow(`${folder.folder}/README.md`, "lists");
	return order;
}

// A link to a page of the site with the page's own title.
async function linkTo(href: string): Promise<DocLink | undefined> {
	for (const file of filesOfPath(href)) {
		const parsed = await parse(file);
		const first = parsed?.document.children.find(
			(node) => node.type === "heading",
		);
		if (first) return { title: textOf(first.children), href };
	}

	return undefined;
}

// The first link of each item of a list, or of each row of a table.
function linksOf(nodes: readonly BlockNode[], from: "lists" | "tables") {
	const links: string[] = [];
	for (const node of nodes) {
		if (from === "lists" && node.type === "list") {
			for (const item of node.items) {
				const link = firstLink(item.children);
				if (link) links.push(link.href);
			}
		} else if (from === "tables" && node.type === "table") {
			for (const row of node.rows) {
				const link = row
					.flatMap((cell) => cell.children)
					.find((inline) => inline.type === "link");
				if (link) links.push(link.href);
			}
		}
	}

	return links;
}

/**
 * Returns the pages before and after the page at a path of the site, each
 * with its own title. A page that no contents page leads to has neither.
 */
export async function neighboursOf(path: string): Promise<Neighbours> {
	const folder = folderOfPath(path);
	const order = folder ? await orderOf(folder) : [];
	const at = order.indexOf(path);

	const before = at > 0 ? order[at - 1] : undefined;
	const after = at < 0 ? undefined : order[at + 1];
	return {
		previous: before === undefined ? undefined : await linkTo(before),
		next: after === undefined ? undefined : await linkTo(after),
	};
}

/**
 * Returns the description of the page at a path of the site, for a search
 * engine to show under the page's title: what the contents page says of
 * the page after its link, and then the sentences that the page begins
 * with, as many as are still brief together.
 */
export async function descriptionAt(path: string): Promise<string | undefined> {
	const folder = folderOfPath(path);
	if (!folder) return undefined;

	// The contents page of the page's own folder first, as for the links
	// beside the page.
	let line: string | undefined;
	const inside = /^\/[^/]+/.exec(path.slice(folder.at.length))?.[0];
	for (const within of inside ? [inside, ""] : [""]) {
		const parsed = await parse(`${folder.folder}${within}/README.md`);
		for (const node of parsed?.document.children ?? []) {
			if (node.type !== "list") continue;
			for (const item of node.items) {
				if (firstLink(item.children)?.href === path) {
					line ??= lineOf(item.children);
				}
			}
		}
	}

	// Not both where the page begins with what the contents page says.
	const lead = (await docAt(path))?.lead;
	const repeated =
		line !== undefined &&
		lead?.toLowerCase().startsWith(line.slice(0, 24).toLowerCase());
	let description = line !== undefined && !repeated ? line : "";
	for (const sentence of lead?.split(/(?<=[.?!])\s+/) ?? []) {
		if (description.length + sentence.length >= BRIEF) break;
		description += (description && " ") + sentence;
	}

	// A first sentence that is too long by itself is cut at a word.
	if (!description && lead) {
		const cut = lead.slice(0, BRIEF).replace(/\s+\S*$/, "");
		description = `${cut.replace(/[,;:]$/, "")}…`;
	}

	// A paragraph before a list or a table ends with a colon.
	return description.replace(/:$/, ".") || undefined;
}

// About as much as a search engine shows of a description, and a little
// more, which it cuts off.
const BRIEF = 200;

// What an item of a contents page says after its link, as a sentence.
// Nothing for a line that begins with code: it names what the page
// documents (`cors()`), and the page's own first sentences say more.
function lineOf(nodes: readonly BlockNode[]): string | undefined {
	const paragraph = nodes[0];
	if (paragraph?.type !== "paragraph") return undefined;

	const rest = paragraph.children.slice(1);
	const line = textOf(rest).replace(/^:\s*/, "").trim();
	const first = rest.find(
		(node) => node.type !== "text" || /[^:\s]/.test(node.value),
	);
	if (!line || first?.type === "inlineCode") return undefined;
	return (
		line.charAt(0).toUpperCase() +
		line.slice(1) +
		(/[.?!]$/.test(line) ? "" : ".")
	);
}

function leadOf(document: MarkdownDocument): string | undefined {
	for (const node of document.children) {
		if (node.type === "heading" && node.depth > 1) return undefined;
		if (node.type === "paragraph") {
			return textOf(node.children).replace(/\s+/g, " ").trim();
		}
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
				if (!link) continue;

				// The pages that the linked page has in a table are under it.
				const [own] = filesOfPath(link.href);
				const listed = own === undefined ? undefined : TABLES.get(own);
				const table = listed && (await parse(own!));
				if (!table) {
					group.links.push(link);
					continue;
				}

				const pages: DocLink[] = [];
				for (const href of [
					...linksOf(table.document.children, "tables"),
					...listed,
				]) {
					const page = await linkTo(href);
					if (page) pages.push(page);
				}

				group.links.push({ ...link, pages });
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
