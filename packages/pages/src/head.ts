// The head of a page: what its components say should be in it, made into
// one list of tags. The rules are here (which tag takes the place of which,
// the order, how a tag is written), and nothing here knows a UI library or
// the DOM: a renderer has the hook that gives the calls, and the browser's
// document is behind a `HeadHost`.

/** The value of an attribute. `true` is the attribute alone. */
export type AttributeValue = string | number | boolean | null | undefined;

/**
 * Attributes of `<html>` or of `<body>`. A later call's value is over an
 * earlier one's, and `false` or `null` takes the attribute away.
 */
export type Attributes = Readonly<Record<string, AttributeValue>>;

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
 * What a component says of the head. Each of the named ones is a tag with a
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
	/** Any other tags. */
	elements?: readonly HeadElement[];
}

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

/** What is in a head that no component has said anything of. */
export const DEFAULT_HEAD: HeadProps = {
	viewport: "width=device-width, initial-scale=1",
	elements: [{ charset: "utf-8" }],
};

/**
 * Makes one head of the calls, the later over the earlier.
 *
 * A tag with a key takes the place of the tag of that key, where the
 * earlier one was. Tags without a key are all there, and those that are
 * written the same are one, where the first was: two components that ask
 * for one stylesheet, or a component that a renderer rendered twice.
 */
export function mergeHead(calls: Iterable<HeadProps>): MergedHead {
	const html: Record<string, string> = {};
	const body: Record<string, string> = {};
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

	return { html, body, tags: all };
}

function assign(
	target: Record<string, string>,
	given: Attributes | undefined,
): void {
	for (const name in given) {
		const value = given[name];
		if (value === undefined) continue;
		const key = name.toLowerCase();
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

	return {
		html: writeAttributes(head.html),
		body: writeAttributes(head.body),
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

/** A call of a component, which may change and go. */
export interface HeadEntry {
	/** What the call says now. */
	set(props: HeadProps): void;
	/** The component is gone. */
	remove(): void;
}

/** Where the calls go: what a renderer's hook is given. */
export interface Head {
	/**
	 * Whether the head is that of one rendering, as on the server: then a
	 * call is made while rendering, and is never changed.
	 */
	readonly still: boolean;
	/**
	 * A place for a call, after those that were asked for before it. It
	 * counts from when it is first set.
	 */
	entry(): HeadEntry;
}

/** A head that is collected and then written. */
export interface StillHead extends Head {
	/** What was said so far, in the order of the entries. */
	calls(): HeadProps[];
}

/** The head of one rendering on the server. */
export function stillHead(): StillHead {
	const said: (HeadProps | undefined)[] = [];

	return {
		still: true,
		entry() {
			const index = said.push(undefined) - 1;
			return {
				set(props) {
					said[index] = props;
				},
				remove() {
					said[index] = undefined;
				},
			};
		},
		calls: () => said.filter((props) => props !== undefined),
	};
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
	/** Calls back soon, before the browser paints. */
	schedule(run: () => void): void;
}

/** The head of a document that stays, and changes with its components. */
export interface LiveHead extends Head {
	/** Brings the document up to what was said, now. */
	flush(): void;
	/**
	 * The page that the server wrote is gone: nothing of what it wrote is
	 * kept any longer against what the components say.
	 */
	settle(): void;
}

/**
 * The head of a document in the browser. A change of a call is in the
 * document soon after, or at once with `flush()`.
 *
 * It changes what it knows to be its own: the elements that the server
 * wrote which are tags that the components say (by key, or by being the
 * same), and what it adds itself. Anything else in the head is somebody
 * else's and is left where it is.
 *
 * A page may be taken over before all of it is there: a part that waits
 * has said its tags on the server and not yet here. So what the server
 * wrote is not judged by the first calls alone. A tag of the server that
 * no call says stays, and is taken when a call says it later. And one
 * with a key that the first calls say otherwise stays as the server wrote
 * it, until the calls say something else of that key than they first did,
 * or until `settle()`.
 */
export function createHead<Element>(host: HeadHost<Element>): LiveHead {
	const said = new Map<number, HeadProps>();
	let entries = 0;
	// What is before the mark, in the order it is in: the head's own, and
	// what the server wrote that no call has said.
	type Known = { tag: Tag; element: Element; own: boolean };
	let known: Known[] | undefined;
	// By key: what the calls first said where the server wrote otherwise,
	// and what the server wrote.
	let held = new Map<string, { said: Tag; server: Tag }>();
	let attributes = { html: {}, body: {} } as Pick<MergedHead, "html" | "body">;
	let waiting = false;

	const changed = () => {
		if (waiting) return;
		waiting = true;
		host.schedule(flush);
	};

	function flush() {
		if (!waiting) return;
		waiting = false;

		const next = mergeHead(
			[...said].sort((a, b) => a[0] - b[0]).map(([, props]) => props),
		);

		let tags = next.tags;
		if (held.size > 0) {
			// The server's, for as long as the calls say what they first did.
			const still: typeof held = new Map();
			tags = tags.map((tag) => {
				const hold = tag.key === undefined ? undefined : held.get(tag.key);
				if (!hold || !sameTag(hold.said, tag)) return tag;
				still.set(tag.key!, hold);
				return hold.server;
			});
			held = still;
		}

		// The first time, what is there is what the server wrote.
		const adopting = known === undefined;
		const before = (known ??= host
			.read()
			.map((read) => ({ ...read, own: false })));
		const taken = new Set<number>();
		const from = tags.map((tag, at) => {
			let found = -1;
			if (tag.key !== undefined) {
				found = before.findIndex(
					(was, index) =>
						!taken.has(index) &&
						was.tag.key === tag.key &&
						was.tag.name === tag.name,
				);

				const server = before[found]?.tag;
				if (adopting && server && !sameTag(server, tag)) {
					if (tags === next.tags) tags = [...tags];
					held.set(tag.key, { said: tag, server });
					tags[at] = server;
				}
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
	}

	return {
		still: false,
		entry() {
			const order = entries++;
			return {
				set(props) {
					said.set(order, props);
					changed();
				},
				remove() {
					if (said.delete(order)) changed();
				},
			};
		},
		flush,
		settle() {
			if (held.size === 0) return;
			held.clear();
			changed();
		},
	};
}
