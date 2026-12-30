// The head of a page: what its levels say should be in it (the `head` that
// a page or a layout exports), made into one list of tags. The rules are
// here (which tag takes the place of which, the order, how a tag is
// written), and nothing here knows a UI library or the DOM: the browser's
// document is behind a `HeadHost`.

/**
 * An attribute's value. `true` writes the attribute without a value.
 */
export type AttributeValue = string | number | boolean | null | undefined;

/**
 * Attributes of `<html>` or `<body>`. A later declaration's value overrides
 * an earlier one's, and `false` or `null` removes the attribute.
 *
 * Does not include `class`. Class names are declared separately
 * (`htmlClassNames`, `bodyClassNames`), because other code often sets the
 * class of these two elements too.
 */
export type Attributes = Readonly<Record<string, AttributeValue>> & {
	readonly class?: never;
};

/**
 * Class names of `<html>` or `<body>`. The names of all declarations are
 * combined, and `false` or `null` removes a name that an earlier
 * declaration added. The head leaves alone the names that other code added.
 */
export type ClassNames = Readonly<Record<string, boolean | null | undefined>>;

/**
 * A `<meta>` element. A `<meta>` with a `name` replaces an earlier one with
 * the same name, unless it has a key of its own.
 */
export interface MetaElement {
	tagName?: "meta";
	/** The tag's key. A tag replaces an earlier tag with the same key. */
	key?: string;
	[attribute: string]: AttributeValue;
}

export interface LinkElement {
	tagName: "link";
	rel: string;
	key?: string;
	[attribute: string]: AttributeValue;
}

export interface StyleElement {
	tagName: "style";
	textContent: string;
	key?: string;
	[attribute: string]: AttributeValue;
}

/**
 * A `<script>` element. `textContent` is escaped so that it cannot end the
 * element.
 */
export interface ScriptElement {
	tagName: "script";
	textContent?: string;
	key?: string;
	[attribute: string]: AttributeValue;
}

export interface NoscriptElement {
	tagName: "noscript";
	key?: string;
	children: readonly (MetaElement | LinkElement | StyleElement)[];
}

/** An element that removes the tag with `key` from earlier declarations. */
export interface RemovedElement {
	key: string;
	remove: true;
}

export type HeadElement =
	| MetaElement
	| LinkElement
	| StyleElement
	| ScriptElement
	| NoscriptElement
	| RemovedElement;

/**
 * A level's head declaration. Each property from `title` to
 * `twitter:image` is a tag whose key is the property's name, and `null`
 * removes the tag that an earlier declaration added.
 *
 * There is no property for `<base>`, because the navigation manages it.
 */
export interface HeadProps {
	title?: string | null;
	/**
	 * `<meta name="viewport">`. The head has a default viewport, unless a
	 * declaration removes it with `null`.
	 */
	viewport?: string | null;
	description?: string | null;
	/** `<link rel="canonical">`. */
	canonical?: string | null;
	"og:title"?: string | null;
	"og:description"?: string | null;
	"og:image"?: string | null;
	"og:url"?: string | null;
	"og:type"?: string | null;
	"twitter:card"?: string | null;
	"twitter:title"?: string | null;
	"twitter:description"?: string | null;
	"twitter:image"?: string | null;
	htmlAttributes?: Attributes;
	bodyAttributes?: Attributes;
	htmlClassNames?: ClassNames;
	bodyClassNames?: ClassNames;
	/** Any other tags. */
	elements?: readonly HeadElement[];
}

/**
 * The page's location, which a level's `head` function receives in
 * addition to the props.
 */
export interface HeadInfo<Params = Readonly<Record<string, string>>> {
	/** The page's URL, without a fragment. */
	readonly url: URL;
	/**
	 * The URL that the page was rendered for, without a fragment. It differs
	 * from `url` after a rewrite, where it is the rewrite's target, and in a
	 * document that a static host sends at another URL than the one that the
	 * build requested, such as `404.html`. The parameters belong to it.
	 */
	readonly renderedUrl: URL;
	/** The page's path parameters. */
	readonly params: Params;
}

/**
 * The `head` that a page or a layout exports: a head declaration, or a
 * function that returns one from the props of the level's component. The
 * function is not a component, and cannot call hooks. The server and the
 * browser both call it, before anything is rendered.
 */
export type HeadOf<Props = any, Params = Readonly<Record<string, string>>> =
	| HeadProps
	| ((props: Props, info: HeadInfo<Params>) => HeadProps);

/** A tag of the head, as it is written into a document and read from one. */
export interface Tag {
	readonly name: string;
	readonly key: string | undefined;
	/**
	 * Attributes by lowercase name. An empty value writes the attribute
	 * without a value.
	 */
	readonly attributes: Readonly<Record<string, string>>;
	/**
	 * The element's content. For a title, the content is the text. For a
	 * style, a script, and a `noscript`, the content is the source, as the
	 * document has it.
	 */
	readonly text: string | undefined;
}

/** Result of merging head declarations (`mergeHead()`). */
export interface MergedHead {
	html: Record<string, string>;
	body: Record<string, string>;
	/** Class names of each element, in the order of their first declaration. */
	htmlClassNames: string[];
	bodyClassNames: string[];
	/** Tags in the order that they are written in. */
	tags: Tag[];
}

type Raw = Record<string, unknown>;

const NAMED: Record<string, (value: string) => Raw> = {
	title: (textContent) => ({ tagName: "title", textContent }),
	viewport: (content) => ({ name: "viewport", content }),
	description: (content) => ({ name: "description", content }),
	canonical: (href) => ({ tagName: "link", rel: "canonical", href }),
};

// A property of Open Graph may be there more than once (several images).
// These are the ones that have a name here, and one of each is all there is.
const PROPERTIES = [
	"og:title",
	"og:description",
	"og:image",
	"og:url",
	"og:type",
];
for (const property of PROPERTIES) {
	NAMED[property] = (content) => ({ property, content });
}
for (const name of ["card", "title", "description", "image"]) {
	NAMED[`twitter:${name}`] = (content) => ({
		name: `twitter:${name}`,
		content,
	});
}

const TAG_NAMES = new Set(["meta", "link", "style", "script", "noscript"]);
// What an element has that is no attribute
const NOT_ATTRIBUTES = new Set([
	"tagName",
	"key",
	"textContent",
	"children",
	"remove",
]);

/** Head of a page whose levels declare nothing. */
export const DEFAULT_HEAD: HeadProps = {
	viewport: "width=device-width, initial-scale=1",
	elements: [{ charset: "utf-8" }],
};

/**
 * Merges head declarations into one head, with a later declaration
 * overriding an earlier one.
 *
 * A tag with a key replaces the earlier tag with that key, in the earlier
 * tag's place. Tags without a key are all included, and identical tags are
 * included once, in the place of the first, such as a stylesheet that two
 * levels declare.
 */
export function mergeHead(calls: Iterable<HeadProps>): MergedHead {
	const html: Record<string, string> = {};
	const body: Record<string, string> = {};
	const htmlNames = new Map<string, boolean>();
	const bodyNames = new Map<string, boolean>();
	// By key, or by a number for a tag that has none. A map keeps the place
	// of a key that is set again.
	const tags = new Map<string | number, Tag>();
	const unkeyed: Tag[] = [];

	const add = (raw: Raw) => {
		const tag = tagOf(raw);
		if (!tag) return;
		if (tag.key !== undefined) {
			tags.set(tag.key, tag);
		} else if (!unkeyed.some((other) => sameTag(other, tag))) {
			tags.set(unkeyed.length, tag);
			unkeyed.push(tag);
		}
	};

	const each = (props: HeadProps) => {
		for (const name in NAMED) {
			const value = props[name as "title"];
			if (value === null) tags.delete(name);
			else if (value !== undefined) add(NAMED[name]!(value));
		}

		assign(html, props.htmlAttributes);
		assign(body, props.bodyAttributes);
		addNames(htmlNames, props.htmlClassNames);
		addNames(bodyNames, props.bodyClassNames);

		for (const element of props.elements ?? []) {
			if ((element as RemovedElement).remove === true) {
				tags.delete((element as RemovedElement).key);
			} else {
				add(element as Raw);
			}
		}
	};

	each(DEFAULT_HEAD);
	for (const props of calls) each(props);

	const all = [...tags.values()];
	const asyncModule = all.some(
		(tag) =>
			tag.name === "script" &&
			"async" in tag.attributes &&
			tag.attributes.type === "module",
	);
	const ranks = new Map(all.map((tag) => [tag, rank(tag, asyncModule)]));
	// The sort keeps the order of those of one rank.
	all.sort((a, b) => ranks.get(a)! - ranks.get(b)!);

	const said = (names: Map<string, boolean>) =>
		[...names].filter(([, there]) => there).map(([name]) => name);

	return {
		html,
		body,
		htmlClassNames: said(htmlNames),
		bodyClassNames: said(bodyNames),
		tags: all,
	};
}

function addNames(
	target: Map<string, boolean>,
	given: ClassNames | undefined,
): void {
	for (const names in given) {
		const value = given[names];
		if (value === undefined) continue;
		// A key with a space in it is as many names.
		for (const name of names.split(/\s+/)) {
			if (name !== "") target.set(name, value === true);
		}
	}
}

function assign(
	target: Record<string, string>,
	given: Attributes | undefined,
): void {
	for (const name in given) {
		const value = given[name];
		if (value === undefined) continue;
		const key = name.toLowerCase();
		// Its names are said by themselves, whatever the types were told.
		if (key === "class") continue;
		if (value === null || value === false) delete target[key];
		else target[key] = value === true ? "" : String(value);
	}
}

function tagOf(raw: Raw): Tag | undefined {
	const name = (raw.tagName as string | undefined) ?? "meta";
	if (name !== "title" && !TAG_NAMES.has(name)) return;

	const attributes: Record<string, string> = {};
	for (const attribute in raw) {
		if (NOT_ATTRIBUTES.has(attribute)) continue;
		const value = raw[attribute];
		if (value === undefined || value === null || value === false) continue;
		attributes[attribute.toLowerCase()] =
			value === true ? "" : String(value as string | number);
	}

	let text: string | undefined;
	if (name === "noscript") {
		// What is inside is not parsed where scripts run: it is text there,
		// and so it is here.
		text = "";
		for (const child of (raw.children as Raw[] | undefined) ?? []) {
			const tag = tagOf(child);
			if (tag && tag.name !== "noscript" && tag.name !== "script") {
				text += writeTag(tag);
			}
		}
		text = text.replace(/<\/(noscript)/gi, "<\\/$1");
	} else if (name === "script" || name === "style") {
		text = sourceOf(name, (raw.textContent as string | undefined) ?? "");
	} else if (name === "title") {
		text = (raw.textContent as string | undefined) ?? "";
	}

	const key = typeof raw.key === "string" ? raw.key : keyOf(name, attributes);
	return { name, key, attributes, text };
}

/** Returns the default key of a tag that has no key of its own. */
export function keyOf(
	name: string,
	attributes: Readonly<Record<string, string>>,
): string | undefined {
	if (name === "title") return "title";
	if (name === "link") {
		return attributes.rel === "canonical" ? "canonical" : undefined;
	}

	if (name !== "meta") return;
	if ("charset" in attributes) return "charset";
	if (attributes.name !== undefined) return attributes.name;
	if (PROPERTIES.includes(attributes.property!)) return attributes.property;
}

// What a script or a style has, written so that nothing in it ends the
// element: it means the same to JavaScript, to JSON and to CSS, as long as
// it is inside a string there.
function sourceOf(name: string, text: string): string {
	return name === "script"
		? text.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "\\u003c!--")
		: text.replace(/<\/(style)/gi, "<\\/$1");
}

// The metas that say how the document is to be read
const READ_FIRST = new Set([
	"accept-ch",
	"content-security-policy",
	"content-type",
	"default-style",
	"delegate-ch",
	"origin-trial",
	"x-dns-prefetch-control",
]);

// Where a tag goes among the others, for a page that shows soonest: what
// the document is read by, then what is fetched or run at once, then what
// can wait.
function rank(tag: Tag, asyncModule: boolean): number {
	const { name, attributes } = tag;
	const has = (attribute: string) => attribute in attributes;

	switch (name) {
		case "meta":
			if (has("charset")) return 0;
			if (READ_FIRST.has(attributes["http-equiv"]?.toLowerCase() ?? "")) {
				return 1;
			}
			return attributes.name === "viewport" ? 2 : 15;

		case "title":
			return 3;

		case "link":
			switch (attributes.rel) {
				case "preconnect":
					return 4;
				case "stylesheet":
					return 10;
				case "preload":
				case "modulepreload":
					return 11;
				case "prefetch":
				case "prerender":
				case "dns-prefetch":
					return 14;
				default:
					return 15;
			}

		case "script": {
			const { type } = attributes;
			// An import map is before the first module that may run.
			if (type === "importmap") return asyncModule ? 6 : 12;
			if (type === "module") return has("async") ? 7 : 13;
			if (type !== undefined && type !== "text/javascript") return 15;
			if (has("async")) return 5;
			return has("defer") ? 13 : 9;
		}

		case "style":
			return tag.text!.includes("@import") ? 8 : 10;

		default:
			return 15;
	}
}

/**
 * Name of the `<meta>` that marks the end of the head's own tags, so that
 * the browser can find them.
 */
export const HEAD_END_NAME = "bartok-pages-head-end";

/** A head, written as HTML for a document. */
export interface RenderedHead {
	/** Attributes of `<html>`, each with a leading space. */
	html: string;
	/** Attributes of `<body>`, each with a leading space. */
	body: string;
	/** The tags, followed by the end marker (`HEAD_END_NAME`). */
	tags: string;
}

/**
 * Returns whether a tag of the head gets the nonce of the document's content
 * security policy: a script, a style, and a link to a style sheet or to
 * something that is preloaded. The server writes the nonce on such a tag,
 * and the browser sets it on one that it adds. No declaration has it.
 */
export function takesNonce(
	name: string,
	attributes: Readonly<Record<string, string>>,
): boolean {
	if (name === "script" || name === "style") return true;
	return (
		name === "link" &&
		(attributes.rel ?? "")
			.toLowerCase()
			.split(/\s+/)
			.some((rel) => NONCED_RELS.has(rel))
	);
}

const NONCED_RELS = new Set(["stylesheet", "preload", "modulepreload"]);

/**
 * Renders a head as HTML. A `<meta>` follows the tags and marks their end.
 * A comment, or an attribute on each tag, would mark them as well, but
 * some tools remove comments, and some tools flag unknown attributes.
 *
 * @param nonce The nonce of the document's content security policy, for the
 * tags that get one (`takesNonce()`).
 */
export function renderHead(head: MergedHead, nonce?: string): RenderedHead {
	let tags = "";
	for (const tag of head.tags) {
		tags += writeTag(
			nonce !== undefined && takesNonce(tag.name, tag.attributes)
				? { ...tag, attributes: { ...tag.attributes, nonce } }
				: tag,
		);
	}
	tags += `<meta name="${HEAD_END_NAME}" content="">`;

	const names = (all: readonly string[]) =>
		all.length > 0 ? ` class="${escape(all.join(" "))}"` : "";

	return {
		html: names(head.htmlClassNames) + writeAttributes(head.html),
		body: names(head.bodyClassNames) + writeAttributes(head.body),
		tags,
	};
}

function writeAttributes(attributes: Readonly<Record<string, string>>): string {
	let written = "";
	for (const name in attributes) {
		const value = attributes[name]!;
		written += value === "" ? ` ${name}` : ` ${name}="${escape(value)}"`;
	}

	return written;
}

function writeTag(tag: Tag): string {
	const open = `<${tag.name}${writeAttributes(tag.attributes)}>`;
	if (tag.text === undefined) return open;

	// The text of a title is text. The others have their source.
	const inside = tag.name === "title" ? escape(tag.text) : tag.text;
	return `${open}${inside}</${tag.name}>`;
}

function escape(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

/** Returns whether two tags are written identically, ignoring their keys. */
export function sameTag(a: Tag, b: Tag): boolean {
	if (a.name !== b.name || a.text !== b.text) return false;

	const names = Object.keys(a.attributes);
	if (names.length !== Object.keys(b.attributes).length) return false;
	return names.every((name) => a.attributes[name] === b.attributes[name]);
}

/**
 * A document's head, in the form that `createHead()` uses. `Element` is the
 * host's type of an element.
 */
export interface HeadHost<Element = unknown> {
	/**
	 * Returns the tags before the end marker, with their elements, in
	 * document order. Called once, for the tags that the server wrote.
	 */
	read(): { tag: Tag; element: Element }[];
	/** Creates an element without inserting it into the document. */
	create(tag: Tag): Element;
	/** Changes an element from one tag to another tag with the same name. */
	update(element: Element, from: Tag, to: Tag): void;
	/**
	 * Inserts or moves an element before another element, or before the end
	 * marker.
	 */
	place(element: Element, before: Element | undefined): void;
	remove(element: Element): void;
	/** Sets and removes attributes of `<html>` or `<body>`. */
	attributes(
		of: "html" | "body",
		set: Readonly<Record<string, string>>,
		remove: readonly string[],
	): void;
	/**
	 * Adds and removes class names of `<html>` or `<body>`. Other class names
	 * stay as they are.
	 */
	classNames(
		of: "html" | "body",
		add: readonly string[],
		remove: readonly string[],
	): void;
}

/**
 * Head of a document that persists across navigations, and changes with
 * its pages.
 */
export interface LiveHead {
	/** Updates the document's head to the merge of `calls`, at once. */
	show(calls: Iterable<HeadProps>): void;
}

/**
 * Creates the head of a document in the browser.
 *
 * The head only changes the elements that it owns: the elements that the
 * server wrote which match tags of the declarations (by key, or by being
 * identical), and the elements that it adds itself. Other elements in the
 * head belong to other code, and stay where they are. The same applies to
 * the attributes of `<html>` and `<body>` that no declaration names, and to
 * the class names that no declaration added.
 *
 * The first declarations are those of the page that the server wrote,
 * made from the same data. Their tags are already in the document, so the
 * first `show()` changes nothing.
 */
export function createHead<Element>(host: HeadHost<Element>): LiveHead {
	// What is before the mark, in the order it is in: the head's own, and
	// what the server wrote that no call has said.
	type Known = { tag: Tag; element: Element; own: boolean };
	let known: Known[] | undefined;
	let attributes = { html: {}, body: {} } as Pick<MergedHead, "html" | "body">;
	let names: Record<"html" | "body", readonly string[]> = {
		html: [],
		body: [],
	};

	function show(calls: Iterable<HeadProps>) {
		const next = mergeHead(calls);
		const { tags } = next;

		// The first time, what is there is what the server wrote.
		const before = (known ??= host
			.read()
			.map((read) => ({ ...read, own: false })));
		const taken = new Set<number>();
		const from = tags.map((tag) => {
			let found = -1;
			if (tag.key !== undefined) {
				found = before.findIndex(
					(was, index) =>
						!taken.has(index) &&
						was.tag.key === tag.key &&
						was.tag.name === tag.name,
				);
			}
			if (found < 0) {
				found = before.findIndex(
					(was, index) => !taken.has(index) && sameTag(was.tag, tag),
				);
			}

			if (found >= 0) taken.add(found);
			return found;
		});

		// Whether those that stay are in the order they are to be in. They
		// nearly always are, and then none of them is moved: a stylesheet
		// that is put somewhere else is applied again.
		let last = -1;
		const inOrder = from.every((index) => {
			if (index < 0) return true;
			if (index < last) return false;
			last = index;
			return true;
		});

		// The head's own that no call says any longer go. What it never
		// took stays.
		const all = (known = before.filter((was, index) => {
			if (taken.has(index) || !was.own) return true;
			host.remove(was.element);
			return false;
		}));

		// Before another of the head's, or before the mark.
		const place = (entry: Known, follower: Known | undefined) => {
			host.place(entry.element, follower?.element);
			const at = all.indexOf(entry);
			if (at >= 0) all.splice(at, 1);
			all.splice(follower ? all.indexOf(follower) : all.length, 0, entry);
		};

		let follower: Known | undefined;
		for (let i = tags.length - 1; i >= 0; i--) {
			const tag = tags[i]!;
			let entry = from[i]! < 0 ? undefined : before[from[i]!]!;
			if (entry) {
				if (!sameTag(entry.tag, tag)) {
					host.update(entry.element, entry.tag, tag);
				}
				entry.tag = tag;
				entry.own = true;
				if (!inOrder) place(entry, follower);
			} else {
				entry = { tag, element: host.create(tag), own: true };
				place(entry, follower);
			}

			follower = entry;
		}

		for (const of of ["html", "body"] as const) {
			const gone = Object.keys(attributes[of]).filter(
				(name) => !(name in next[of]),
			);
			const set: Record<string, string> = {};
			for (const name in next[of]) {
				if (attributes[of][name] !== next[of][name])
					set[name] = next[of][name]!;
			}
			if (gone.length > 0 || Object.keys(set).length > 0) {
				host.attributes(of, set, gone);
			}
		}
		attributes = next;

		const now = { html: next.htmlClassNames, body: next.bodyClassNames };
		for (const of of ["html", "body"] as const) {
			const gone = names[of].filter((name) => !now[of].includes(name));
			const add = now[of].filter((name) => !names[of].includes(name));
			if (gone.length > 0 || add.length > 0) host.classNames(of, add, gone);
		}
		names = now;
	}

	return { show };
}
