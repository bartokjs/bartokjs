import type { IncomingHttpHeaders } from "node:http";
import type { RequestHeaders } from "../request.ts";

/**
 * Request headers read straight from Node's own header object, without
 * copying them into a `Headers`. Node has already lower-cased the names and
 * joined repeated headers.
 *
 * HTTP/2 pseudo-headers (`:path` and the like) are hidden.
 *
 * Node's object is a plain one, so it also answers to the names of what
 * every object has, `constructor` and `__proto__`, with what is no header:
 * a header is a string, or a list of them.
 */
export class NodeRequestHeaders implements RequestHeaders {
	#headers: IncomingHttpHeaders;

	constructor(headers: IncomingHttpHeaders) {
		this.#headers = headers;
	}

	get(name: string): string | null {
		if (name.charCodeAt(0) === 58 /* : */) return null;

		const value = this.#headers[name.toLowerCase()];
		if (typeof value === "string") return value;

		return Array.isArray(value) ? value.join(", ") : null;
	}

	has(name: string): boolean {
		if (name.charCodeAt(0) === 58 /* : */) return false;

		const value = this.#headers[name.toLowerCase()];
		return typeof value === "string" || Array.isArray(value);
	}

	forEach(
		callback: (value: string, name: string, headers: this) => void,
	): void {
		for (const [name, value] of this.entries()) {
			callback(value, name, this);
		}
	}

	*keys(): IterableIterator<string> {
		for (const name in this.#headers) {
			if (
				name.charCodeAt(0) !== 58 /* : */ &&
				this.#headers[name] !== undefined
			) {
				yield name;
			}
		}
	}

	*values(): IterableIterator<string> {
		for (const name of this.keys()) {
			yield this.get(name)!;
		}
	}

	*entries(): IterableIterator<[string, string]> {
		for (const name of this.keys()) {
			yield [name, this.get(name)!];
		}
	}

	[Symbol.iterator](): IterableIterator<[string, string]> {
		return this.entries();
	}
}
