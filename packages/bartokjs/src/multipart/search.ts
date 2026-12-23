// Ways to find a sequence of bytes in a chunk, for the multipart reader to
// find its delimiter with. Which one is fastest depends on the runtime, so
// there is more than one, and `createSearch` is the one for the runtime
// that this runs on.
//
// Every one of them is right on every runtime, and only slower on the wrong
// one: the same tests run against each.

/**
 * Finds the needle that the search was created for in `haystack`, at
 * `from` or after it. Returns the index where the whole needle starts, or
 * -1.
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
 * Creates a search in JavaScript, which runs on every runtime at about the
 * same speed.
 *
 * @param needle The bytes to find, from 1 to 255 bytes long.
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
 * Creates a search with `Buffer`'s `indexOf()`, or is `undefined` on a
 * runtime without `Buffer`. The first 256 bytes after `from` are searched
 * in JavaScript, and `indexOf()` is only called when the needle is not
 * found there, because a call costs too much for a body of small parts.
 *
 * With a delimiter of 42 bytes, in a large file, it measured twice as fast
 * as the portable search on Bun, about as fast on Node, and about twenty
 * times slower on Deno. So the presence of `Buffer` is no reason to use it.
 *
 * @param needle The bytes to find, from 1 to 255 bytes long.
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

/** The search that is used on the current runtime. */
export const createSearch: CreateSearch =
	(createBufferSearch !== undefined && "Bun" in globalThis
		? createBufferSearch
		: undefined) ?? createPortableSearch;
