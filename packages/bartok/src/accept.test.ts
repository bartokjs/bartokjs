import { describe, expect, expectTypeOf, test } from "vitest";
import { accept, acceptLanguage } from "./accept.ts";
import { parseHeaderList } from "./header-value.ts";

describe("parseHeaderList", () => {
	const listed = (header: string | null | undefined) =>
		parseHeaderList(header).map(({ value, parameters }) => [
			value,
			Object.fromEntries(parameters),
		]);

	test("gives the items between the commas, each with its parameters", () => {
		expect(listed("text/html; q=0.8; charset=utf-8, Text/Plain;Q=0.5")).toEqual(
			[
				["text/html", { q: "0.8", charset: "utf-8" }],
				["text/plain", { q: "0.5" }],
			],
		);
		expect(listed("en-US, en;q=0.9, fr;q=0.8")).toEqual([
			["en-us", {}],
			["en", { q: "0.9" }],
			["fr", { q: "0.8" }],
		]);
	});

	test("a comma in quotes is no end of an item", () => {
		expect(listed('a;title="one, two";x=1, b')).toEqual([
			["a", { title: "one, two", x: "1" }],
			["b", {}],
		]);
		// A quote that is not closed does not swallow the rest for good.
		expect(listed('a;title="one, b')).toHaveLength(1);
	});

	test("an item with nothing in it is left out, and so is no header", () => {
		expect(listed(" , a,, b , ")).toEqual([
			["a", {}],
			["b", {}],
		]);
		expect(listed("")).toEqual([]);
		expect(listed(null)).toEqual([]);
		expect(listed(undefined)).toEqual([]);
	});
});

describe("accept", () => {
	const types = { "text/html": "html", "application/json": "json" } as const;

	test("gives what is offered for the type that the client asks for", () => {
		expect(accept("application/json", types)).toBe("json");
		expect(accept("text/html", types)).toBe("html");
		expect(accept("TEXT/HTML", types)).toBe("html");
	});

	test("the higher quality wins, wherever it stands in the header", () => {
		expect(accept("text/html;q=0.9, application/json", types)).toBe("json");
		expect(accept("application/json;q=0.2, text/html;q=0.3", types)).toBe(
			"html",
		);
		expect(accept("application/json; q=0.5, text/html; q=0.25", types)).toBe(
			"json",
		);
	});

	test("among equals, what was offered first", () => {
		expect(accept("application/json, text/html", types)).toBe("html");
		expect(accept("*/*", types)).toBe("html");
		expect(
			accept("application/json, text/html", {
				"application/json": "json",
				"text/html": "html",
			}),
		).toBe("json");
	});

	test("a range for a whole type, and for every type", () => {
		expect(accept("application/*", types)).toBe("json");
		expect(accept("text/*;q=0.5, application/*;q=0.4", types)).toBe("html");
		expect(accept("image/*, */*;q=0.1", types)).toBe("html");
		expect(accept("*", types)).toBe("html");
	});

	test("the most exact range says the quality of a type", () => {
		// What a browser sends: HTML first, anything else far behind.
		const browser =
			"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
		expect(
			accept(browser, { "application/json": "json", "text/html": "html" }),
		).toBe("html");

		// `text/*` is taken, but not `text/html`.
		expect(
			accept("text/*, text/html;q=0", {
				"text/html": "html",
				"text/plain": "plain",
			}),
		).toBe("plain");
		expect(accept("*/*, application/json;q=0.1", types)).toBe("html");
		expect(accept("*/*;q=0.1, application/json", types)).toBe("json");
	});

	test("a range with `q=0` refuses", () => {
		expect(accept("text/html;q=0, application/json;q=0", types)).toBe(
			undefined,
		);
		expect(accept("*/*;q=0", types)).toBe(undefined);
		expect(accept("text/html;q=0", types)).toBe(undefined);
		expect(accept("text/html;q=0, */*", types)).toBe("json");
	});

	test("what is under `*` is given when the client takes none", () => {
		const withFallback = { ...types, "*": "none" } as const;

		expect(accept("image/png", withFallback)).toBe("none");
		expect(accept("image/png", types)).toBe(undefined);
		// It is no type: a client that takes everything is given a type.
		expect(accept("*/*", withFallback)).toBe("html");
		expect(accept("*/*", { "*": "none", ...types })).toBe("html");
		expect(accept("text/html", { "*": "none" })).toBe("none");
	});

	test("without a header, or with an empty one, the first that is offered", () => {
		expect(accept(null, types)).toBe("html");
		expect(accept(undefined, types)).toBe("html");
		expect(accept("", types)).toBe("html");
		expect(accept(null, {})).toBe(undefined);
	});

	test("a quality that cannot be read is 1, and one out of range is brought in", () => {
		expect(accept("application/json;q=x, text/html;q=0.9", types)).toBe("json");
		expect(accept("application/json;q=7, text/html;q=0.9", types)).toBe("json");
		expect(accept("application/json;q=-1, text/html;q=0.1", types)).toBe(
			"html",
		);
	});

	test("a range with parameters fits a type that has them", () => {
		const offered = {
			"text/html": "plain html",
			"text/html;level=1": "level 1",
		} as const;

		expect(accept("text/html;level=1", offered)).toBe("level 1");
		expect(accept("text/html;level=2", offered)).toBe(undefined);
		expect(accept("text/html;q=0.5, text/html;level=1;q=0.9", offered)).toBe(
			"level 1",
		);
		// What stands after `q` is not of the type.
		expect(accept("text/html;q=0.5;ext=1", offered)).toBe("plain html");
	});

	test("what is offered can be functions, which is how a response is chosen", () => {
		const respond = accept("application/json", {
			"text/html": () => "<p>Hello</p>",
			"application/json": () => ({ hello: true }),
			"*": () => 406 as const,
		});

		expect(respond()).toEqual({ hello: true });
		expectTypeOf(respond).toEqualTypeOf<
			(() => "<p>Hello</p>") | (() => { hello: boolean }) | (() => 406)
		>();
	});

	test("the type says whether there may be nothing", () => {
		expectTypeOf(accept("x", types)).toEqualTypeOf<
			"html" | "json" | undefined
		>();
		expectTypeOf(accept("x", { ...types, "*": 0 } as const)).toEqualTypeOf<
			"html" | "json" | 0
		>();
	});
});

describe("acceptLanguage", () => {
	const greetings = { en: "Hello", fr: "Bonjour", "pt-BR": "Olá" } as const;

	test("gives what is offered for the language that the client asks for", () => {
		expect(acceptLanguage("fr", greetings)).toBe("Bonjour");
		expect(acceptLanguage("FR", greetings)).toBe("Bonjour");
		expect(acceptLanguage("pt-br", greetings)).toBe("Olá");
	});

	test("the higher quality wins, and among equals what was offered first", () => {
		expect(acceptLanguage("en;q=0.8, fr", greetings)).toBe("Bonjour");
		expect(acceptLanguage("fr, en", greetings)).toBe("Hello");
		expect(acceptLanguage("*", greetings)).toBe("Hello");
		expect(acceptLanguage("fr;q=0.5, *;q=0.1", greetings)).toBe("Bonjour");
		expect(acceptLanguage("de, *;q=0.1", greetings)).toBe("Hello");
	});

	test("a range matches the languages that it begins", () => {
		expect(acceptLanguage("pt", greetings)).toBe("Olá");
		expect(acceptLanguage("en", { "en-US": "color", "en-GB": "colour" })).toBe(
			"color",
		);
		// The whole of a part, and not some letters of it.
		expect(acceptLanguage("e", greetings)).toBe(undefined);
		expect(acceptLanguage("pt-B", greetings)).toBe(undefined);
	});

	test("the more exact of two ranges says the quality", () => {
		const offered = { "en-US": "color", "en-GB": "colour" } as const;

		expect(acceptLanguage("en;q=0.9, en-GB", offered)).toBe("colour");
		expect(acceptLanguage("en, en-US;q=0.5", offered)).toBe("colour");
		expect(acceptLanguage("en-US;q=0.8, en", { en: "en", "en-US": "us" })).toBe(
			"en",
		);
		expect(acceptLanguage("en-US, en;q=0.8", { en: "en", "en-US": "us" })).toBe(
			"us",
		);
	});

	test("a language is given for a range that is more exact than it, when nothing better is", () => {
		// What a browser in Brazil may send, to a server with Portuguese.
		expect(acceptLanguage("pt-BR", { en: "Hello", pt: "Olá" })).toBe("Olá");
		expect(acceptLanguage("en-US, fr;q=0.8", greetings)).toBe("Hello");
		// With the highest of the qualities of such ranges.
		expect(
			acceptLanguage("pt-BR;q=0.5, pt-PT;q=0.9, fr;q=0.7", {
				fr: "Bonjour",
				pt: "Olá",
			}),
		).toBe("Olá");
		// The language itself, when it is asked for, says its own.
		expect(acceptLanguage("en-US, en;q=0.1, fr;q=0.5", greetings)).toBe(
			"Bonjour",
		);
		// Another variety of the language is not that one.
		expect(acceptLanguage("en-GB", { "en-US": "color" })).toBe(undefined);
	});

	test("a range with `q=0` refuses, and a variety that is refused is that alone", () => {
		expect(acceptLanguage("en;q=0, *", greetings)).toBe("Bonjour");
		expect(acceptLanguage("*;q=0", greetings)).toBe(undefined);
		expect(acceptLanguage("en-GB;q=0, *", { en: "Hello" })).toBe("Hello");
		expect(acceptLanguage("en-GB;q=0", { en: "Hello" })).toBe(undefined);
		expect(
			acceptLanguage("en;q=0, en-US", { "en-US": "color", "en-GB": "colour" }),
		).toBe("color");
	});

	test("what is under `*` is given when the client takes none, and the first without a header", () => {
		expect(acceptLanguage("de", { ...greetings, "*": "…" })).toBe("…");
		expect(acceptLanguage("de", greetings)).toBe(undefined);
		expect(acceptLanguage(null, greetings)).toBe("Hello");
		expect(acceptLanguage("", { "*": "…", ...greetings })).toBe("Hello");
	});
});
