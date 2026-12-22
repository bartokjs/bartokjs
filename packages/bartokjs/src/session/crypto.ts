// What the cookie stores sign and encrypt with, on the Web Crypto API, which
// every runtime that Bartok runs on has.
//
// Whatever is signed or encrypted has the time until which it is good
// before it, so that a cookie that a client kept does not outlive its
// session.

const { Buffer } = globalThis as {
	Buffer?: {
		from(input: string, encoding: "base64url"): Uint8Array<ArrayBuffer>;
		from(input: Uint8Array): { toString(encoding: "base64url"): string };
	};
};

export function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
	if (Buffer) {
		const bytes = Buffer.from(input, "base64url");
		return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	}

	input = input.replaceAll("-", "+").replaceAll("_", "/");
	return Uint8Array.from(atob(input), (c) => c.charCodeAt(0));
}

export function toBase64Url(input: Uint8Array): string {
	if (Buffer) return Buffer.from(input).toString("base64url");

	let binary = "";
	for (const byte of input) binary += String.fromCharCode(byte);

	return btoa(binary)
		.replaceAll("=", "")
		.replaceAll("+", "-")
		.replaceAll("/", "_");
}

/**
 * A key of the Web Crypto API, by the name that the types of the runtime
 * have for it (`CryptoKey`).
 */
export type SessionKey = Parameters<typeof crypto.subtle.exportKey>[1];

const HMAC = { name: "HMAC", hash: "SHA-256" } as const;

export function signatureKeyFromSecret(secret: string): Promise<SessionKey> {
	return crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		HMAC,
		false,
		["sign", "verify"],
	);
}

export async function exportKey(key: SessionKey): Promise<string> {
	const exported = await crypto.subtle.exportKey("raw", key);
	return toBase64Url(new Uint8Array(exported));
}

export function importSignatureKey(key: string): Promise<SessionKey> {
	return crypto.subtle.importKey("raw", fromBase64Url(key), HMAC, true, [
		"sign",
		"verify",
	]);
}

export function generateSignatureKey(): Promise<SessionKey> {
	return crypto.subtle.generateKey(HMAC, true, [
		"sign",
		"verify",
	]) as Promise<SessionKey>;
}

/** Signs `data`, which is good for `maxAge` milliseconds. */
export async function sign(
	data: string,
	key: SessionKey,
	maxAge: number,
): Promise<string> {
	data = dateToBase64(new Date(Date.now() + maxAge)) + "." + data;

	const signature = await crypto.subtle.sign(
		HMAC,
		key,
		new TextEncoder().encode(data),
	);

	return toBase64Url(new Uint8Array(signature)) + "." + data;
}

/**
 * What was signed, when one of the keys signed it and its time is not over,
 * and `null` otherwise.
 */
export async function verify(
	signed: string,
	keys: readonly SessionKey[],
): Promise<string | null> {
	try {
		const [signatureText, dataText] = split(signed);

		const signature = fromBase64Url(signatureText);
		const data = new TextEncoder().encode(dataText);

		for (const key of keys) {
			if (await crypto.subtle.verify(HMAC, key, signature, data)) {
				const [dateText, payload] = split(dataText);
				return base64ToDate(dateText).getTime() > Date.now() ? payload : null;
			}
		}
	} catch {
		// What cannot be read was not signed here.
	}

	return null;
}

const AES = "AES-GCM";

export function generateEncryptionKey(): Promise<SessionKey> {
	return crypto.subtle.generateKey({ name: AES, length: 256 }, true, [
		"encrypt",
		"decrypt",
	]);
}

export function importEncryptionKey(key: string): Promise<SessionKey> {
	return crypto.subtle.importKey(
		"raw",
		fromBase64Url(key),
		{ name: AES },
		true,
		["encrypt", "decrypt"],
	);
}

/** Encrypts `data`, which is good for `maxAge` milliseconds. */
export async function encrypt(
	data: string,
	key: SessionKey,
	maxAge: number,
): Promise<string> {
	data = dateToBase64(new Date(Date.now() + maxAge)) + "." + data;

	// A nonce for each: the same one must never be used twice with a key.
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const encrypted = await crypto.subtle.encrypt(
		{ name: AES, iv },
		key,
		new TextEncoder().encode(data),
	);

	return toBase64Url(iv) + "." + toBase64Url(new Uint8Array(encrypted));
}

/**
 * What was encrypted, when one of the keys did it and its time is not over,
 * and `null` otherwise.
 */
export async function decrypt(
	encrypted: string,
	keys: readonly SessionKey[],
): Promise<string | null> {
	let iv: Uint8Array<ArrayBuffer>;
	let data: Uint8Array<ArrayBuffer>;
	try {
		const [ivText, dataText] = split(encrypted);
		iv = fromBase64Url(ivText);
		data = fromBase64Url(dataText);
	} catch {
		return null;
	}

	for (const key of keys) {
		try {
			const result = await crypto.subtle.decrypt({ name: AES, iv }, key, data);

			const [dateText, payload] = split(new TextDecoder().decode(result));
			return base64ToDate(dateText).getTime() > Date.now() ? payload : null;
		} catch {
			// Not this key: the next one is tried.
		}
	}

	return null;
}

export function dateToBase64(date: Date): string {
	const time = date.getTime();
	if (Number.isNaN(time) || time < 0) throw new TypeError("Invalid date");

	return toBase64Url(numberToBytes(time));
}

export function base64ToDate(text: string): Date {
	return new Date(bytesToNumber(fromBase64Url(text)));
}

// The least byte first, without the zeros at the end.
function numberToBytes(n: number): Uint8Array {
	const bytes = new Uint8Array(8);
	let i = 0;
	while (n) {
		bytes[i++] = n % 256;
		n = Math.floor(n / 256);
	}

	return bytes.slice(0, i);
}

function bytesToNumber(bytes: Uint8Array): number {
	let n = 0;
	for (let i = bytes.length - 1; i >= 0; i--) {
		n = n * 256 + bytes[i]!;
	}

	return n;
}

// At the first dot. Without one, everything is the first part.
function split(text: string): [string, string] {
	const dot = text.indexOf(".");
	return dot === -1 ? [text, ""] : [text.slice(0, dot), text.slice(dot + 1)];
}
