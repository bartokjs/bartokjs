import { describe, expect, test } from "vitest";
import { FlatRequestHeaders, valueOf } from "./headers.ts";

const flat = [
	"host",
	"example.com",
	"accept",
	"text/html",
	"cookie",
	"a=1",
	"accept",
	"text/plain",
	"cookie",
	"b=2",
];

describe("FlatRequestHeaders", () => {
	const headers = new FlatRequestHeaders(flat);

	test("a name is found in any case", () => {
		expect(headers.get("Host")).toBe("example.com");
		expect(headers.has("HOST")).toBe(true);
	});

	test("what is not there is null", () => {
		expect(headers.get("x-none")).toBeNull();
		expect(headers.has("x-none")).toBe(false);
	});

	test("a header that came twice is joined, and cookies as cookies", () => {
		expect(headers.get("accept")).toBe("text/html, text/plain");
		expect(headers.get("cookie")).toBe("a=1; b=2");
		expect(valueOf(flat, "cookie")).toBe("a=1; b=2");
	});

	test("each name is given once, where it first came", () => {
		expect([...headers.keys()]).toEqual(["host", "accept", "cookie"]);
		expect([...headers.values()]).toEqual([
			"example.com",
			"text/html, text/plain",
			"a=1; b=2",
		]);
		expect([...headers]).toEqual([...headers.entries()]);
		expect(Object.fromEntries(headers)).toEqual({
			host: "example.com",
			accept: "text/html, text/plain",
			cookie: "a=1; b=2",
		});
	});

	test("forEach() gives the value, the name and the headers", () => {
		const seen: string[] = [];
		headers.forEach((value, name, all) => {
			seen.push(`${name}=${value}`);
			expect(all).toBe(headers);
		});

		expect(seen).toEqual([
			"host=example.com",
			"accept=text/html, text/plain",
			"cookie=a=1; b=2",
		]);
	});

	test("it can be given where the headers of the Fetch API are taken", () => {
		expect(new Headers([...headers]).get("accept")).toBe(
			"text/html, text/plain",
		);
	});
});
