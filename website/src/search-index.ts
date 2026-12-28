// Builds the index of the search from the Markdown files of the
// documentation. Vite's config runs this when the site is built or its
// development server is asked for the index, so nothing here is the
// server's or the browser's: it reads the files itself.
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseMarkdown } from "@tanstack/markdown/parser";
import type { BlockNode, InlineNode } from "@tanstack/markdown";
import { FOLDERS, headingIds, pathOfFile } from "./doc-paths.ts";
import { wordsOf, type SearchIndex } from "./search.ts";

const repository = fileURLToPath(new URL("../..", import.meta.url));

// How much a word counts in a section when a heading has it: the title of
// the page at the top of that page, a heading in its own section, and the
// title of the page in the page's other sections. A heading of several
// words gives each of them less. A word of the text counts by how often it
// is there, far less: 1 for once, 2 from twice, 3 from four times.
const TITLE = 24;
const HEADING = 12;
const TITLE_BELOW = 3;

/**
 * Returns the index of the search. A section is a heading of the first
 * three levels with what is under it. The top of a page is a section too,
 * and has the text of the whole page, so that a page that is about a word
 * comes before a section that mentions it. A contents page (`README.md`) is
 * a list of links to the other pages, and is left out.
 */
export function buildSearchIndex(): SearchIndex {
	const sections: SearchIndex["sections"] = [];
	// A word, and for each of its sections what the headings give it there
	// and how often the text has it.
	const weights = new Map<string, Map<number, [number, number]>>();

	function weightOf(word: string, section: number): [number, number] {
		let ofWord = weights.get(word);
		if (!ofWord) weights.set(word, (ofWord = new Map()));
		let weight = ofWord.get(section);
		if (!weight) ofWord.set(section, (weight = [0, 0]));
		return weight;
	}

	function heading(text: string, section: number, weight: number) {
		const words = new Set(wordsOf(text, true));
		// The words of the text itself, without the parts of its names.
		const length = Math.max(1, wordsOf(text, false).length);
		for (const word of words) {
			weightOf(word, section)[0] += Math.round(weight / Math.sqrt(length));
		}
	}

	// The guide before the rest, so that a chapter comes before the page of
	// the reference with the same title when the two count the same.
	const files = FOLDERS.flatMap(({ folder }) =>
		globSync("**/*.md", { cwd: `${repository}/${folder}` })
			.map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
			.filter((file) => !file.endsWith("/README.md")),
	).sort(
		(a, b) =>
			Number(b.includes("/guide/")) - Number(a.includes("/guide/")) ||
			(a < b ? -1 : 1),
	);

	for (const file of files) {
		const path = pathOfFile(file)!;
		const document = parseMarkdown(
			// What the checker of the pages' snippets reads.
			readFileSync(`${repository}/${file}`, "utf8").replace(
				/^<!-- snippets?\b[\s\S]*?-->\n?/gm,
				"",
			),
			{ headingIds: headingIds() },
		);

		let title = "";
		let top: number | undefined;
		for (const node of document.children) {
			if (node.type === "heading" && node.depth <= 3) {
				const text = inlineText(node.children);
				const section = sections.length;
				if (node.depth === 1) {
					title = text;
					top = section;
					sections.push([path, title, ""]);
					heading(title, section, TITLE);
				} else {
					sections.push([`${path}#${node.id ?? ""}`, title, text]);
					heading(text, section, HEADING);
					heading(title, section, TITLE_BELOW);
				}
			} else if (top !== undefined) {
				const section = sections.length - 1;
				for (const word of wordsOf(blockText([node]), true)) {
					weightOf(word, section)[1]++;
					if (section !== top) weightOf(word, top)[1]++;
				}
			}
		}
	}

	const words = [...weights.keys()].sort();
	return {
		sections,
		words,
		postings: words.map((word) => {
			let last = 0;
			return [...weights.get(word)!]
				.sort((a, b) => a[0] - b[0])
				.map(([section, [fromHeadings, inText]]) => {
					const step = section - last;
					last = section;
					const weight =
						fromHeadings + (inText && 1 + Math.floor(Math.log2(inText)));
					return weight === 1 ? step : [step, weight];
				});
		}),
	};
}

function inlineText(nodes: readonly InlineNode[]): string {
	let text = "";
	for (const node of nodes) {
		if (node.type === "text" || node.type === "inlineCode") text += node.value;
		else if (node.type === "break") text += " ";
		else if ("children" in node) text += inlineText(node.children);
	}

	return text;
}

// The text of blocks, with the code of their code blocks.
function blockText(nodes: readonly BlockNode[]): string {
	let text = "";
	for (const node of nodes) {
		if (node.type === "paragraph" || node.type === "heading") {
			text += `${inlineText(node.children)}\n`;
		} else if (node.type === "code") {
			text += `${node.value}\n`;
		} else if (node.type === "list") {
			for (const item of node.items) text += blockText(item.children);
		} else if (node.type === "table") {
			for (const cells of [node.header, ...node.rows]) {
				for (const cell of cells) text += `${inlineText(cell.children)}\n`;
			}
		} else if (node.type === "footnotes") {
			for (const item of node.items) text += blockText(item.children);
		} else if ("children" in node) {
			text += blockText(node.children);
		}
	}

	return text;
}
