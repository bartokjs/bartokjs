/** The parts of an origin-form request target (`/path?query`). */
export interface RequestTarget {
	/**
	 * The path in canonical form. It always starts with `/`.
	 *
	 * - Dot segments are resolved, including percent-encoded ones.
	 * - A percent-encoded letter, digit, `-`, `.`, `_`, or `~` is decoded.
	 *   Nothing else is decoded, so `%2F` never becomes a segment boundary.
	 * - Percent-encodings use upper-case hex digits.
	 * - Characters that are not allowed in a path are percent-encoded, and so
	 *   is a `%` that does not start a valid encoding.
	 */
	path: string;
	/**
	 * The query string as sent, including the leading `?`, or the empty string
	 * when the target has no `?`.
	 */
	queryString: string;
}

/**
 * Splits an origin-form request target into its path and query string, and
 * canonicalizes the path.
 *
 * Returns `undefined` for an invalid target, which gets a 400: a target that
 * does not start with `/`, or that contains `#`, a backslash, a space, a
 * control character, or an unpaired surrogate.
 *
 * Route patterns must be canonicalized with the same function, so that a
 * request and a route for the same path have the same string.
 */
export function parseRequestTarget(target: string): RequestTarget | undefined {
	if (target.charCodeAt(0) !== 47 /* / */) return undefined;

	// One pass decides whether the path can be used as it is. Everything
	// costly is behind `needsWork`, which a clean path never sets.
	const length = target.length;
	let needsWork = false;
	let i = 1;
	for (; i < length; i++) {
		const c = target.charCodeAt(i);
		if (c > 127) {
			needsWork = true;
			continue;
		}
		const kind = KINDS[c]!;
		if (kind === PLAIN) continue;
		if (kind === QUERY) break;
		if (kind === DOT) {
			// A dot segment is `.` or `..` filling a whole segment.
			if (target.charCodeAt(i - 1) === 47 /* / */) {
				let next = target.charCodeAt(i + 1);
				if (next === 46 /* . */) next = target.charCodeAt(i + 2);
				// `next !== next` is true only for NaN: the end of the string.
				if (next !== next || next === 47 /* / */ || next === 63 /* ? */) {
					needsWork = true;
				}
			}
			continue;
		}
		if (kind === REJECT) return undefined;
		needsWork = true;
	}

	let path = i === length ? target : target.slice(0, i);
	let queryString = "";
	if (i !== length) {
		// The query string is kept as sent, but it is still part of the
		// request line.
		for (let j = i + 1; j < length; j++) {
			const c = target.charCodeAt(j);
			if (c <= 32 || c === 35 /* # */ || c === 127) return undefined;
		}
		queryString = target.slice(i);
	}

	if (needsWork) {
		const encoded = canonicalizeEncoding(path);
		if (encoded === undefined) return undefined;
		path = DOT_SEGMENT.test(encoded) ? resolveDotSegments(encoded) : encoded;
	}

	return { path, queryString };
}

const PLAIN = 0;
const QUERY = 1; // ?
const DOT = 2; // .
const PERCENT = 3; // %
const ENCODE = 4; // Not allowed in a path, but harmless once encoded
const REJECT = 5; // # \ space, control characters

// The kind of each ASCII character. What stays PLAIN is what RFC 3986 allows
// in a path, plus the slash.
const KINDS = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
	if (c <= 32 || c === 127) KINDS[c] = REJECT;
}
for (const char of '"<>[]^`{|}') KINDS[char.charCodeAt(0)] = ENCODE;
KINDS[35 /* # */] = REJECT;
KINDS[92 /* \ */] = REJECT;
KINDS[37 /* % */] = PERCENT;
KINDS[46 /* . */] = DOT;
KINDS[63 /* ? */] = QUERY;

const HEX = "0123456789ABCDEF";

const DOT_SEGMENT = /\/\.\.?(?:\/|$)/;

function hexValue(c: number): number {
	if (c >= 48 && c <= 57) return c - 48; // 0-9
	if (c >= 65 && c <= 70) return c - 55; // A-F
	if (c >= 97 && c <= 102) return c - 87; // a-f
	return -1;
}

// Brings percent-encoding to one spelling. Returns the same string when
// nothing has to change, and `undefined` for an unpaired surrogate.
// Exported for route patterns, whose literal text must end up spelled the
// same way as the path of a request.
/**
 * Returns the canonical form of a path that a request is rewritten to.
 *
 * @throws {TypeError} for an invalid request path, and for a path with a
 * query string.
 */
export function parseRewriteTarget(path: string): string {
	const parsed = parseRequestTarget(path);
	if (parsed === undefined) {
		throw new TypeError(`A request cannot be rewritten to ${path}`);
	}
	if (parsed.queryString !== "") {
		throw new TypeError(
			`A request can only be rewritten to a path without a query string: ${path}`,
		);
	}
	return parsed.path;
}

export function canonicalizeEncoding(path: string): string | undefined {
	const length = path.length;
	let result = "";
	// Start of the part that has not been copied to `result` yet.
	let pending = 0;

	for (let i = 0; i < length; i++) {
		const c = path.charCodeAt(i);

		if (c > 127) {
			let end = i + 1;
			while (end < length && path.charCodeAt(end) > 127) end++;
			let encoded: string;
			try {
				encoded = encodeURIComponent(path.slice(i, end));
			} catch {
				return undefined;
			}
			result += path.slice(pending, i) + encoded;
			i = end - 1;
			pending = end;
			continue;
		}

		const kind = KINDS[c]!;

		if (kind === ENCODE) {
			result += path.slice(pending, i) + "%" + HEX[c >> 4]! + HEX[c & 15]!;
			pending = i + 1;
			continue;
		}

		if (kind !== PERCENT) continue;

		const high = hexValue(path.charCodeAt(i + 1));
		const low = hexValue(path.charCodeAt(i + 2));
		if (high === -1 || low === -1) {
			// Not an encoding: the percent sign itself gets encoded.
			result += path.slice(pending, i) + "%25";
			pending = i + 1;
			continue;
		}

		const value = high * 16 + low;
		if (
			(value >= 97 && value <= 122) || // a-z
			(value >= 65 && value <= 90) || // A-Z
			(value >= 48 && value <= 57) || // 0-9
			value === 45 || // -
			value === 46 || // .
			value === 95 || // _
			value === 126 // ~
		) {
			result += path.slice(pending, i) + String.fromCharCode(value);
			pending = i + 3;
		} else if (
			path.charCodeAt(i + 1) > 96 ||
			path.charCodeAt(i + 2) > 96 // a lower-case hex digit
		) {
			result += path.slice(pending, i) + "%" + HEX[high]! + HEX[low]!;
			pending = i + 3;
		}
		i += 2;
	}

	return pending === 0 ? path : result + path.slice(pending);
}

// Works on segments and never goes through `new URL`, which would read the
// first segment of `//host/..` as a host.
function resolveDotSegments(path: string): string {
	const input = path.split("/");
	const output: string[] = [];
	const last = input.length - 1;
	// The first element is the empty string before the leading slash.
	for (let i = 1; i <= last; i++) {
		const segment = input[i]!;
		if (segment === "..") {
			output.pop();
			if (i === last) output.push("");
		} else if (segment === ".") {
			if (i === last) output.push("");
		} else {
			output.push(segment);
		}
	}

	return "/" + output.join("/");
}

/**
 * Converts an absolute-form request target (`http://host/path?query`) into the
 * origin form (`/path?query`).
 *
 * Returns `undefined` unless the scheme is `http` or `https` and the
 * authority is the same as the `Host` header, ignoring case. A conforming
 * client always sends the same value in both. After this conversion, the
 * request cannot have two different hosts, and the scheme that the client
 * sends is never used.
 */
export function stripAbsoluteForm(
	target: string,
	rawHost: string,
): string | undefined {
	const prefix = target.slice(0, 8).toLowerCase();
	let start: number;
	if (prefix === "https://") {
		start = 8;
	} else if (prefix.startsWith("http://")) {
		start = 7;
	} else {
		return undefined;
	}

	let end = start;
	for (; end < target.length; end++) {
		const c = target.charCodeAt(end);
		if (c === 47 /* / */ || c === 63 /* ? */ || c === 35 /* # */) break;
	}

	const authority = target.slice(start, end);
	if (authority === "" || authority.toLowerCase() !== rawHost.toLowerCase()) {
		return undefined;
	}

	const rest = target.slice(end);
	return rest.charCodeAt(0) === 47 /* / */ ? rest : "/" + rest;
}

// A name or an IPv4 address, or an IPv6 address in brackets, then an
// optional port. Stricter than RFC 3986 on purpose: nothing that could be read
// as another part of a URL gets through.
const VALID_HOST = /^(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{0,5})?$/;

/**
 * Returns whether a `Host` value can be joined into a URL without changing
 * the URL's structure. A malformed host does not make `new URL` throw.
 * `example.com?x` moves the path into the query, and an empty host turns
 * the first path segment into the host. A host must be checked before it
 * is joined.
 */
export function isValidHost(rawHost: string): boolean {
	return VALID_HOST.test(rawHost);
}
