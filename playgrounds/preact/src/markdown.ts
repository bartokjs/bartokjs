// Markdown to HTML, for the server and for vite.config.ts. Nothing in the
// browser imports it.
import { headingCollectionExtension } from "@tanstack/markdown/extensions/headings";
import { renderHtml } from "@tanstack/markdown/html";
import { parseMarkdown } from "@tanstack/markdown/parser";

const extensions = [headingCollectionExtension()];

export interface Heading {
	id: string;
	text: string;
	level: number;
}

export interface RenderedMarkdown {
	html: string;
	/** The `title` of the front matter. */
	title: string | undefined;
	headings: Heading[];
}

export function renderMarkdown(source: string): RenderedMarkdown {
	const document = parseMarkdown(source, { extensions });
	return {
		html: renderHtml(document, { extensions }),
		title: /^title:\s*(.+)$/m.exec(document.frontmatter ?? "")?.[1],
		headings: document.headings ?? [],
	};
}
