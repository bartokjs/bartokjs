// The rounds of MurmurHash3 in its form of 128 bits for machines of 32
// bits (Austin Appleby's, in the public domain), with a seed of zero.
const C1 = 0x239b961b;
const C2 = 0xab0e9789;
const C3 = 0x38b34ae5;
const C4 = 0xa1e38b93;

const HEX = Array.from(
	{ length: 256 },
	(_, i) => (i < 16 ? "0" : "") + i.toString(16),
);

const encoder = new TextEncoder();

/**
 * Computes a weak entity tag for a body, as the value of an `ETag` header:
 * the body's length and 64 bits of its MurmurHash3.
 *
 * ```ts
 * weakTag("hello"); // W/"5-2b2444a0db91def7"
 * ```
 *
 * A string and its UTF-8 bytes have the same tag.
 *
 * The hash is not cryptographic, and does not have to be. A tag
 * distinguishes two versions of the response for one URL, and two versions
 * get the same tag by chance once in 2^64 times. Someone who writes both
 * versions can make them collide, and the gain is that a client keeps the
 * older of the two. Where that matters, compute the tag from a
 * collision-resistant hash, and pass the function to `etag()` or `cache()`.
 *
 * The tag is weak because the same body can be sent in more than one
 * encoding, compressed or not, and only a weak tag can stay the same for
 * all of them.
 */
export function weakTag(body: string | Uint8Array): string {
	let bytes = typeof body === "string" ? encoder.encode(body) : body;
	const length = bytes.length;

	// Read as words of 32 bits, which have to start at a multiple of four.
	// On a machine that has its bytes the other way around the tags are
	// others, and as good.
	if (bytes.byteOffset & 3) bytes = bytes.slice();
	const words = new Uint32Array(bytes.buffer, bytes.byteOffset, length >>> 2);

	let h1 = 0;
	let h2 = 0;
	let h3 = 0;
	let h4 = 0;
	let k: number;

	const blocks = words.length & ~3;
	let i = 0;
	for (; i < blocks; i += 4) {
		k = Math.imul(words[i]!, C1);
		h1 ^= Math.imul((k << 15) | (k >>> 17), C2);
		h1 = (((h1 << 19) | (h1 >>> 13)) + h2) | 0;
		h1 = (Math.imul(h1, 5) + 0x561ccd1b) | 0;

		k = Math.imul(words[i + 1]!, C2);
		h2 ^= Math.imul((k << 16) | (k >>> 16), C3);
		h2 = (((h2 << 17) | (h2 >>> 15)) + h3) | 0;
		h2 = (Math.imul(h2, 5) + 0x0bcaa747) | 0;

		k = Math.imul(words[i + 2]!, C3);
		h3 ^= Math.imul((k << 17) | (k >>> 15), C4);
		h3 = (((h3 << 15) | (h3 >>> 17)) + h4) | 0;
		h3 = (Math.imul(h3, 5) + 0x96cd1c35) | 0;

		k = Math.imul(words[i + 3]!, C4);
		h4 ^= Math.imul((k << 18) | (k >>> 14), C1);
		h4 = (((h4 << 13) | (h4 >>> 19)) + h1) | 0;
		h4 = (Math.imul(h4, 5) + 0x32ac3b17) | 0;
	}

	// What is left of a block: up to fifteen bytes, the last ones first.
	const at = i * 4;
	const left = length - at;
	if (left > 12) {
		k = 0;
		for (let j = length - 1; j >= at + 12; j--) k = (k << 8) | bytes[j]!;
		k = Math.imul(k, C4);
		h4 ^= Math.imul((k << 18) | (k >>> 14), C1);
	}
	if (left > 8) {
		k = 0;
		for (let j = Math.min(length, at + 12) - 1; j >= at + 8; j--) {
			k = (k << 8) | bytes[j]!;
		}
		k = Math.imul(k, C3);
		h3 ^= Math.imul((k << 17) | (k >>> 15), C4);
	}
	if (left > 4) {
		k = 0;
		for (let j = Math.min(length, at + 8) - 1; j >= at + 4; j--) {
			k = (k << 8) | bytes[j]!;
		}
		k = Math.imul(k, C2);
		h2 ^= Math.imul((k << 16) | (k >>> 16), C3);
	}
	if (left > 0) {
		k = 0;
		for (let j = Math.min(length, at + 4) - 1; j >= at; j--) {
			k = (k << 8) | bytes[j]!;
		}
		k = Math.imul(k, C1);
		h1 ^= Math.imul((k << 15) | (k >>> 17), C2);
	}

	h1 ^= length;
	h2 ^= length;
	h3 ^= length;
	h4 ^= length;
	h1 = (h1 + h2 + h3 + h4) | 0;
	h2 = (h2 + h1) | 0;
	h3 = (h3 + h1) | 0;
	h4 = (h4 + h1) | 0;
	h1 = mixed(h1);
	h2 = mixed(h2);
	h3 = mixed(h3);
	h4 = mixed(h4);
	h1 = (h1 + h2 + h3 + h4) | 0;
	h2 = (h2 + h1) | 0;

	// The first 64 of the 128 bits.
	return `W/"${length.toString(16)}-${hex(h1)}${hex(h2)}"`;
}

function mixed(h: number): number {
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	return h ^ (h >>> 16);
}

function hex(n: number): string {
	return (
		HEX[n >>> 24]! +
		HEX[(n >>> 16) & 255]! +
		HEX[(n >>> 8) & 255]! +
		HEX[n & 255]!
	);
}
