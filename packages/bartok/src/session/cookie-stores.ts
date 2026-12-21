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

/** How the stores write the data of a session as a string, and read it. */
export interface SessionSerializationOptions {
	/** @default JSON.stringify */
	stringify?: (data: unknown) => string;
	/** @default JSON.parse */
	parse?: (text: string) => unknown;
}

/**
 * Keeps the data of a session in its cookie, as it is. **The client can
 * read it and change it**: it is for what does not matter, such as a
 * language or a colour scheme, and never for who the user is. Give a
 * `parse` that checks what it reads.
 *
 * A cookie holds about 4 KB, with its name and its attributes.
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
 * Keeps the data of a session in its cookie, signed. **The client can read
 * it** and cannot change it. Do not keep secrets in it.
 *
 * Every key is tried when a cookie is read, and the first signs: a new key
 * is put first, and the old ones stay for as long as their cookies are
 * good.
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
	 * Keys from secrets that are written as text. Use long random ones, such
	 * as `openssl rand -base64 32` prints: a secret that can be guessed can
	 * be found by trying, and whoever has it can sign a session of their own.
	 * One of fewer than 32 characters is refused: the promise is rejected
	 * with a `TypeError`.
	 */
	static generateKeysFromSecrets(
		secrets: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		for (const secret of secrets) {
			if (typeof secret !== "string" || secret.length < 32) {
				return Promise.reject(
					new TypeError(
						`SignedCookieStore.generateKeysFromSecrets: a secret is at least 32 characters long, and this one ${typeof secret === "string" ? `has ${String(secret.length)}` : `is ${secret === null ? "null" : typeof secret}`}. A short one can be found by trying, and whoever has it can sign a session of their own. \`openssl rand -base64 32\` prints one that is long enough.`,
					),
				);
			}
		}

		return Promise.all(secrets.map(signatureKeyFromSecret)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** Keys from what {@link exportKey} gave. */
	static generateKeysFromBase64(
		base64: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		return Promise.all(base64.map(importSignatureKey)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** A new random key. */
	static generateKey(): Promise<SessionKey> {
		return generateSignatureKey();
	}

	/** A key as text, to be kept where secrets are kept. */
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
 * Keeps the data of a session in its cookie, encrypted. The client can
 * neither read it nor change it.
 *
 * Such a session cannot be taken back: a cookie that was copied is good
 * until its time is over. So it is for a short time (minutes to hours).
 *
 * Every key is tried when a cookie is read, and the first encrypts.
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

	/** Keys from what {@link exportKey} gave. */
	static generateKeysFromBase64(
		base64: readonly [string, ...string[]],
	): Promise<[SessionKey, ...SessionKey[]]> {
		return Promise.all(base64.map(importEncryptionKey)) as Promise<
			[SessionKey, ...SessionKey[]]
		>;
	}

	/** A new random key. */
	static generateKey(): Promise<SessionKey> {
		return generateEncryptionKey();
	}

	/** A key as text, to be kept where secrets are kept. */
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
