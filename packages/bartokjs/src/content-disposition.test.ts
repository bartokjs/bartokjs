import { describe, expect, test } from "vitest";
import { contentDisposition } from "./content-disposition.ts";
import { parseHeaderValue } from "./header-value.ts";
import { BartokResponse } from "./response.ts";

// The name that a client which reads `filename*` takes.
function extended(header: string): string | undefined {
	const value = parseHeaderValue(header).parameters.get("filename*");
	if (value === undefined) return undefined;
	expect(value.startsWith("UTF-8''")).toBe(true);
	return decodeURIComponent(value.slice(7));
}

describe("contentDisposition()", () => {
	test("a plain name is sent between quotes, once", () => {
		expect(contentDisposition("report.pdf")).toBe(
			'attachment; filename="report.pdf"',
		);
		expect(contentDisposition("My report (final) v2.tar.gz")).toBe(
			'attachment; filename="My report (final) v2.tar.gz"',
		);
	});

	test("without a name it is the type alone", () => {
		expect(contentDisposition()).toBe("attachment");
		expect(contentDisposition("")).toBe("attachment");
		expect(contentDisposition(undefined, "inline")).toBe("inline");
		// Nothing is left of it.
		expect(contentDisposition("\r\n")).toBe("attachment");
	});

	test("the type can be inline", () => {
		expect(contentDisposition("report.pdf", "inline")).toBe(
			'inline; filename="report.pdf"',
		);
	});

	test("a name that is not ASCII is sent twice", () => {
		expect(contentDisposition("año 2026.pdf")).toBe(
			"attachment; filename=\"a_o 2026.pdf\"; filename*=UTF-8''a%C3%B1o%202026.pdf",
		);
		expect(contentDisposition("日本語.pdf")).toBe(
			"attachment; filename=\"___.pdf\"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.pdf",
		);
		// One character, and one `_` for it, though it is two units.
		expect(contentDisposition("😀.png")).toBe(
			"attachment; filename=\"_.png\"; filename*=UTF-8''%F0%9F%98%80.png",
		);
	});

	test("so is a name with a quote, a backslash or a percent sign, which clients read differently", () => {
		expect(contentDisposition('a "b".txt')).toBe(
			"attachment; filename=\"a _b_.txt\"; filename*=UTF-8''a%20%22b%22.txt",
		);
		expect(contentDisposition("a\\b.txt")).toBe(
			"attachment; filename=\"a_b.txt\"; filename*=UTF-8''a%5Cb.txt",
		);
		expect(contentDisposition("100%25.txt")).toBe(
			"attachment; filename=\"100_25.txt\"; filename*=UTF-8''100%2525.txt",
		);
	});

	test("what `encodeURIComponent()` leaves and the standard does not is encoded", () => {
		expect(contentDisposition("ñ'(*).txt")).toBe(
			"attachment; filename=\"_'(*).txt\"; filename*=UTF-8''%C3%B1%27%28%2A%29.txt",
		);
	});

	test("controls and lone surrogates are removed", () => {
		expect(contentDisposition("a\r\nset-cookie: x=1\0.txt")).toBe(
			'attachment; filename="aset-cookie: x=1.txt"',
		);
		expect(contentDisposition("a\ud800b\udc00.txt")).toBe(
			'attachment; filename="ab.txt"',
		);
		expect(contentDisposition("a\u0085b\u007f.txt")).toBe(
			'attachment; filename="ab.txt"',
		);
	});

	test.each([
		"report.pdf",
		"año 2026.pdf",
		"日本語.pdf",
		"😀 smile.png",
		'quote".txt',
		"\"; filename*=UTF-8''evil.exe",
		"back\\slash.txt",
		"100%.txt",
		"semi;colon=equals.txt",
		"x".repeat(300) + "ü",
	])("the name %j is a header, and is read back as it was", (name) => {
		const header = contentDisposition(name);
		// A value that the platform's headers take.
		expect(
			new Headers({ "content-disposition": header }).get("content-disposition"),
		).toBe(header);
		expect(/^[\x20-\x7e]+$/.test(header)).toBe(true);

		// Read the same by a parser for which a backslash escapes nothing, and
		// which refuses what another parser could read differently.
		const strict = parseHeaderValue(header, true);
		expect(strict?.value).toBe("attachment");
		expect([...strict!.parameters.keys()]).toEqual(
			extended(header) === undefined ? ["filename"] : ["filename", "filename*"],
		);
		expect(strict!.parameters.get("filename")).not.toMatch(/["\\%]/);
		expect(extended(header) ?? strict!.parameters.get("filename")).toBe(name);
	});

	test("is a header of a response", () => {
		const response = new BartokResponse("a;b\n", {
			headers: { "content-disposition": contentDisposition("visits.csv") },
		});
		expect(response.headers.get("content-disposition")).toBe(
			'attachment; filename="visits.csv"',
		);
	});
});
