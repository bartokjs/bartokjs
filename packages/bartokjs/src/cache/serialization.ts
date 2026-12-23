// How what a cache keeps is written as a string, for a store that keeps
// strings: JSON, with the one addition that bytes are kept. A response
// whose body was a stream has bytes for its body.

const TEXT = "$bartok:utf8";
const BASE64 = "$bartok:base64";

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

let decoder: InstanceType<typeof TextDecoder> | undefined;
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

/**
 * Serializes a value as a string, as `JSON.stringify()` does, except for
 * bytes (a `Uint8Array`), which `parseCached()` returns as bytes. Bytes
 * that are valid UTF-8 text, as most bodies are, are written as that text,
 * and any other bytes in Base64.
 *
 * An object with a string under the key `$bartok:utf8` or `$bartok:base64`
 * is parsed back as bytes.
 */
export function stringifyCached(value: unknown): string {
	return JSON.stringify(value, function (this: unknown, key, value: unknown) {
		// What is under the key itself, since a `Buffer` of Node has made
		// itself into something else by now (`toJSON`).
		const raw = (this as Record<string, unknown>)[key];
		if (!(raw instanceof Uint8Array)) return value;

		try {
			// With its byte order mark, if it has one, so that the bytes that
			// are read back are the same.
			decoder ??= new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
			return { [TEXT]: decoder.decode(raw) };
		} catch {
			return { [BASE64]: toBase64(raw) };
		}
	});
}

/** Parses a string that `stringifyCached()` wrote. */
export function parseCached(text: string): unknown {
	return JSON.parse(text, (_key, value: unknown) => {
		if (typeof value !== "object" || value === null) return value;

		const utf8 = (value as Record<string, unknown>)[TEXT];
		if (typeof utf8 === "string") {
			encoder ??= new TextEncoder();
			return encoder.encode(utf8);
		}

		const base64 = (value as Record<string, unknown>)[BASE64];
		if (typeof base64 === "string") return fromBase64(base64);

		return value;
	});
}
