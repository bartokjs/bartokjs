import { parsePattern } from "./route-pattern.ts";

/** Result of {@link RouteMatcher.find}. */
export type FindResult<T> = RouteMatch<T> | RouteMiss;

/** Result of a lookup that found a route for the method and the path. */
export interface RouteMatch<T> {
	found: true;
	/** Data that the route was added with. */
	data: T;
	/**
	 * The route's parameters. A `{name}` value is percent-decoded. A
	 * `{+name}` value is the rest of the path, unchanged. The object must not
	 * be modified.
	 */
	params: Readonly<Record<string, string>>;
}

/** Result of a lookup that found no route for the request. */
export interface RouteMiss {
	found: false;
	/**
	 * - `404`: no route has this path.
	 * - `405`: routes have this path, but none of them for this method.
	 * - `400`: a route matches, but a parameter is not valid percent-encoded
	 *   UTF-8.
	 */
	status: 400 | 404 | 405;
	/** Methods that the routes with this path have, for a 405. */
	allow: string[] | undefined;
}

// What follows up to `RouteMatcher` is the tree that both variants of the
// engine work on. It is exported for the compiled variant and is not part of
// the package's interface.

/** One route. */
export interface Entry<T> {
	data: T;
	names: readonly string[];
	rest: boolean;
	// For a route without parameters: the one result of every lookup that
	// finds it.
	result: RouteMatch<T> | undefined;
	// Whether this stands in for `HEAD`, put there by a `GET` route. A
	// `HEAD` route of the same pattern comes before it.
	implicit: boolean;
	// The next route for the same method at the same place, for when this one
	// declines. In the order in which the routes were added, with the ones
	// that stand in for `HEAD` after the `HEAD` routes.
	next: Entry<T> | undefined;
}

/**
 * Routes that end at the same node of the tree, by method. The empty string
 * stands for every method.
 *
 * A `GET` route is also stored under `HEAD`, after the `HEAD` routes. So a
 * `HEAD` request is answered by a `HEAD` route, else by the `GET` route,
 * else by a route for every method, and the methods of a 405 include `HEAD`.
 *
 * The bucket holds a method's first route. The method's other routes follow
 * it through `next`, and only a lookup that continues after a route declined
 * reads them.
 */
export type Bucket<T> = Map<string, Entry<T>>;

/**
 * Routes that end at the same node of the tree with a `{+name}` and the same
 * literal text after it.
 */
export interface Suffixed<T> {
	suffix: string;
	bucket: Bucket<T>;
}

/**
 * Node of the radix tree that holds the routes. A node matches a part of the
 * path: literal text (`prefix`), or, for a dynamic node, everything from the
 * first token of a segment to the end of that segment.
 */
export class Node<T> {
	prefix: string;
	// The code of the first character of `prefix`.
	first: number;
	// Literal text that can follow. No two start with the same character.
	statics: Node<T>[] | undefined = undefined;
	// Dynamic segments that can follow. The ones with more literal text come
	// first.
	dynamics: Node<T>[] | undefined = undefined;
	// Routes that end here.
	bucket: Bucket<T> | undefined = undefined;
	// Routes that end here with a `{+name}`.
	rest: Bucket<T> | undefined = undefined;
	// Routes that end here with a `{+name}` and literal text after it, by
	// that text, the longest first. Where there are any, `rest` is there
	// too, with nothing in it if need be: the lookup asks for `rest` alone
	// where it decides whether it may have to come back to a node.
	suffixed: Suffixed<T>[] | undefined = undefined;
	// Only for a dynamic node: the literal text between its tokens and after
	// the last one.
	inner: readonly string[];
	suffix: string;

	constructor(prefix: string, inner: readonly string[], suffix: string) {
		this.prefix = prefix;
		this.first = prefix.charCodeAt(0);
		this.inner = inner;
		this.suffix = suffix;
	}
}

const NO_INNER: readonly string[] = [];
export const NO_PARAMS: Readonly<Record<string, string>> = Object.freeze({});
export const NOT_FOUND: RouteMiss = Object.freeze({
	found: false,
	status: 404,
	allow: undefined,
});
export const BAD_PARAMETER: RouteMiss = Object.freeze({
	found: false,
	status: 400,
	allow: undefined,
});

/**
 * Returns a matcher's tree, for the compiled variant. Set from inside the
 * class, because only the class can access the tree.
 */
export let rootOf: <T>(matcher: RouteMatcher<T>) => Node<T>;

/**
 * Matcher that finds the route for a method and a path.
 *
 * How routes are matched:
 *
 * - The path must be in canonical form, as `parseRequestTarget()` returns
 *   it.
 * - Literal text wins over a parameter, and a parameter wins over a
 *   `{+name}`. Among segments with parameters, the one with more literal
 *   text is tried first. The order in which routes were added does not
 *   matter, except between two segments with the same amount of literal
 *   text.
 * - Among routes with a `{+name}`, the one with more of the path before the
 *   token wins, and then the one with more text after it: `/a/b{+rest}`
 *   before `/a{+rest}/c.json` before `/a{+rest}.json` before `/a{+rest}`.
 * - Text after a `{+name}` must be at the end of the path, and must not
 *   start inside a percent-escape. A parameter in the segment before the
 *   token takes the whole segment, so `/u/{id}{+rest}.json` does not match
 *   `/u/7.json`.
 * - The path is matched first, then the method. If the best route for a
 *   path has no handler for the method, the next best route is tried. So a
 *   miss is a 405 only when routes match the path and none of them has the
 *   method.
 * - A parameter requires at least one character and never crosses a slash.
 * - Literal text between two parameters matches at its first occurrence,
 *   and literal text never matches inside a percent-escape. With
 *   `/convert/{from}2{to}`, the `2` of `/convert/new%20york2boston` is the
 *   one after `york`.
 * - Trailing slashes are ignored, except by a `{+name}` at the end of the
 *   pattern.
 * - For a route without parameters, every lookup returns the same frozen
 *   object.
 *
 * This is the plain variant of the engine. It walks the tree for every
 * request, and it works on every platform.
 */
export class RouteMatcher<T> {
	#root = new Node<T>("", NO_INNER, "");

	static {
		rootOf = (matcher) => matcher.#root;
	}

	/**
	 * Adds a route.
	 *
	 * @param method The method in upper case, or the empty string for every
	 * method. A route for a method wins over a route for every method.
	 * @param pattern The route pattern. See `PathParams` for the syntax.
	 * @throws {TypeError} for a malformed pattern.
	 *
	 * A second route with the same method and the same pattern (parameter
	 * names are ignored) is kept behind the first. `find()` never returns it.
	 * `findNext()` returns it once the first route has declined.
	 *
	 * @returns The data of the existing first route with the same method and
	 * pattern, or `undefined` when this route is the only one.
	 */
	add(method: string, pattern: string, data: T): T | undefined {
		const parsed = parsePattern(pattern);

		let node = this.#root;
		for (const part of parsed.parts) {
			if (typeof part === "string") {
				node = insertStatic(node, part);
				continue;
			}

			const dynamics = (node.dynamics ??= []);
			let next = dynamics.find(
				(other) =>
					other.suffix === part.suffix &&
					other.inner.length === part.inner.length &&
					other.inner.every((text, i) => text === part.inner[i]),
			);
			if (!next) {
				next = new Node<T>("", part.inner, part.suffix);
				// Before the first one with less literal text.
				const weight = literalLength(next);
				let at = dynamics.length;
				while (at > 0 && literalLength(dynamics[at - 1]!) < weight) at--;
				dynamics.splice(at, 0, next);
			}
			node = next;
		}

		let bucket: Bucket<T>;
		if (!parsed.rest) {
			bucket = node.bucket ??= new Map();
		} else {
			bucket = node.rest ??= new Map();
			const suffix = parsed.suffix;
			if (suffix !== "") {
				const suffixed = (node.suffixed ??= []);
				let same = suffixed.find((other) => other.suffix === suffix);
				if (!same) {
					same = { suffix, bucket: new Map() };
					// Before the first one with less text.
					let at = suffixed.length;
					while (at > 0 && suffixed[at - 1]!.suffix.length < suffix.length) {
						at--;
					}
					suffixed.splice(at, 0, same);
				}
				bucket = same.bucket;
			}
		}
		const entry: Entry<T> = {
			data,
			names: parsed.names,
			rest: parsed.rest,
			result:
				parsed.names.length === 0
					? Object.freeze({ found: true, data, params: NO_PARAMS })
					: undefined,
			implicit: false,
			next: undefined,
		};
		const first = bucket.get(method);
		insert(bucket, method, entry);
		// A `GET` route answers a `HEAD` too, after the `HEAD` routes.
		if (method === "GET") {
			insert(bucket, "HEAD", { ...entry, implicit: true });
		}
		return first === undefined || first.implicit ? undefined : first.data;
	}

	/**
	 * Finds the route for a request.
	 *
	 * @param method The method as sent. Methods are case-sensitive. A `HEAD`
	 * request matches the `GET` route of a path that has no `HEAD` route.
	 * @param path The canonical path, without the query string.
	 */
	find(method: string, path: string): FindResult<T> {
		let end = path.length;
		while (end > 1 && path.charCodeAt(end - 1) === 47 /* / */) end--;

		valueCount = 0;
		allowed = undefined;
		const entry = walk(this.#root, path, 0, end, method);

		if (entry === undefined) {
			return allowed === undefined
				? NOT_FOUND
				: { found: false, status: 405, allow: [...allowed] };
		}

		const result = entry.result;
		if (result !== undefined) return result;

		const names = entry.names;
		const count = names.length;
		const params: Record<string, string> = {};
		// The last value of a route with a `{+name}` stays as it is.
		const decoded = entry.rest ? count - 1 : count;
		for (let i = 0; i < count; i++) {
			let value = values[i]!;
			if (i < decoded && value.indexOf("%") !== -1) {
				try {
					value = decodeURIComponent(value);
				} catch {
					return BAD_PARAMETER;
				}
			}
			params[names[i]!] = value;
		}

		return { found: true, data: entry.data, params };
	}

	/**
	 * Finds the route for a request as `find()` does, ignoring the routes in
	 * `declined`. Used to continue a lookup after a route has declined.
	 *
	 * @param declined The data of the routes to skip.
	 */
	findNext(
		method: string,
		path: string,
		declined: ReadonlySet<T>,
	): FindResult<T> {
		return findNext(this.#root, method, path, declined);
	}
}

// Puts a route behind the ones that its bucket has for the method: at the
// end, or, for a route that does not stand in for `HEAD`, before the ones
// that do.
function insert<T>(bucket: Bucket<T>, method: string, entry: Entry<T>): void {
	let last = bucket.get(method);
	if (last === undefined || (last.implicit && !entry.implicit)) {
		entry.next = last;
		bucket.set(method, entry);
		return;
	}
	while (last.next !== undefined && (entry.implicit || !last.next.implicit)) {
		last = last.next;
	}
	entry.next = last.next;
	last.next = entry;
}

// The values of the parameters of the request being looked up, and the
// methods of the routes that had its path but not its method. A lookup runs
// from start to end without a break, so one set serves every matcher.
//
// `values` is never made shorter: `valueCount` says how many are in use.
// Setting the length to zero for every request makes the engine give up the
// array's storage and allocate it again, which cost a parametric lookup a
// sixth of its time. The array keeps the last few values alive instead.
const values: string[] = [];
let valueCount = 0;
let allowed: Set<string> | undefined;

function disallow(bucket: Bucket<unknown>): void {
	allowed ??= new Set();
	for (const method of bucket.keys()) allowed.add(method);
}

// Matches the path from `pos` on, where `node` itself is already matched.
// On success the values of the parameters are in `values`.
function walk<T>(
	node: Node<T>,
	path: string,
	pos: number,
	end: number,
	method: string,
): Entry<T> | undefined {
	for (;;) {
		if (pos === end) {
			const bucket = node.bucket;
			if (bucket !== undefined) {
				const entry = bucket.get(method) ?? bucket.get("");
				if (entry !== undefined) return entry;
				disallow(bucket);
			}
			break;
		}

		// Literal text first. At most one child can start with this character.
		let child: Node<T> | undefined;
		const statics = node.statics;
		if (statics !== undefined) {
			const first = path.charCodeAt(pos);
			for (let i = 0; i < statics.length; i++) {
				const candidate = statics[i]!;
				if (candidate.first !== first) continue;
				const prefix = candidate.prefix;
				const length = prefix.length;
				if (pos + length <= end) {
					let same = 1;
					while (
						same < length &&
						path.charCodeAt(pos + same) === prefix.charCodeAt(same)
					) {
						same++;
					}
					if (same === length) child = candidate;
				}
				break;
			}
		}

		const dynamics = node.dynamics;
		if (child !== undefined) {
			const next = pos + child.prefix.length;
			if (dynamics === undefined && node.rest === undefined) {
				// Nothing else can match from this node, so there is nothing to
				// come back to: go on without a call.
				node = child;
				pos = next;
				continue;
			}
			const entry = walk(child, path, next, end, method);
			if (entry !== undefined) return entry;
		}

		if (dynamics !== undefined) {
			const entry = walkDynamics(dynamics, path, pos, end, method);
			if (entry !== undefined) return entry;
		}
		break;
	}

	// A `{+name}` takes what is left: see `walkRest`, which is apart from
	// this function for the length of this one.
	const rest = node.rest;
	return rest === undefined
		? undefined
		: walkRest(node, rest, path, pos, end, method);
}

// Tries the routes with a `{+name}` that end at `node`: what is left of the
// path is theirs, if that is nothing or starts a segment.
//
// It is apart from `walk` for the length of that one. An engine puts a
// function into the one that calls it only up to a length (460 bytecodes in
// V8, and `walk` had 456 with the first half of this in it). Beyond it every
// lookup was slower by a tenth, the ones that never come here too.
function walkRest<T>(
	node: Node<T>,
	rest: Bucket<T>,
	path: string,
	pos: number,
	end: number,
	method: string,
): Entry<T> | undefined {
	// First the ones with text after the token, the longest text first. The
	// path has to end with the text, and not from inside a percent-escape.
	const suffixed = node.suffixed;
	if (suffixed !== undefined) {
		for (let i = 0; i < suffixed.length; i++) {
			const { suffix, bucket } = suffixed[i]!;
			const valueEnd = end - suffix.length;
			if (
				valueEnd < pos ||
				(valueEnd !== pos && path.charCodeAt(pos) !== 47) /* / */ ||
				!path.startsWith(suffix, valueEnd) ||
				path.charCodeAt(valueEnd - 1) === 37 /* % */ ||
				path.charCodeAt(valueEnd - 2) === 37
			) {
				continue;
			}
			const entry = bucket.get(method) ?? bucket.get("");
			if (entry !== undefined) {
				values[valueCount++] = path.slice(pos, valueEnd);
				return entry;
			}
			disallow(bucket);
		}
	}

	if (pos === path.length || path.charCodeAt(pos) === 47 /* / */) {
		const entry = rest.get(method) ?? rest.get("");
		if (entry !== undefined) {
			values[valueCount++] = path.slice(pos);
			return entry;
		}
		// It has nothing where every route here has text after its token.
		if (rest.size !== 0) disallow(rest);
	}

	return undefined;
}

// Tries the dynamic segments that can start at `pos`.
function walkDynamics<T>(
	dynamics: Node<T>[],
	path: string,
	pos: number,
	end: number,
	method: string,
): Entry<T> | undefined {
	let segmentEnd = path.indexOf("/", pos);
	if (segmentEnd === -1 || segmentEnd > end) segmentEnd = end;
	// A parameter needs at least one character.
	if (segmentEnd === pos) return undefined;

	const mark = valueCount;

	for (let i = 0; i < dynamics.length; i++) {
		const node = dynamics[i]!;

		// The text after the last token must be at the end of the segment,
		// and not inside a percent-escape: the `A` of `%2A` is no `A`.
		const suffix = node.suffix;
		const valueEnd = segmentEnd - suffix.length;
		if (
			suffix !== "" &&
			(valueEnd <= pos ||
				!path.startsWith(suffix, valueEnd) ||
				path.charCodeAt(valueEnd - 1) === 37 /* % */ ||
				path.charCodeAt(valueEnd - 2) === 37)
		) {
			continue;
		}

		// Each text between two tokens is taken where it occurs first, leaving
		// the token before it at least one character. What starts inside a
		// percent-escape is not an occurrence.
		const inner = node.inner;
		let at = pos;
		let matched = true;
		for (let j = 0; j < inner.length; j++) {
			const text = inner[j]!;
			let found = path.indexOf(text, at + 1);
			while (
				found !== -1 &&
				(path.charCodeAt(found - 1) === 37 /* % */ ||
					path.charCodeAt(found - 2) === 37)
			) {
				found = path.indexOf(text, found + 1);
			}
			if (found === -1 || found + text.length > valueEnd) {
				matched = false;
				break;
			}
			values[valueCount++] = path.slice(at, found);
			at = found + text.length;
		}

		if (matched && valueEnd > at) {
			values[valueCount++] = path.slice(at, valueEnd);
			const entry = walk(node, path, segmentEnd, end, method);
			if (entry !== undefined) return entry;
		}

		valueCount = mark;
	}

	return undefined;
}

function literalLength(node: Node<unknown>): number {
	let length = node.suffix.length;
	for (const text of node.inner) length += text.length;
	return length;
}

// Finds or makes the node where `text` ends when it is followed from `node`,
// splitting a node whose text is shared only in part.
function insertStatic<T>(node: Node<T>, text: string): Node<T> {
	while (text !== "") {
		const statics = (node.statics ??= []);
		const first = text.charCodeAt(0);
		const at = statics.findIndex((other) => other.first === first);
		if (at === -1) {
			const added = new Node<T>(text, NO_INNER, "");
			statics.push(added);
			return added;
		}
		let child = statics[at]!;

		const prefix = child.prefix;
		let common = 1;
		while (
			common < prefix.length &&
			common < text.length &&
			prefix.charCodeAt(common) === text.charCodeAt(common)
		) {
			common++;
		}

		if (common < prefix.length) {
			// Put a node for the shared text between the two.
			const shared = new Node<T>(prefix.slice(0, common), NO_INNER, "");
			child.prefix = prefix.slice(common);
			child.first = child.prefix.charCodeAt(0);
			shared.statics = [child];
			statics[at] = shared;
			child = shared;
		}

		text = text.slice(common);
		node = child;
	}

	return node;
}

// What follows is the lookup of `findNext`: the same rules as `walk` and
// `walkDynamics`, written plainly and apart from them. A lookup that leaves
// routes out is rare, and the two functions above are sensitive to their
// shape: a check for it inside them made every lookup slower (by a quarter
// for a route without parameters). The tests compare the two on the same
// routes.

function findNext<T>(
	root: Node<T>,
	method: string,
	path: string,
	declined: ReadonlySet<T>,
): FindResult<T> {
	let end = path.length;
	while (end > 1 && path.charCodeAt(end - 1) === 47 /* / */) end--;

	const found: string[] = [];
	const methods = new Set<string>();

	// The first route from `entry` on that is not left out.
	const remaining = (entry: Entry<T> | undefined): Entry<T> | undefined => {
		while (entry !== undefined && declined.has(entry.data)) entry = entry.next;
		return entry;
	};

	const pick = (bucket: Bucket<T>): Entry<T> | undefined => {
		const entry = remaining(bucket.get(method)) ?? remaining(bucket.get(""));
		if (entry === undefined) {
			// A method whose routes are all left out is not one that the path
			// has.
			for (const [other, first] of bucket) {
				if (remaining(first) !== undefined) methods.add(other);
			}
		}
		return entry;
	};

	// Whether the character at `index` is one of the two of a
	// percent-escape. Every `%` of a path starts one.
	const inEscape = (index: number): boolean =>
		path.charCodeAt(index - 1) === 37 /* % */ ||
		path.charCodeAt(index - 2) === 37;

	const walkNext = (node: Node<T>, pos: number): Entry<T> | undefined => {
		if (pos === end) {
			const entry = node.bucket && pick(node.bucket);
			if (entry !== undefined) return entry;
		} else {
			// Literal text first. At most one child can start with this
			// character.
			const child = node.statics?.find(
				(candidate) =>
					pos + candidate.prefix.length <= end &&
					path.startsWith(candidate.prefix, pos),
			);
			if (child !== undefined) {
				const entry = walkNext(child, pos + child.prefix.length);
				if (entry !== undefined) return entry;
			}

			let segmentEnd = path.indexOf("/", pos);
			if (segmentEnd === -1 || segmentEnd > end) segmentEnd = end;
			// A parameter needs at least one character.
			for (const dynamic of segmentEnd === pos ? [] : (node.dynamics ?? [])) {
				const mark = found.length;

				// The text after the last token must be at the end of the
				// segment, and not inside a percent-escape.
				const valueEnd = segmentEnd - dynamic.suffix.length;
				if (
					dynamic.suffix !== "" &&
					(valueEnd <= pos ||
						!path.startsWith(dynamic.suffix, valueEnd) ||
						inEscape(valueEnd))
				) {
					continue;
				}

				// Each text between two tokens is taken where it occurs first,
				// leaving the token before it at least one character. What
				// starts inside a percent-escape is not an occurrence.
				let at = pos;
				let matched = true;
				for (const text of dynamic.inner) {
					let index = path.indexOf(text, at + 1);
					while (index !== -1 && inEscape(index)) {
						index = path.indexOf(text, index + 1);
					}
					if (index === -1 || index + text.length > valueEnd) {
						matched = false;
						break;
					}
					found.push(path.slice(at, index));
					at = index + text.length;
				}

				if (matched && valueEnd > at) {
					found.push(path.slice(at, valueEnd));
					const entry = walkNext(dynamic, segmentEnd);
					if (entry !== undefined) return entry;
				}

				found.length = mark;
			}
		}

		// A `{+name}` takes what is left, if that is nothing or starts a
		// segment. First the ones with text after the token, which the path
		// has to end with.
		for (const { suffix, bucket } of node.suffixed ?? []) {
			const valueEnd = end - suffix.length;
			if (
				valueEnd < pos ||
				(valueEnd !== pos && path.charCodeAt(pos) !== 47) /* / */ ||
				!path.startsWith(suffix, valueEnd) ||
				inEscape(valueEnd)
			) {
				continue;
			}
			const entry = pick(bucket);
			if (entry !== undefined) {
				found.push(path.slice(pos, valueEnd));
				return entry;
			}
		}
		const bucket = node.rest;
		if (
			bucket !== undefined &&
			(pos === path.length || path.charCodeAt(pos) === 47) /* / */
		) {
			const entry = pick(bucket);
			if (entry !== undefined) {
				found.push(path.slice(pos));
				return entry;
			}
		}

		return undefined;
	};

	const entry = walkNext(root, 0);
	if (entry === undefined) {
		return methods.size === 0
			? NOT_FOUND
			: { found: false, status: 405, allow: [...methods] };
	}
	if (entry.result !== undefined) return entry.result;

	const names = entry.names;
	const params: Record<string, string> = {};
	// The last value of a route with a `{+name}` stays as it is.
	const decoded = entry.rest ? names.length - 1 : names.length;
	for (let i = 0; i < names.length; i++) {
		let value = found[i]!;
		if (i < decoded && value.includes("%")) {
			try {
				value = decodeURIComponent(value);
			} catch {
				return BAD_PARAMETER;
			}
		}
		params[names[i]!] = value;
	}

	return { found: true, data: entry.data, params };
}
