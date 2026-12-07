import { describe, expect, test } from "vitest";
import { parseQuery } from "./query.ts";

describe("parseQuery()", () => {
	test("a key that comes once has a string", () => {
		expect(parseQuery("tag=a&limit=5")).toEqual({ tag: "a", limit: "5" });
	});

	test("a key that comes more than once has an array, in the order of the string", () => {
		expect(parseQuery("tag=b&limit=5&tag=a&tag=c")).toEqual({
			tag: ["b", "a", "c"],
			limit: "5",
		});
	});

	test("with its `?` or without", () => {
		expect(parseQuery("?a=1")).toEqual({ a: "1" });
		expect(parseQuery("a=1")).toEqual({ a: "1" });
		expect(parseQuery("??a=1")).toEqual({ "?a": "1" });
	});

	test("nothing gives an object without keys", () => {
		expect(parseQuery("")).toEqual({});
		expect(parseQuery("?")).toEqual({});
		expect(parseQuery("&&")).toEqual({});
	});

	test("a key without a value has the empty string, and so has a value without a key", () => {
		expect(parseQuery("a&b=&=c")).toEqual({ a: "", b: "", "": "c" });
	});

	test("keys and values are decoded as URLSearchParams decodes them", () => {
		expect(parseQuery("a+b=c%20d&caf%C3%A9=%2B&bad=%zz&x=1=2")).toEqual({
			"a b": "c d",
			café: "+",
			bad: "%zz",
			x: "1=2",
		});
	});

	test("brackets and dots are part of the key", () => {
		expect(parseQuery("tags[]=a&tags[]=b&user.name=x&f[status]=open")).toEqual({
			"tags[]": ["a", "b"],
			"user.name": "x",
			"f[status]": "open",
		});
	});

	test("a key that an object has by itself is a key like any other", () => {
		const query = parseQuery(
			"toString=1&constructor=2&hasOwnProperty=3&toString=4",
		);

		expect(Object.keys(query)).toEqual([
			"toString",
			"constructor",
			"hasOwnProperty",
		]);
		expect(query.toString).toEqual(["1", "4"]);
		expect(query.constructor).toBe("2");
	});

	test("a key of __proto__ is left out, once or twice", () => {
		const once = parseQuery("__proto__=x&a=1");
		const twice = parseQuery("__proto__=x&__proto__=y&a=1");

		for (const query of [once, twice]) {
			expect(Object.keys(query)).toEqual(["a"]);
			expect(Object.getPrototypeOf(query)).toBe(Object.prototype);
		}
		expect(({} as { x?: unknown }).x).toBeUndefined();
	});
});
