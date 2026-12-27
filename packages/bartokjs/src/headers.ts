import type { RequestHeaders } from "./request.ts";

/**
 * Response headers. The Fetch API's `Headers` satisfies this interface, so a
 * Fetch `Response` can stand in for a Bartok response.
 */
export interface ResponseHeaders extends RequestHeaders {
	/** Sets a header, replacing any value it had. */
	set(name: string, value: string): void;
	/**
	 * Adds a value to a header. Values are joined with `", "`, except for
	 * `set-cookie`, where each value stays a header of its own.
	 */
	append(name: string, value: string): void;
	delete(name: string): void;
	/** Every `set-cookie` value, in the order they were added. */
	getSetCookie(): string[];
}

/** Initial headers, as a record or as name-value pairs. */
export type HeadersInit =
	| Record<string, string>
	| Iterable<readonly [string, string]>;

const SET_COOKIE = "set-cookie";

/**
 * Bartok's own headers. Behaves like the Fetch API's `Headers`, except that
 * it does not validate names and values. The platform rejects an invalid
 * name or value when the response is written.
 *
 * Creating and filling a Fetch `Headers` is several times slower on every
 * runtime, and a server does it for each response.
 */
export class BartokHeaders implements ResponseHeaders {
	/**
	 * Names and values, alternating, for adapters. Names are lowercase.
	 * `set-cookie` can appear more than once. The entries are not sorted,
	 * and must not be changed from outside.
	 */
	readonly flat: string[] = [];

	constructor(init?: HeadersInit) {
		if (init === undefined) return;

		if (isIterable(init)) {
			for (const [name, value] of init) this.append(name, value);
		} else {
			for (const name in init) this.append(name, init[name]!);
		}
	}

	get(name: string): string | null {
		name = name.toLowerCase();
		const flat = this.flat;
		let result: string | null = null;
		for (let i = 0; i < flat.length; i += 2) {
			if (flat[i] === name) {
				if (name !== SET_COOKIE) return flat[i + 1]!;
				result = result === null ? flat[i + 1]! : result + ", " + flat[i + 1]!;
			}
		}

		return result;
	}

	has(name: string): boolean {
		name = name.toLowerCase();
		const flat = this.flat;
		for (let i = 0; i < flat.length; i += 2) {
			if (flat[i] === name) return true;
		}

		return false;
	}

	set(name: string, value: string): void {
		name = name.toLowerCase();
		const flat = this.flat;
		for (let i = 0; i < flat.length; i += 2) {
			if (flat[i] === name) {
				flat[i + 1] = value;
				// Only `set-cookie` can have further entries.
				if (name === SET_COOKIE) removeFrom(flat, name, i + 2);
				return;
			}
		}

		flat.push(name, value);
	}

	append(name: string, value: string): void {
		name = name.toLowerCase();
		const flat = this.flat;
		if (name !== SET_COOKIE) {
			for (let i = 0; i < flat.length; i += 2) {
				if (flat[i] === name) {
					flat[i + 1] += ", " + value;
					return;
				}
			}
		}

		flat.push(name, value);
	}

	delete(name: string): void {
		removeFrom(this.flat, name.toLowerCase(), 0);
	}

	getSetCookie(): string[] {
		const flat = this.flat;
		const cookies: string[] = [];
		for (let i = 0; i < flat.length; i += 2) {
			if (flat[i] === SET_COOKIE) cookies.push(flat[i + 1]!);
		}

		return cookies;
	}

	forEach(
		callback: (value: string, name: string, headers: this) => void,
	): void {
		for (const [name, value] of this.#sorted()) {
			callback(value, name, this);
		}
	}

	*keys(): IterableIterator<string> {
		for (const entry of this.#sorted()) yield entry[0];
	}

	*values(): IterableIterator<string> {
		for (const entry of this.#sorted()) yield entry[1];
	}

	entries(): IterableIterator<[string, string]> {
		return this.#sorted()[Symbol.iterator]();
	}

	[Symbol.iterator](): IterableIterator<[string, string]> {
		return this.entries();
	}

	// A Fetch `Headers` iterates in the order of the names, so this does too.
	// Adapters skip the sorting by reading `flat`.
	#sorted(): [string, string][] {
		const flat = this.flat;
		const entries: [string, string][] = [];
		for (let i = 0; i < flat.length; i += 2) {
			entries.push([flat[i]!, flat[i + 1]!]);
		}

		// The sort is stable, so cookies keep the order they were added in.
		return entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
	}
}

function isIterable(
	init: HeadersInit,
): init is Iterable<readonly [string, string]> {
	return (
		typeof (init as Partial<Iterable<unknown>>)[Symbol.iterator] === "function"
	);
}

// Removes every entry with this name, starting at index `start`.
function removeFrom(flat: string[], name: string, start: number): void {
	for (let i = flat.length - 2; i >= start; i -= 2) {
		if (flat[i] === name) flat.splice(i, 2);
	}
}
