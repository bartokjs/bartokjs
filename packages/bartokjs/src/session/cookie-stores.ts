import {
	decrypt,
	encrypt,
	exportKey,
	generateEncryptionKey,
	generateSignatureKey,
	importEncryptionKey,
	importSignatureKey,
	sign,
	signatureKeyFromSecret,
	verify,
	type SessionKey,
} from "./crypto.ts";
import type { SessionStore } from "./session.ts";

/**
 * Options of a store for serializing a session's data as a string, and
 * parsing it back.
 */
export interface SessionSerializationOptions {
	/** @default JSON.stringify */
	stringify?: (data: unknown) => string;
	/** @default JSON.parse */
	parse?: (text: string) => unknown;
}

/**
 * Keeps a session's data in its cookie, unprotected. **The client can read
 * and change it.** Use it for data that does not matter, such as a
 * language or a colour scheme, and never for the user's identity. Pass a
 * `parse` function that validates the data.
 *
 * A cookie holds about 4 KB, including its name and its attributes.
 */
export class SimpleCookieStore implements SessionStore {
	readonly #stringify: (data: unknown) => string;
	readonly #parse: (text: string) => unknown;

	constructor(serialization: SessionSerializationOptions = {}) {
		this.#stringify = serialization.stringify ?? JSON.stringify;
		this.#parse = serialization.parse ?? JSON.parse;
	}

	load(id: string): unknown {
		try {
			return this.#parse(id);
		} catch {
			return null;
		}
	}

	save(_id: string | null, data: unknown): string {
		return this.#stringify(data);
	}

	// The data is in the cookie, which the session deletes.
	destroy(): void {}
}

/**
 * Keeps a session's data in its cookie, signed. **The client can read it**,
 * but cannot change it. Do not keep secrets in it.
 *
 * The first key signs, and every key is tried when a cookie is read. To
 * rotate a key, put the new key first, and keep the old ones for as long
 * as their cookies are valid.
 */
export class SignedCookieStore implements SessionStore {
	readonly #keys: readonly SessionKey[];
	readonly #stringify: (data: unknown) => string;
	readonly #parse: (text: string) => unknown;

	constructor(
		keys: readonly [SessionKey, ...SessionKey[]],
		serialization: SessionSerializationOptions = {},
	) {
		this.#keys = keys;
		this.#stringify = serialization.stringify ?? JSON.stringify;
		this.#parse = serialization.parse ?? JSON.parse;
	}

	/**
	 * Creates keys from secrets that are strings. Use long random secrets,
	 * such as the output of `openssl rand -base64 32`. A secret that can be
	 * guessed can be brute-forced, and whoever has it can forge a session.
	 * A secret shorter than 32 characters is refused, and the promise is
	 * rejected with a `TypeError`.
	 */
	static generateKeysFromSecrets(
		secrets: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		for (const secret of secrets) {
			if (typeof secret !== "string" || secret.length < 32) {
				return Promise.reject(
					new TypeError(
						`SignedCookieStore.generateKeysFromSecrets: a secret must be at least 32 characters long, and this one ${typeof secret === "string" ? `has ${String(secret.length)}` : `is ${secret === null ? "null" : typeof secret}`}. A short secret can be brute-forced, and whoever has it can forge a session. \`openssl rand -base64 32\` prints one that is long enough.`,
					),
				);
			}
		}

		return Promise.all(secrets.map(signatureKeyFromSecret)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** Creates keys from the strings that {@link exportKey} returned. */
	static generateKeysFromBase64(
		base64: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		return Promise.all(base64.map(importSignatureKey)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** Creates a random key. */
	static generateKey(): Promise<SessionKey> {
		return generateSignatureKey();
	}

	/** Exports a key as a string, to be stored as a secret. */
	static exportKey(key: SessionKey): Promise<string> {
		return exportKey(key);
	}

	async load(id: string): Promise<unknown> {
		const data = await verify(id, this.#keys);
		if (data === null) return null;

		try {
			return this.#parse(data);
		} catch {
			return null;
		}
	}

	save(_id: string | null, data: unknown, maxAge: number): Promise<string> {
		return sign(this.#stringify(data), this.#keys[0]!, maxAge);
	}

	// The data is in the cookie, which the session deletes.
	destroy(): void {}
}

/**
 * Keeps a session's data in its cookie, encrypted. The client can neither
 * read nor change it.
 *
 * Such a session cannot be revoked. A cookie that was copied stays valid
 * until it expires, so use a short `maxAge` (minutes to hours).
 *
 * The first key encrypts, and every key is tried when a cookie is read.
 */
export class EncryptedCookieStore implements SessionStore {
	readonly #keys: readonly SessionKey[];
	readonly #stringify: (data: unknown) => string;
	readonly #parse: (text: string) => unknown;

	constructor(
		keys: readonly [SessionKey, ...SessionKey[]],
		serialization: SessionSerializationOptions = {},
	) {
		this.#keys = keys;
		this.#stringify = serialization.stringify ?? JSON.stringify;
		this.#parse = serialization.parse ?? JSON.parse;
	}

	/** Creates keys from the strings that {@link exportKey} returned. */
	static generateKeysFromBase64(
		base64: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		return Promise.all(base64.map(importEncryptionKey)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** Creates a random key. */
	static generateKey(): Promise<SessionKey> {
		return generateEncryptionKey();
	}

	/** Exports a key as a string, to be stored as a secret. */
	static exportKey(key: SessionKey): Promise<string> {
		return exportKey(key);
	}

	async load(id: string): Promise<unknown> {
		const data = await decrypt(id, this.#keys);
		if (data === null) return null;

		try {
			return this.#parse(data);
		} catch {
			return null;
		}
	}

	save(_id: string | null, data: unknown, maxAge: number): Promise<string> {
		return encrypt(this.#stringify(data), this.#keys[0]!, maxAge);
	}

	// The data is in the cookie, which the session deletes.
	destroy(): void {}
}
