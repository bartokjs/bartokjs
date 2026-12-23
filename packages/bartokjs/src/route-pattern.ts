import { canonicalizeEncoding } from "./request-target.ts";

/**
 * Parameters of a route pattern, inferred from the pattern's type.
 *
 * A pattern is a path with tokens in braces, in the syntax of RFC 6570:
 *
 * - `{name}` matches one or more characters inside one segment. A segment
 *   can have several parameters, with literal text between them:
 *   `/map/{lat}-{lng}`.
 * - `{+name}` matches the rest of the path, slashes included:
 *   `/files{+rest}`. Its value is empty or starts with a slash. Only literal
 *   text can follow it, and the path must end with that text:
 *   `/files{+path}.json`, `/docs{+page}/edit`.
 *
 * Every parameter is a string. For a pattern whose type is a plain
 * `string`, the parameters are a record of strings.
 *
 * The type only extracts the names, and does not validate the pattern. A
 * malformed pattern is rejected when the route is registered.
 *
 * @example
 * type P = PathParams<"/users/{id}/files{+rest}">;
 * // { id: string; rest: string }
 */
export type PathParams<Pattern extends string> = string extends Pattern
	? Record<string, string>
	: { [Name in ParamNames<Pattern>]: string };

type ParamNames<Pattern extends string> =
	Pattern extends `${string}{${infer Token}}${infer Rest}`
		? (Token extends `+${infer Name}` ? Name : Token) | ParamNames<Rest>
		: never;

/** Parsed route pattern, with its literal text in canonical form. */
export interface ParsedPattern {
	/**
	 * Parts that a path must match, in order. A string is literal text, which
	 * can contain slashes. A {@link DynamicPart} is everything from the first
	 * token of a segment to the end of that segment.
	 */
	parts: readonly (string | DynamicPart)[];
	/**
	 * Parameter names, in order. The name of a `{+name}` token is the last
	 * one.
	 */
	names: readonly string[];
	/** Whether the pattern has a `{+name}` token, after everything in `parts`. */
	rest: boolean;
	/**
	 * Literal text after the `{+name}`, which a path must end with. Empty when
	 * the pattern ends with the token, or has no `{+name}` token.
	 */
	suffix: string;
}

/**
 * Part of a segment from its first token to its end: one or more tokens,
 * with literal text between them and possibly after the last one. Literal
 * text before the first token is not included.
 */
export interface DynamicPart {
	/**
	 * Literal text between the tokens, with one entry fewer than the number
	 * of tokens.
	 */
	inner: readonly string[];
	/** The literal text after the last token, up to the end of the segment. */
	suffix: string;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DOT_SEGMENT = /\/\.\.?(?:\/|$)/;

/**
 * Parses and validates a route pattern.
 *
 * Literal text is canonicalized as a request's path is, so `/café` and
 * `/caf%c3%a9` are the same pattern.
 *
 * @throws {TypeError} for a malformed pattern, with a message that
 * describes the problem.
 */
export function parsePattern(pattern: string): ParsedPattern {
	const parts: (string | DynamicPart)[] = [];
	const names: string[] = [];
	// Set inside `token`, which the compiler does not follow.
	let rest = false as boolean;
	let suffix = "";
	// The pattern again, with `{}` for every token: for checks on segments.
	let shape = "";

	const fail = (reason: string): never => {
		throw new TypeError(`Invalid route pattern "${pattern}": ${reason}`);
	};

	const literal = (from: number, to: number): string => {
		for (let i = from; i < to; i++) {
			const c = pattern.charCodeAt(i);
			if (c === 125 /* } */) fail("a } without a { before it");
			if (c === 63 /* ? */) fail("a pattern cannot have a query string");
			if (c === 35 /* # */ || c === 92 /* \ */ || c <= 32 || c === 127) {
				fail(
					`the character ${JSON.stringify(pattern[i])} is not allowed; percent-encode it`,
				);
			}
		}
		const text = canonicalizeEncoding(pattern.slice(from, to));
		if (text === undefined) return fail("an unpaired surrogate");
		shape += text;
		return text;
	};

	// Reads the token that starts at `open` and returns the index after it.
	const token = (open: number): number => {
		const close = pattern.indexOf("}", open);
		if (close === -1) fail("a { without a } after it");
		let name = pattern.slice(open + 1, close);
		const plus = name.startsWith("+");
		if (plus) name = name.slice(1);

		// The name first: what is said of the token below names it, and
		// would say to write what is refused in its turn.
		if (name === "__proto__") {
			fail('"__proto__" cannot be the name of a parameter');
		}
		if (!NAME.test(name)) {
			fail(
				`"${name}" is not a valid parameter name; use letters, digits and _, not starting with a digit`,
			);
		}

		if (plus) {
			rest = true;
			if (pattern.indexOf("{", close) !== -1) {
				fail(`only literal text can follow {+${name}}`);
			}
			if (pattern.charCodeAt(open - 1) === 47 /* / */) {
				// Without every slash before it, not the last one alone.
				const before = pattern.slice(0, open).replace(/\/+$/, "");
				const after = pattern.slice(close + 1);
				fail(
					`{+${name}} stands for the slash before it too, so the pattern has none there; write "${before}{+${name}}${after}"`,
				);
			}
			// What it takes is whole segments, or nothing.
			shape += "/{}";
		} else {
			shape += "{}";
		}
		if (names.includes(name)) fail(`the name "${name}" is used twice`);
		names.push(name);
		return close + 1;
	};

	const length = pattern.length;
	let i = 0;
	while (i < length) {
		// Literal text up to the next token.
		let open = pattern.indexOf("{", i);
		if (open === -1) open = length;
		if (open > i) parts.push(literal(i, open));
		if (open === length) break;

		i = token(open);
		if (rest) {
			suffix = literal(i, length);
			break;
		}

		// The rest of the segment that this token is in.
		const inner: string[] = [];
		for (;;) {
			let end = i;
			while (end < length) {
				const c = pattern.charCodeAt(end);
				if (c === 47 /* / */ || c === 123 /* { */) break;
				end++;
			}
			const text = literal(i, end);
			i = end;
			if (
				i === length ||
				pattern.charCodeAt(i) === 47 /* / */ ||
				pattern.charCodeAt(i + 1) === 43 /* + */
			) {
				parts.push({ inner, suffix: text });
				break;
			}
			if (text === "") {
				fail("two parameters need literal text between them");
			}
			inner.push(text);
			i = token(i);
		}
	}

	if (shape.charCodeAt(0) !== 47 /* / */) fail("a pattern must start with /");
	if (shape.includes("//")) fail("an empty segment");
	if (shape.length > 1 && shape.endsWith("/")) {
		fail("a pattern cannot end with a slash");
	}
	if (DOT_SEGMENT.test(shape)) fail("a . or .. segment");

	return { parts, names, rest, suffix };
}
