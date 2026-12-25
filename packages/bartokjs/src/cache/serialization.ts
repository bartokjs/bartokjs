// How a cache entry is written for a store that cannot hold an object: as
// bytes for a store that keeps bytes, and as a string for one that only
// keeps strings.
//
// An entry is JSON. What is large in one is in one of two places, and is a
// string or bytes: the body of a response (`entry.value.body`), or a value
// that is itself a string or bytes (`entry.value`), as the value that a
// `serialize` of `computeCached()` returned is. That part is written as it
// is, after the JSON of the rest, and nothing else of an entry is looked
// at. So bytes anywhere else in a value are not kept as bytes, as a `Date`
// is not kept as a `Date`: keeping those is `serialization`'s.
//
// No store has an option for this, since a store cannot tell a response
// from a value: what a caller chooses for its values is the caller's to do
// before the store, and nobody's choice reaches a response.

// The first byte of an entry as bytes with a part after its JSON. No JSON
// begins with it, nor with the next.
const FRAMED = 1;
// The first character of an entry as a string with a part after its JSON.
const FRAMED_TEXT = "\u0002";

// What the part after the JSON is, in the second byte of an entry as
// bytes: where it belongs, and whether it is a string.
const OF_VALUE = 1;
const STRING = 2;
// The two bytes, and four for the length of the JSON.
const FRAME = 6;

// The same in an entry as a string, in its second and third characters:
// the body or the value, and a string, bytes that are text, or bytes in
// Base64.
type Place = "b" | "v";
type Written = "s" | "t" | "6";

const { Buffer } = globalThis as {
	Buffer?: {
		from(input: string, encoding: "base64"): Uint8Array<ArrayBuffer>;
		from(
			buffer: ArrayBufferLike,
			byteOffset: number,
			length: number,
		): { toString(encoding: "base64"): string };
	};
};

// One that refuses what is no UTF-8, to find out whether bytes are text,
// and one that reads anything. Both leave a byte order mark where it is,
// so that what is read back is what was written.
let strict: InstanceType<typeof TextDecoder> | undefined;
let lenient: InstanceType<typeof TextDecoder> | undefined;
let encoder: InstanceType<typeof TextEncoder> | undefined;

function toBase64(bytes: Uint8Array): string {
	if (Buffer) {
		return Buffer.from(
			bytes.buffer,
			bytes.byteOffset,
			bytes.byteLength,
		).toString("base64");
	}

	// In pieces: a function takes only so many arguments.
	let binary = "";
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode.apply(
			null,
			bytes.subarray(i, i + 0x8000) as unknown as number[],
		);
	}

	return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
	if (Buffer) {
		const bytes = Buffer.from(text, "base64");
		return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

interface Split {
	/** The entry without the part, to be written as JSON. */
	rest: unknown;
	part: string | Uint8Array;
	ofValue: boolean;
}

// The part of an entry that is written after its JSON, if it has one.
function split(entry: unknown): Split | undefined {
	if (typeof entry !== "object" || entry === null) return undefined;

	const value = (entry as { value?: unknown }).value;
	if (typeof value === "string" || value instanceof Uint8Array) {
		return { rest: { ...entry, value: null }, part: value, ofValue: true };
	}

	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return undefined;
	}

	const body = (value as { body?: unknown }).body;
	if (typeof body === "string" || body instanceof Uint8Array) {
		return {
			rest: { ...entry, value: { ...value, body: null } },
			part: body,
			ofValue: false,
		};
	}

	return undefined;
}

// Puts the part back where it was.
function join(rest: unknown, part: string | Uint8Array, ofValue: boolean) {
	if (ofValue) (rest as { value: unknown }).value = part;
	else (rest as { value: { body: unknown } }).value.body = part;
	return rest;
}

/**
 * Serializes a cache entry as bytes, for a store that keeps bytes: the
 * entry's JSON in UTF-8, followed by the body of a cached response, or by a
 * value that is a string or a `Uint8Array`, unchanged. An entry without
 * such a part is serialized as its JSON alone.
 *
 * A `Uint8Array` anywhere else in the entry is not preserved.
 */
export function encodeCached(entry: unknown): Uint8Array {
	encoder ??= new TextEncoder();

	const parts = split(entry);
	if (!parts) return encoder.encode(JSON.stringify(entry) ?? "null");

	const head = encoder.encode(JSON.stringify(parts.rest));
	// A string that is not well formed loses its lone surrogates here, as
	// it does when it is sent.
	const part =
		typeof parts.part === "string" ? encoder.encode(parts.part) : parts.part;

	const framed = new Uint8Array(FRAME + head.length + part.length);
	framed[0] = FRAMED;
	framed[1] =
		(parts.ofValue ? OF_VALUE : 0) |
		(typeof parts.part === "string" ? STRING : 0);
	framed[2] = head.length >>> 24;
	framed[3] = head.length >>> 16;
	framed[4] = head.length >>> 8;
	framed[5] = head.length;
	framed.set(head, FRAME);
	framed.set(part, FRAME + head.length);

	return framed;
}

/**
 * Parses bytes that `encodeCached()` wrote. Does not copy them: a
 * `Uint8Array` in the entry is a view of the given bytes.
 *
 * Also parses the UTF-8 bytes of a string that `stringifyCached()` wrote.
 */
export function decodeCached(bytes: Uint8Array): unknown {
	lenient ??= new TextDecoder("utf-8", { ignoreBOM: true });
	if (bytes[0] !== FRAMED) return parseCached(lenient.decode(bytes));

	// A `Buffer` of Node would give a part that is a `Buffer`.
	const all = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const kind = all[1]!;
	const end =
		FRAME +
		(((all[2]! << 24) | (all[3]! << 16) | (all[4]! << 8) | all[5]!) >>> 0);

	const rest = JSON.parse(lenient.decode(all.subarray(FRAME, end))) as unknown;
	const part = all.subarray(end);

	return join(
		rest,
		kind & STRING ? lenient.decode(part) : part,
		(kind & OF_VALUE) !== 0,
	);
}

/**
 * Serializes a cache entry as a string, for a store that only keeps
 * strings: the entry's JSON, followed by the body of a cached response, or
 * by a value that is a string or a `Uint8Array`. A string is written
 * unchanged. A `Uint8Array` is written as text when it is valid UTF-8, as
 * most bodies are, and in Base64 otherwise. An entry without such a part
 * is serialized as its JSON alone.
 *
 * A `Uint8Array` anywhere else in the entry is not preserved.
 */
export function stringifyCached(entry: unknown): string {
	const parts = split(entry);
	if (!parts) return JSON.stringify(entry) ?? "null";

	const head = JSON.stringify(parts.rest);
	const place: Place = parts.ofValue ? "v" : "b";

	let written: Written = "s";
	let part = parts.part;
	if (typeof part !== "string") {
		try {
			strict ??= new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
			part = strict.decode(part);
			written = "t";
		} catch {
			part = toBase64(part as Uint8Array);
			written = "6";
		}
	}

	// The length of the JSON in characters, and a colon that ends it.
	return FRAMED_TEXT + place + written + head.length + ":" + head + part;
}

/** Parses a string that `stringifyCached()` wrote. */
export function parseCached(text: string): unknown {
	if (!text.startsWith(FRAMED_TEXT)) return JSON.parse(text);

	const place = text[1] as Place;
	const written = text[2] as Written;
	const colon = text.indexOf(":", 3);
	const end = colon + 1 + Number(text.slice(3, colon));

	const rest = JSON.parse(text.slice(colon + 1, end)) as unknown;
	let part: string | Uint8Array = text.slice(end);
	if (written === "t") part = (encoder ??= new TextEncoder()).encode(part);
	else if (written === "6") part = fromBase64(part);

	return join(rest, part, place === "v");
}
