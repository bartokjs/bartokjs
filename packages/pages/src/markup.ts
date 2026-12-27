// HTML as a value of a page's data. A document that the server rendered
// refers to the element that has the HTML, and does not repeat it in the
// page's data. Every other response has the HTML itself. Nothing here knows
// of a renderer, of Bartok or of the DOM.
import { callKey } from "./call.ts";

/**
 * HTML that a load function returned with `markup()`. A `<Markup>` component
 * of the renderer shows it. The page's code cannot read the HTML from it.
 */
export class Markup {
	/**
	 * The HTML. In the browser, `undefined` for a value that the document
	 * referred to, until the value's element is read.
	 */
	"~html": string | undefined;
	/**
	 * In the browser, the ID of the element that the server rendered the
	 * value into.
	 */
	"~id": number | undefined;
	/**
	 * Hash of the HTML as the server had it. The browser has it for a value
	 * that the document referred to, whose HTML it reads from the DOM, where
	 * it is not the server's string any more.
	 */
	"~hash": string | undefined;

	constructor(html: string | undefined, id?: number, hash?: string) {
		this["~html"] = html;
		this["~id"] = id;
		this["~hash"] = hash;
	}
}

/**
 * Marks a string as HTML that a `<Markup>` component shows as it is. Return
 * it from a load function, anywhere in the data or in the common data.
 *
 * The HTML is not escaped or sanitized, so the caller vouches for it: HTML
 * that the server made from Markdown or from its own components, or HTML
 * from elsewhere that was sanitized.
 *
 * A document that the server rendered has the HTML once, in the page. The
 * page's data refers to that element and does not repeat the HTML. The
 * response to a data request has the HTML itself.
 */
export function markup(html: string): Markup {
	if (typeof html !== "string") {
		throw new TypeError(
			`markup() takes a string of HTML. Received ${html === null ? "null" : typeof html}`,
		);
	}

	return new Markup(html);
}

// By what it has, and not by its class: a bundle may have two copies of
// this module.
function isMarkup(value: unknown): value is Markup {
	return typeof value === "object" && value !== null && "~html" in value;
}

/** Name of the attribute that has the ID of a value's element. */
export const MARKUP_ATTRIBUTE = "data-bartok-pages-markup";

/** ID of the script that has the values that the server did not render. */
export const MARKUP_REST_ID = "bartok-pages-markup";

// devalue's name for the type. A value is written as `[html]`, or as
// `[id, hash]` where a document refers to its element.
const TYPE = "BartokMarkup";

type Reducers = Record<string, (value: unknown) => unknown>;

/**
 * devalue reducers that write the HTML of each `markup()` value: for a data
 * route's response, for a document that the server did not render, and for
 * the result of a server function.
 */
export const WHOLE_MARKUP: Reducers = {
	[TYPE]: (value) => isMarkup(value) && [value["~html"] ?? ""],
};

/** devalue revivers for what either kind of reducers wrote. */
export const MARKUP_REVIVERS: Record<string, (said: any) => unknown> = {
	[TYPE]: (said: [string] | [number, string]) =>
		said.length === 1
			? new Markup(said[0])
			: new Markup(undefined, said[0], said[1]),
};

/** What a `<Markup>` component renders a value with. */
export interface ShownMarkup {
	/** The element's inner HTML. */
	html: string;
	/**
	 * Value of the element's `MARKUP_ATTRIBUTE`, when the document refers to
	 * the element. The browser renders the same attribute for a value that
	 * it read from the element, so that it hydrates what the server wrote.
	 */
	id: number | undefined;
}

/** The `markup()` values of the page that is rendered. */
export interface Markups {
	/**
	 * Returns what a `<Markup>` component renders the value with. On the
	 * server, it also records that the value was rendered. In the browser, it
	 * reads the HTML of a value that the document referred to, once.
	 */
	of(value: Markup): ShownMarkup;
}

/**
 * Returns the `Markups` for rendering without a document that refers to
 * elements: each value is rendered with its own HTML.
 */
export function stillMarkups(): Markups {
	return {
		of: (value) => ({ html: value["~html"] ?? "", id: undefined }),
	};
}

/** The `markup()` values of one document that the server renders. */
export interface DocumentMarkups {
	/**
	 * devalue reducers that write a reference in place of each value's HTML,
	 * and give the value its ID.
	 */
	reducers: Reducers;
	/** For the renderer: gives a component its value's ID and HTML. */
	markups: Markups;
	/**
	 * Returns a script with the HTML of the values that no component has
	 * rendered so far, or `""` when every value was rendered. Call it when
	 * the page has been rendered in full.
	 */
	rest(): string;
}

export function documentMarkups(): DocumentMarkups {
	const ids = new Map<Markup, number>();
	const rendered = new Set<number>();

	return {
		reducers: {
			[TYPE]: (value) => {
				if (!isMarkup(value)) return false;
				let id = ids.get(value);
				if (id === undefined) {
					id = ids.size;
					ids.set(value, id);
				}

				return [id, hashOf(value)];
			},
		},

		markups: {
			of(value) {
				const id = ids.get(value);
				if (id !== undefined) rendered.add(id);
				return { html: value["~html"] ?? "", id };
			},
		},

		rest() {
			const left: Record<number, string> = {};
			let any = false;
			for (const [value, id] of ids) {
				if (rendered.has(id)) continue;
				left[id] = value["~html"] ?? "";
				any = true;
			}

			if (!any) return "";
			// A script of this type does not run, and its text ends at the
			// first `</script`.
			const json = JSON.stringify(left).replace(/</g, "\\u003c");
			return `<script id="${MARKUP_REST_ID}" type="application/json">${json}</script>`;
		},
	};
}

/** The document, as far as the browser's `Markups` reads it. */
export interface MarkupHost {
	/**
	 * Returns the inner HTML of the element whose `MARKUP_ATTRIBUTE` is the
	 * ID, or `undefined` when the document has no such element.
	 */
	rendered(id: number): string | undefined;
	/**
	 * Returns the text of the script whose ID is `MARKUP_REST_ID`, or
	 * `undefined` when the document has none (so far).
	 */
	rest(): string | undefined;
}

/** Returns the `Markups` of a document in the browser. */
export function documentMarkupsIn(host: MarkupHost): Markups {
	let rest: Record<string, string> | undefined;

	return {
		of(value) {
			const id = value["~id"];
			if (value["~html"] === undefined && id !== undefined) {
				let html = host.rendered(id);
				if (html === undefined) {
					if (!rest) {
						const text = host.rest();
						if (text !== undefined) {
							rest = JSON.parse(text) as Record<string, string>;
						}
					}

					html = rest?.[id];
				}

				if (html === undefined) {
					throw new Error(
						"The HTML of a `markup()` value is not in the document. " +
							"The server did not render the value, and the end of the document, " +
							"which has such values, has not arrived yet. " +
							"Render the value with `<Markup>` on the server too, or wait for the document to load",
					);
				}

				value["~html"] = html;
			}

			return { html: value["~html"] ?? "", id };
		},
	};
}

/**
 * Returns whether two values have the same HTML. A `<Markup>` component
 * keeps the value that it shows when the next one is the same, so that the
 * element is left as it is.
 *
 * A value whose HTML the browser read from the DOM is compared by the hash
 * of the HTML that the server had, since the DOM's HTML is the browser's
 * serialization and not the server's string.
 */
export function sameMarkup(a: Markup, b: Markup): boolean {
	if (a === b) return true;
	if (a["~hash"] === undefined && b["~hash"] === undefined) {
		return a["~html"] === b["~html"];
	}

	return hashOf(a) === hashOf(b);
}

function hashOf(value: Markup): string {
	return (value["~hash"] ??= callKey(value["~html"] ?? ""));
}
