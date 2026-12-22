import { afterEach, describe, expect, test, vi } from "vitest";
import {
	base64ToDate,
	dateToBase64,
	decrypt,
	encrypt,
	exportKey,
	fromBase64Url,
	generateEncryptionKey,
	generateSignatureKey,
	importEncryptionKey,
	importSignatureKey,
	sign,
	signatureKeyFromSecret,
	toBase64Url,
	verify,
} from "./crypto.ts";

afterEach(() => {
	vi.useRealTimers();
});

describe("base64url", () => {
	test("goes there and back, without padding and without the characters of a URL", () => {
		const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
		const text = toBase64Url(bytes);

		expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(fromBase64Url(text)).toEqual(bytes);
		expect(toBase64Url(new Uint8Array([251, 255]))).toBe("-_8");
	});

	test("without Buffer, as on a runtime that has none", async () => {
		vi.resetModules();
		vi.stubGlobal("Buffer", undefined);
		try {
			const plain = await import("./crypto.ts");
			const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);

			expect(plain.toBase64Url(bytes)).toBe(toBase64Url(bytes));
			expect(plain.fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
		} finally {
			vi.unstubAllGlobals();
			vi.resetModules();
		}
	});

	test("a date goes there and back", () => {
		for (const time of [0, 1, 255, 256, 1_700_000_000_000, 8.64e15]) {
			expect(base64ToDate(dateToBase64(new Date(time))).getTime()).toBe(time);
		}
		expect(() => dateToBase64(new Date(NaN))).toThrow(TypeError);
		expect(() => dateToBase64(new Date(-1))).toThrow(TypeError);
	});
});

describe("signing", () => {
	test("what was signed is given back", async () => {
		const key = await signatureKeyFromSecret("a secret for the tests");
		const signed = await sign("hello.with.dots", key, 1000);

		expect(await verify(signed, [key])).toBe("hello.with.dots");
		// The data can be read.
		expect(signed).toContain("hello.with.dots");
	});

	test("any of the keys will do", async () => {
		const older = await signatureKeyFromSecret("the older secret");
		const newer = await signatureKeyFromSecret("the newer secret");
		const signed = await sign("hello", older, 1000);

		expect(await verify(signed, [newer, older])).toBe("hello");
		expect(await verify(signed, [newer])).toBeNull();
	});

	test("what was changed is not given back", async () => {
		const key = await generateSignatureKey();
		const signed = await sign("hello", key, 1000);

		expect(await verify(signed.replace("hello", "hullo"), [key])).toBeNull();
		expect(await verify("x" + signed, [key])).toBeNull();
		// Nor with another time than the one that was signed.
		const [signature, , data] = signed.split(".");
		const later = dateToBase64(new Date(Date.now() + 1e9));
		expect(await verify(`${signature}.${later}.${data}`, [key])).toBeNull();
	});

	test("what was never signed is not given back", async () => {
		const key = await generateSignatureKey();

		for (const text of ["", "hello", ".", "..", "a.b.c", "é.é.é", "%%%.x.y"]) {
			expect(await verify(text, [key])).toBeNull();
		}
	});

	test("what was signed is good until its time is over", async () => {
		vi.useFakeTimers();
		const key = await generateSignatureKey();
		const signed = await sign("hello", key, 60_000);

		vi.advanceTimersByTime(59_000);
		expect(await verify(signed, [key])).toBe("hello");
		vi.advanceTimersByTime(2000);
		expect(await verify(signed, [key])).toBeNull();
	});

	test("a key is exported and imported", async () => {
		const key = await generateSignatureKey();
		const exported = await exportKey(key);
		const imported = await importSignatureKey(exported);

		expect(await exportKey(imported)).toBe(exported);
		expect(await verify(await sign("hello", key, 1000), [imported])).toBe(
			"hello",
		);
	});
});

describe("encrypting", () => {
	test("what was encrypted is given back, and cannot be read", async () => {
		const key = await generateEncryptionKey();
		const encrypted = await encrypt("hello.with.dots", key, 1000);

		expect(await decrypt(encrypted, [key])).toBe("hello.with.dots");
		expect(encrypted).not.toContain("hello");
		expect(encrypted).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
	});

	test("the same text is not the same twice", async () => {
		const key = await generateEncryptionKey();

		expect(await encrypt("hello", key, 1000)).not.toBe(
			await encrypt("hello", key, 1000),
		);
	});

	test("any of the keys will do", async () => {
		const older = await generateEncryptionKey();
		const newer = await generateEncryptionKey();
		const encrypted = await encrypt("hello", older, 1000);

		expect(await decrypt(encrypted, [newer, older])).toBe("hello");
		expect(await decrypt(encrypted, [newer])).toBeNull();
	});

	test("what was changed, or never encrypted, is not given back", async () => {
		const key = await generateEncryptionKey();
		const encrypted = await encrypt("hello", key, 1000);
		const [iv, data] = encrypted.split(".") as [string, string];
		const flipped = data.slice(0, -1) + (data.endsWith("A") ? "B" : "A");

		expect(await decrypt(`${iv}.${flipped}`, [key])).toBeNull();
		for (const text of ["", "hello", ".", "a.b", "é.é", "%%%.x"]) {
			expect(await decrypt(text, [key])).toBeNull();
		}
	});

	test("what was encrypted is good until its time is over", async () => {
		vi.useFakeTimers();
		const key = await generateEncryptionKey();
		const encrypted = await encrypt("hello", key, 60_000);

		vi.advanceTimersByTime(59_000);
		expect(await decrypt(encrypted, [key])).toBe("hello");
		vi.advanceTimersByTime(2000);
		expect(await decrypt(encrypted, [key])).toBeNull();
	});

	test("a key is exported and imported", async () => {
		const key = await generateEncryptionKey();
		const exported = await exportKey(key);
		const imported = await importEncryptionKey(exported);

		expect(await exportKey(imported)).toBe(exported);
		expect(await decrypt(await encrypt("hello", key, 1000), [imported])).toBe(
			"hello",
		);
	});
});
