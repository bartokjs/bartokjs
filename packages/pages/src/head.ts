// The head of a page: what its levels say should be in it (the `head` that
// a page or a layout exports), made into one list of tags. The rules are
// here (which tag takes the place of which, the order, how a tag is
// written), and nothing here knows a UI library or the DOM: the browser's
// document is behind a `HeadHost`.

/** The value of an attribute. `true` is the attribute alone. */
export type AttributeValue = string | number | boolean | null | undefined;

/**
 * Attributes of `<html>` or of `<body>`. A later call's value is over an
 * earlier one's, and `false` or `null` takes the attribute away.
 *
 * `class` is not among them: its names are said by themselves
 * (`htmlClassNames`, `bodyClassNames`), since the class of these two is
 * seldom the head's alone.
 */
export type Attributes = Readonly<Record<string, AttributeValue>> & {
	readonly class?: never;
};

/**
 * Names in the class of `<html>` or of `<body>`. The names of all calls
 * are there together, and `false` or `null` takes away a name that an
 * earlier call gave. A name that something else put there is not the
 * head's, and stays.
 */
export type ClassNames = Readonly<Record<string, boolean | null | undefined>>;

/**
 * A `<meta>`. One with a `name` takes the place of an earlier one of that
 * name, unless it has a key of its own.
 */
export interface MetaElement {
	tagName?: "meta";
	/** Tags of one key are one tag: the later takes the earlier's place. */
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

/** A script. What `textContent` has is written so that it cannot end it. */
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

/** Takes away the tag of a key that an earlier call gave. */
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
 * What a level says of the head. Each of the named ones is a tag with a
 * key of that name, and `null` takes away what an earlier call gave.
 *
 * There is no `<base>`: the navigation has it.
 */
export interface HeadProps {
	title?: string | null;
	/** `<meta name="viewport">`. There is one unless it is taken away. */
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

/** Where the page is: what a level's `head` is given beside the props. */
export interface HeadInfo<Params = Readonly<Record<string, string>>> {
	/** The URL of the page, without a fragment. */
	readonly url: URL;
	/** The parameters of the page's path. */
	readonly params: Params;
}

/**
 * The `head` that a page or a layout exports: what the head has, or a
 * function that says it from the props of the level's component. It is no
 * component and calls no hooks: the server and the browser both call it,
 * before anything is rendered.
 */
export type HeadOf<Props = any, Params = Readonly<Record<string, string>>> =
	HeadProps | ((props: Props, info: HeadInfo<Params>) => HeadProps);

/** A tag of the head, as it is written and as it is in a document. */
export interface Tag {
	readonly name: string;
	readonly key: string | undefined;
	/** By name in lower case. An empty value is the attribute alone. */
	readonly attributes: Readonly<Record<string, string>>;
	/**
	 * What is inside. Of a title it is the text. Of a style, a script and a
	 * `noscript` it is the source, as a document has it.
	 */
	readonly text: string | undefined;
}

/** What the calls come to. */
export interface MergedHead {
	html: Record<string, string>;
	body: Record<string, string>;
	/** The names in the class of each, in the order they were first said. */
	htmlClassNames: string[];
	bodyClassNames: string[];
	/** In the order they are written in. */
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

/** What is in a head that no level has said anything of. */
export const DEFAULT_HEAD: HeadProps = {
	viewport: "width=device-width, initial-scale=1",
	elements: [{ charset: "utf-8" }],
};

/**
 * Makes one head of the calls, the later over the earlier.
 *
 * A tag with a key takes the place of the tag of that key, where the
 * earlier one was. Tags without a key are all there, and those that are
 * written the same are one, where the first was: two levels that ask for
 * one stylesheet.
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

/** The key that a tag has without being given one. */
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

/** The mark after the head's own tags, for the browser to find them by. */
export const HEAD_END_NAME = "bartok-pages-head-end";

/** A head as it is written into a document. */
export interface RenderedHead {
	/** The attributes of `<html>`, with a space before each. */
	html: string;
	/** The attributes of `<body>`. */
	body: string;
	/** The tags, with the mark at their end. */
	tags: string;
}

/**
 * Writes a head. After its tags comes a `<meta>` that says that they end
 * there: a comment or an attribute on each would say it too, but there
 * are tools that take the one away and tools that mind the other.
 */
export function renderHead(head: MergedHead): RenderedHead {
	let tags = "";
	for (const tag of head.tags) tags += writeTag(tag);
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

/** Whether two tags are written the same. The key is not a part of that. */
export function sameTag(a: Tag, b: Tag): boolean {
	if (a.name !== b.name || a.text !== b.text) return false;

	const names = Object.keys(a.attributes);
	if (names.length !== Object.keys(b.attributes).length) return false;
	return names.every((name) => a.attributes[name] === b.attributes[name]);
}

/**
 * A document's head, as the head needs it. `Element` is whatever the host
 * has for an element.
 */
export interface HeadHost<Element = unknown> {
	/**
	 * The tags that are before the mark, with their elements, in the order
	 * they are in. Asked once, for what the server wrote.
	 */
	read(): { tag: Tag; element: Element }[];
	/** Makes an element, which is not in the document yet. */
	create(tag: Tag): Element;
	/** Makes an element that was one tag another, of the same name. */
	update(element: Element, from: Tag, to: Tag): void;
	/** Puts an element before another, or before the mark. */
	place(element: Element, before: Element | undefined): void;
	remove(element: Element): void;
	/** Sets attributes of `<html>` or of `<body>`, and takes some away. */
	attributes(
		of: "html" | "body",
		set: Readonly<Record<string, string>>,
		remove: readonly string[],
	): void;
	/**
	 * Adds names to the class of `<html>` or of `<body>`, and takes some
	 * away. The other names that are there stay.
	 */
	classNames(
		of: "html" | "body",
		add: readonly string[],
		remove: readonly string[],
	): void;
}

/** The head of a document that stays, and changes with its pages. */
export interface LiveHead {
	/** Makes the document's head what the calls come to, now. */
	show(calls: Iterable<HeadProps>): void;
}

/**
 * The head of a document in the browser.
 *
 * It changes what it knows to be its own: the elements that the server
 * wrote which are tags that the calls say (by key, or by being the same),
 * and what it adds itself. Anything else in the head is somebody else's
 * and is left where it is. So are the attributes of `<html>` and of
 * `<body>` that no call has named, and the names in their classes that no
 * call has said.
 *
 * The first calls are those of the page that the server wrote, made from
 * the same data: what they say is there already, and nothing is changed.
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
