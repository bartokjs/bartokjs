import { describe, expect, test } from "vitest";
import {
	createBufferSearch,
	createPortableSearch,
	createSearch,
	type CreateSearch,
} from "./search.ts";

const encoder = new TextEncoder();

const searches: [string, CreateSearch][] = [
	["the portable search", createPortableSearch],
	["the search of Buffer", createBufferSearch!],
];

// The plain way, to tell what is right.
function plain(haystack: Uint8Array, needle: Uint8Array, from: number): number {
	for (let i = from; i + needle.length <= haystack.length; i++) {
		if (needle.every((byte, j) => haystack[i + j] === byte)) return i;
	}
	return -1;
}

describe.each(searches)("%s", (_, create) => {
	test("finds the first one at the place it is asked from, or after it", () => {
		const search = create(encoder.encode("abc"));
		const haystack = encoder.encode("abcabxabcabc");

		expect(search(haystack, 0)).toBe(0);
		expect(search(haystack, 1)).toBe(6);
		expect(search(haystack, 6)).toBe(6);
		expect(search(haystack, 7)).toBe(9);
		expect(search(haystack, 9)).toBe(9);
		expect(search(haystack, 10)).toBe(-1);
		expect(search(haystack, 12)).toBe(-1);
	});

	test("finds nothing in what is shorter than it, or empty", () => {
		const search = create(encoder.encode("abc"));
		expect(search(encoder.encode("ab"), 0)).toBe(-1);
		expect(search(new Uint8Array(0), 0)).toBe(-1);
	});

	test("finds one byte, and what repeats itself", () => {
		expect(create(encoder.encode("b"))(encoder.encode("aab"), 0)).toBe(2);
		expect(create(encoder.encode("aab"))(encoder.encode("aaaab"), 0)).toBe(2);
		expect(create(encoder.encode("abab"))(encoder.encode("abaabab"), 0)).toBe(
			3,
		);
	});

	test("reads a view from its own start", () => {
		const whole = encoder.encode("abc--abc");
		const search = create(encoder.encode("abc"));
		expect(search(whole.subarray(1), 0)).toBe(4);
		expect(search(whole.subarray(5), 0)).toBe(0);
		expect(search(whole.subarray(0, 7), 1)).toBe(-1);
	});

	// The search of Buffer looks through the first 256 bytes by another
	// means than through the rest.
	test("finds one wherever it is, close by and far", () => {
		const needle = encoder.encode(
			"\r\n------boundary-of-42-bytes-0123456789abc",
		);
		const search = create(needle);

		for (let at = 0; at < 600; at++) {
			for (const from of [0, 1, 100, at]) {
				if (from > at) continue;
				const haystack = new Uint8Array(at + needle.length + 300).fill(45);
				haystack.set(needle, at);
				expect(search(haystack, from), `at ${at} from ${from}`).toBe(at);
				// And none that is cut off, or not there.
				expect(search(haystack.subarray(0, at + needle.length - 1), from)).toBe(
					-1,
				);
			}
		}
	});

	test("finds what the plain way finds in random bytes", () => {
		let seed = 42;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % below;
		};

		for (const text of ["\r\n--xy", "\r\n--------x1", "ab", "\r"]) {
			const needle = encoder.encode(text);
			const alphabet = encoder.encode(`${text}\r\n-x z`);
			const search = create(needle);

			for (let round = 0; round < 3000; round++) {
				const haystack = Uint8Array.from(
					{ length: random(80) },
					() => alphabet[random(alphabet.length)]!,
				);
				const from = random(haystack.length + 1);

				expect(
					search(haystack, from),
					`${JSON.stringify(text)} in ${JSON.stringify([...haystack])} from ${from}`,
				).toBe(plain(haystack, needle, from));
			}
		}
	});
});

test("on Node the search is the portable one", () => {
	expect(createSearch).toBe(createPortableSearch);
});
