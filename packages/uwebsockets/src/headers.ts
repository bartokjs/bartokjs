import type { RequestHeaders } from "@bartokjs/bartok";

/**
 * The value of a header in a list of names and values in turn, with the
 * names in lower case. One that came more than once is joined, as the
 * Fetch API and Node join it.
 */
export function valueOf(flat: readonly string[], name: string): string | null {
	let result: string | null = null;
	for (let i = 0; i < flat.length; i += 2) {
		if (flat[i] === name) {
			result =
				result === null
					? flat[i + 1]!
					: result + (name === "cookie" ? "; " : ", ") + flat[i + 1]!;
		}
	}

	return result;
}

/**
 * Request headers over the list that was copied from uWebSockets.js, which
 * is not made into anything else: most requests are asked for a header or
 * two.
 */
export class FlatRequestHeaders implements RequestHeaders {
	#flat: readonly string[];

	constructor(flat: readonly string[]) {
		this.#flat = flat;
	}

	get(name: string): string | null {
		return valueOf(this.#flat, name.toLowerCase());
	}

	has(name: string): boolean {
		return valueOf(this.#flat, name.toLowerCase()) !== null;
	}

	forEach(
		callback: (value: string, name: string, headers: this) => void,
	): void {
		for (const [name, value] of this.entries()) {
			callback(value, name, this);
		}
	}

	// Each name once, where it first came.
	*keys(): IterableIterator<string> {
		const flat = this.#flat;
		const seen = new Set<string>();
		for (let i = 0; i < flat.length; i += 2) {
			const name = flat[i]!;
			if (!seen.has(name)) {
				seen.add(name);
				yield name;
			}
		}
	}

	*values(): IterableIterator<string> {
		for (const name of this.keys()) {
			yield valueOf(this.#flat, name)!;
		}
	}

	*entries(): IterableIterator<[string, string]> {
		for (const name of this.keys()) {
			yield [name, valueOf(this.#flat, name)!];
		}
	}

	[Symbol.iterator](): IterableIterator<[string, string]> {
		return this.entries();
	}
}
