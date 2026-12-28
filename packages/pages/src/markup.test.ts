import { bartok } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse } from "devalue";
import { h } from "preact";
import { describe, expect, test } from "vitest";
import { Markup, type Component } from "@bartokjs/preact";
import { renderer } from "@bartokjs/preact/server";
import {
	documentMarkupsIn,
	markup,
	MARKUP_REVIVERS,
	sameMarkup,
	type MarkupHandle,
} from "./markup.ts";
import {
	page,
	type PageModule as AnyPageModule,
	type PageOptions as AnyPageOptions,
} from "./pages.ts";
import type { PagePayload } from "./payload.ts";

type PageModule = AnyPageModule<Component>;
type PageOptions = Omit<AnyPageOptions<Component>, "renderer">;

function app(...pages: PageOptions[]) {
	let routes: any = bartok();
	for (const options of pages) {
		routes = routes.use(page({ renderer, ...options }));
	}

	const handle = createFetchHandler(routes.createHandler());
	return async (path: string) => {
		const response = await handle(new Request("http://localhost" + path));
		return response.text();
	};
}

const BODY = '<h1>Hello</h1><p>A <a href="/about">link</a> &amp; more</p>';
const ASIDE = "<p>An aside with a </script> in it</p>";

// The text of the page's data in a document, and what it says.
function dataOf(document: string): { text: string; payload: PagePayload } {
	const text =
		/<script id="bartok-pages-data" type="application\/json">(.*?)<\/script>/s.exec(
			document,
		)![1]!;
	return { text, payload: parse(text, MARKUP_REVIVERS) as PagePayload };
}

// A document as the browser's `Markups` reads one.
function hostOf(document: string) {
	return {
		rendered(id: number) {
			return new RegExp(
				`<div data-bartok-pages-markup="${id}">(.*?)</div>`,
				"s",
			).exec(document)?.[1];
		},
		rest() {
			return /<script id="bartok-pages-markup" type="application\/json">(.*?)<\/script>/s.exec(
				document,
			)?.[1];
		},
		missing() {},
	};
}

const article: PageModule = {
	serverLoad: () => ({ body: markup(BODY), aside: markup(ASIDE) }),
	default: (props) =>
		h(
			"main",
			null,
			h(Markup, { value: props.body as MarkupHandle }),
			props.open
				? h(Markup, { value: props.aside as MarkupHandle })
				: undefined,
		),
};

describe("a markup value in a page's data", () => {
	test("is in a document once, in its element", async () => {
		const ask = app({ pattern: "/article", page: article });
		const document = await ask("/article");

		expect(document).toContain(
			`<main><div data-bartok-pages-markup="0">${BODY}</div></main>`,
		);
		const { text, payload } = dataOf(document);
		expect(text).not.toContain("Hello");
		// What the browser makes of it: the HTML of its element.
		const markups = documentMarkupsIn(hostOf(document));
		const body = payload.data[0] as { body: MarkupHandle; aside: MarkupHandle };
		expect(markups.of(body.body)).toEqual({ html: BODY, id: 0 });
	});

	test("that the server did not render is at the end of the document", async () => {
		const ask = app({ pattern: "/article", page: article });
		const document = await ask("/article");

		expect(document.split("An aside")).toHaveLength(2);
		const rest = document.indexOf('<script id="bartok-pages-markup"');
		expect(rest).toBeGreaterThan(document.indexOf("</main>"));
		// Nothing in it ends the script.
		expect(document.slice(rest).split("</script>")[0]).toContain(
			"\\u003c/script>",
		);

		const { text, payload } = dataOf(document);
		expect(text).not.toContain("An aside");
		const markups = documentMarkupsIn(hostOf(document));
		const { aside } = payload.data[0] as { aside: MarkupHandle };
		expect(markups.of(aside)).toEqual({ html: ASIDE, id: 1 });
	});

	test("has no script at the end when every value was rendered", async () => {
		const ask = app({
			pattern: "/article",
			page: {
				...article,
				serverLoad: () => ({ body: markup(BODY) }),
			},
		});

		expect(await ask("/article")).not.toContain('bartok-pages-markup"');
	});

	test("is whole in the response to a data request", async () => {
		const ask = app({ pattern: "/article", page: article });
		const text = await ask("/_app/data/article/data.json");

		expect(text).toContain("Hello");
		const payload = parse(text, MARKUP_REVIVERS) as PagePayload;
		const { body } = payload.data[0] as { body: MarkupHandle };
		// No document is asked for it.
		const markups = documentMarkupsIn({
			rendered: () => undefined,
			rest: () => undefined,
			missing: () => {},
		});
		expect(markups.of(body)).toEqual({ html: BODY, id: undefined });
	});

	test("is whole in the shell of a page that the browser renders", async () => {
		const ask = app({
			pattern: "/article",
			page: article,
			mode: "client",
			load: true,
		});
		const document = await ask("/article");

		expect(document).not.toContain("data-bartok-pages-markup");
		expect(dataOf(document).text).toContain("Hello");
	});

	test("is the same value as one with the same HTML", async () => {
		const ask = app({ pattern: "/article", page: article });
		const document = await ask("/article");
		const first = dataOf(document).payload.data[0] as { body: MarkupHandle };
		// Read from the document, where it is no longer the server's string.
		documentMarkupsIn({
			rendered: () => BODY.replace("&amp;", "&#38;"),
			rest: () => undefined,
			missing: () => {},
		}).of(first.body);

		const again = parse(
			await ask("/_app/data/article/data.json"),
			MARKUP_REVIVERS,
		) as PagePayload;
		const second = again.data[0] as { body: MarkupHandle; aside: MarkupHandle };
		expect(sameMarkup(first.body, second.body)).toBe(true);
		expect(sameMarkup(first.body, second.aside)).toBe(false);
		expect(sameMarkup(markup("<p>a</p>"), markup("<p>a</p>"))).toBe(true);
		expect(sameMarkup(markup("<p>a</p>"), markup("<p>b</p>"))).toBe(false);
	});

	test("that the document does not have is empty, and the page's data is requested for it", async () => {
		const referred = parse(
			'[["BartokMarkup",1],[2,3],4,"abc"]',
			MARKUP_REVIVERS,
		) as MarkupHandle;
		let requests = 0;
		const markups = documentMarkupsIn({
			rendered: () => undefined,
			rest: () => undefined,
			missing: () => void requests++,
		});

		expect(markups.of(referred)).toEqual({ html: "", id: 4 });
		expect(requests).toBe(1);

		// The data has the value with its HTML, which is shown in the place of
		// the one without, whatever the hashes say.
		const ask = app({ pattern: "/article", page: article });
		const again = parse(
			await ask("/_app/data/article/data.json"),
			MARKUP_REVIVERS,
		) as PagePayload;
		const { body } = again.data[0] as { body: MarkupHandle };
		referred["~hash"] = "same";
		body["~hash"] = "same";
		expect(sameMarkup(body, referred)).toBe(false);
		expect(markups.of(body)).toEqual({ html: BODY, id: undefined });
	});

	test("is refused when it is no string", () => {
		expect(() => markup(undefined as unknown as string)).toThrow(TypeError);
	});
});
