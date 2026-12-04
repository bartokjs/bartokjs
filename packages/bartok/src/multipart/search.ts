// Ways to find a sequence of bytes in a chunk, for the multipart reader to
// find its delimiter with. Which one is fastest depends on the runtime, so
// there is more than one, and `createSearch` is the one for the runtime
// that this runs on.
//
// Every one of them is right on every runtime, and only slower on the wrong
// one: the same tests run against each.

/**
 * Finds what it was made for in `haystack`, whole, at `from` or after it.
 * Gives where it starts, or -1.
 */
export type Search = (haystack: Uint8Array, from: number) => number;

export type CreateSearch = (needle: Uint8Array) => Search;

// The search in JavaScript, by Boyer, Moore and Horspool: the byte where the
// end of the needle would be is looked at first, and tells how far to go
// on. This one stops at `end`: it finds what is whole before it.
function horspool(
	needle: Uint8Array,
): (haystack: Uint8Array, from: number, end: number) => number {
	const size = needle.length;
	const last = size - 1;
	const lastByte = needle[last]!;
	const shift = new Uint8Array(256).fill(size);
	for (let i = 0; i < last; i++) shift[needle[i]!] = last - i;

	return (haystack, from, end) => {
		const limit = end - size;
		let i = from;
		while (i <= limit) {
			const byte = haystack[i + last]!;
			if (byte === lastByte) {
				let j = 0;
				while (j < last && haystack[i + j] === needle[j]) j++;
				if (j === last) return i;
			}
			i += shift[byte]!;
		}

		return -1;
	};
}

/**
 * A search in JavaScript. It runs everywhere, and about as fast everywhere.
 *
 * @param needle What to find: 1 to 255 bytes.
 */
export const createPortableSearch: CreateSearch = (needle) => {
	const search = horspool(needle);
	return (haystack, from) => search(haystack, from, haystack.length);
};

type IndexOf = (this: Uint8Array, needle: Uint8Array, from: number) => number;

const bufferIndexOf = (
	globalThis as { Buffer?: { prototype: { indexOf: IndexOf } } }
).Buffer?.prototype.indexOf;

// How far the search of `Buffer` is not asked: a call of it costs more than
// looking through this many bytes here.
const NEAR = 256;

/**
 * The search of `Buffer`, where there is a `Buffer`: `undefined` elsewhere.
 * It is asked for what is not found close by, which is looked for in
 * JavaScript first: a call of it costs too much for a body of small parts.
 *
 * Measured with a delimiter of 42 bytes: in a large file it is twice as
 * fast as the portable one on Bun, about as fast on Node, and some twenty
 * times slower on Deno. So having a `Buffer` is no reason to use it.
 *
 * @param needle What to find: 1 to 255 bytes.
 */
export const createBufferSearch: CreateSearch | undefined =
	bufferIndexOf &&
	((needle) => {
		const near = horspool(needle);
		const size = needle.length;

		return (haystack, from) => {
			const end = from + NEAR;
			if (end >= haystack.length) return near(haystack, from, haystack.length);

			const found = near(haystack, from, end);
			return found !== -1
				? found
				: // One that starts before `end` and is not whole there.
					bufferIndexOf.call(haystack, needle, end - size + 1);
		};
	});

/** The search for the runtime that this runs on. */
export const createSearch: CreateSearch =
	(createBufferSearch !== undefined && "Bun" in globalThis
		? createBufferSearch
		: undefined) ?? createPortableSearch;
