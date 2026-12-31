// React on the server: a stream, or a page that is whole.
import {
	stillForms,
	stillMarkups,
	stillNavigation,
	stillRefetch,
	type Part,
	type Reach,
	type RequestContext,
	type Scripts,
} from "@bartokjs/pages/renderer";
import {
	createElement,
	Suspense,
	use,
	type ReactElement,
	type ReactNode,
} from "react";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { renderToString } from "react-dom/server";
import {
	useLocation,
	useParams,
	usePattern,
	useRequestContext,
	useServices,
	within,
} from "./context.ts";
import type { Component } from "./nest.ts";
import { renderer, type RenderOptions } from "./server.ts";

// Nothing said of how: a stream.
const STREAM = {};
const WHOLE = { stream: false };

// The page's scripts, and whether the renderer took them.
function scriptsOf(modules: string[] = []): Scripts & { taken: boolean } {
	return {
		taken: false,
		take() {
			this.taken = true;
			return modules;
		},
	};
}

const reach = (): Reach => ({
	navigation: stillNavigation("http://app.test/here"),
	forms: stillForms(undefined),
	refetch: stillRefetch(),
	services: {},
	markups: stillMarkups(),
	params: { slug: "here" },
	pattern: "/links/{slug}",
	rendered: "http://app.test/links/here",
});

const part = (component: Component, props: object = {}): Part<Component> => ({
	component,
	props,
});

const text = async (rendered: unknown) =>
	new Response(rendered as ReadableStream<Uint8Array>).text();

// A promise and what settles it.
function later<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

function Layout(props: { children?: ReactNode }): ReactElement {
	return createElement("div", { id: "layout" }, props.children);
}

describe("where a component is", () => {
	test("at its own page's URL where one is said, and not at the navigation's, which is the page on the screen", () => {
		const Where = () => {
			const { current } = useLocation();
			return createElement(
				"p",
				null,
				current.pathname + current.search + current.hash,
			);
		};
		const at = (page?: string) =>
			renderToString(
				within(
					{
						navigation: stillNavigation("http://app.test/here?a=1#part"),
						forms: stillForms(undefined),
						refetch: stillRefetch(),
						services: {},
						markups: stillMarkups(),
						params: {},
						pattern: "",
						rendered: "http://app.test/here?a=1",
					},
					createElement(Where),
					page,
				),
			);

		// A page that is rendered before it is shown.
		expect(at("http://app.test/next?b=2")).toBe("<p>/next?b=2</p>");
		// The page that is shown: the fragment is the navigation's.
		expect(at("http://app.test/here?a=1")).toBe("<p>/here?a=1#part</p>");
		expect(at()).toBe("<p>/here?a=1#part</p>");
	});
	test("has its own page's path parameters where they are said, and the reach's otherwise", () => {
		const Which = () => {
			const { slug } = useParams<{ slug: string }>();
			return createElement("p", null, slug);
		};
		const having = (params?: Record<string, string>) =>
			renderToString(within(reach(), createElement(Which), undefined, params));

		// On the server, where the page is the one of the request.
		expect(having()).toBe("<p>here</p>");
		// In the browser, for a page that is rendered before it is shown.
		expect(having({ slug: "next" })).toBe("<p>next</p>");
		expect(() => renderToString(createElement(Which))).toThrow(
			"useParams() was called outside a page",
		);

		// The type is the one that is given, or the parameters of a level
		// of the generated routes that is given.
		interface Level {
			ctx: { request: object; params: { org: string; id: string } };
			props: { name: string };
		}
		expectTypeOf<
			ReturnType<typeof useParams<Record<string, string>>>
		>().toEqualTypeOf<Readonly<Record<string, string>>>();
		expectTypeOf<
			ReturnType<typeof useParams<{ slug: string }>>
		>().toEqualTypeOf<Readonly<{ slug: string }>>();
		expectTypeOf<ReturnType<typeof useParams<Level>>>().toEqualTypeOf<
			Readonly<{ org: string; id: string }>
		>();
	});
	test("has the URL that its own page was rendered for where it is said, and the reach's otherwise", () => {
		function Rendered(): ReactElement {
			const { current, rendered } = useLocation();
			return createElement(
				"p",
				null,
				current.pathname + " as " + rendered.pathname + rendered.search,
			);
		}
		const having = (rendered?: string) =>
			renderToString(
				within(
					reach(),
					createElement(Rendered),
					undefined,
					undefined,
					undefined,
					rendered,
				),
			);

		// On the server: a request for `/here` that was rewritten.
		expect(having()).toBe("<p>/here as /links/here</p>");
		// In the browser, for a document that is shown at another address
		// than the one that it was written for.
		expect(having("http://app.test/404?from=build")).toBe(
			"<p>/here as /404?from=build</p>",
		);
	});
	test("has the request's context where the server renders, and none in a browser", () => {
		type Mine = RequestContext & { user: string };
		const seen: unknown[] = [];
		const Asking = (): ReactElement => {
			const ctx = useRequestContext<Mine>();
			expectTypeOf(ctx).toEqualTypeOf<Mine | undefined>();
			seen.push(ctx);
			return createElement("p", null, ctx ? "server" : "browser");
		};

		// On the server, the reach has the context of the request.
		const context = { user: "ada" } as Mine;
		expect(
			renderToString(within({ ...reach(), context }, createElement(Asking))),
		).toBe("<p>server</p>");
		// In the browser, it has none, and neither has a component outside a
		// page.
		expect(renderToString(within(reach(), createElement(Asking)))).toBe(
			"<p>browser</p>",
		);
		expect(renderToString(createElement(Asking))).toBe("<p>browser</p>");
		expect(seen).toEqual([context, undefined, undefined]);
		expectTypeOf<ReturnType<typeof useRequestContext>>().toEqualTypeOf<
			RequestContext | undefined
		>();
	});
	test("has the services of the side that renders, and throws outside a page", () => {
		type Mine = { api: { name: string } };
		const Asking = (): ReactElement => {
			const services = useServices<Mine>();
			expectTypeOf(services).toEqualTypeOf<Mine>();
			return createElement("p", null, services.api.name);
		};

		// The reach has those of the request on the server, and those that
		// `start()` made in the browser.
		const services: Mine = { api: { name: "of the request" } };
		expect(
			renderToString(within({ ...reach(), services }, createElement(Asking))),
		).toBe("<p>of the request</p>");
		expect(() => renderToString(createElement(Asking))).toThrow(
			"useServices() was called outside a page",
		);
	});
	test("has the pattern of its own page's path where it is said, and the reach's otherwise", () => {
		const Which = () => {
			const pattern = usePattern<"/links/{slug}" | "/next">();
			expectTypeOf(pattern).toEqualTypeOf<"/links/{slug}" | "/next">();
			return createElement("p", null, pattern);
		};
		const having = (pattern?: string) =>
			renderToString(
				within(reach(), createElement(Which), undefined, undefined, pattern),
			);

		// On the server, where the page is the one of the request.
		expect(having()).toBe("<p>/links/{slug}</p>");
		// In the browser, for a page that is rendered before it is shown.
		expect(having("/next")).toBe("<p>/next</p>");
		expect(() => renderToString(createElement(Which))).toThrow(
			"usePattern() was called outside a page",
		);
		expectTypeOf<ReturnType<typeof usePattern>>().toEqualTypeOf<string>();
	});
});

describe("React on the server", () => {
	test("gives the parts as a stream, each inside the one before it, with what they reach", async () => {
		function Page(props: { name: string }) {
			const { current } = useLocation();
			return createElement("p", null, `${props.name} at ${current.pathname}`);
		}

		const rendered = await renderer.render(
			[part(Layout), part(Page, { name: "Page" })],
			reach(),
			STREAM,
			scriptsOf(),
		);

		expect(rendered).toBeInstanceOf(ReadableStream);
		expect(await text(rendered)).toBe(
			`<div id="layout"><p>Page at /here</p></div>`,
		);
	});

	test("waits for what is outside a `<Suspense>`", async () => {
		const data = later<string>();

		function Page() {
			return createElement("p", null, use(data.promise));
		}

		let done = false;
		const rendering = Promise.resolve(
			renderer.render([part(Layout), part(Page)], reach(), STREAM, scriptsOf()),
		).then((rendered) => ((done = true), rendered));

		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(done).toBe(false);

		data.resolve("Here");
		expect(await text(await rendering)).toBe(
			`<div id="layout"><p>Here</p></div>`,
		);
	});

	test("sends what is inside a `<Suspense>` when it is there", async () => {
		const data = later<string>();

		function Slow() {
			return createElement("p", null, use(data.promise));
		}

		function Page() {
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}

		// Inside the layout's element: React holds a `<Suspense>` back that
		// has no element around it, and sends no fallback for it.
		const rendered = await renderer.render(
			[part(Layout), part(Page)],
			reach(),
			STREAM,
			scriptsOf(),
		);

		const reader = (rendered as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		const first = decoder.decode((await reader.read()).value);
		expect(first).toContain("<p>Wait</p>");
		expect(first).not.toContain("Sent later");

		data.resolve("Sent later");
		let rest = "";
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			rest += decoder.decode(value, { stream: true });
		}
		expect(rest).toContain("<p>Sent later</p>");
	});

	test("fails when what is outside a `<Suspense>` throws, and leaves saying so to who is told of the failure", async () => {
		function Page(): ReactElement {
			throw new Error("No page");
		}

		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await expect(
				Promise.resolve(
					renderer.render([part(Page)], reach(), STREAM, scriptsOf()),
				),
			).rejects.toThrow("No page");
			await expect(
				Promise.resolve(
					renderer.render([part(Page)], reach(), WHOLE, scriptsOf()),
				),
			).rejects.toThrow("No page");
			// The pages say it, once, and render again with a boundary.
			expect(logged).not.toHaveBeenCalled();
		} finally {
			logged.mockRestore();
		}
	});

	test("says what goes wrong inside a `<Suspense>`, and nothing of a reader that left", async () => {
		const data = later<string>();
		function Slow() {
			return createElement("p", null, use(data.promise));
		}
		function Broken(): ReactElement {
			throw new Error("No part");
		}
		const around = (component: Component) =>
			function Around() {
				return createElement(
					Suspense,
					{ fallback: createElement("p", null, "Wait") },
					createElement(component),
				);
			};
		const page = around(Slow);
		const broken = around(Broken);

		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			// As the document does when its reader leaves.
			const left = await renderer.render(
				[part(Layout), part(page)],
				reach(),
				STREAM,
				scriptsOf(),
			);
			const reader = (left as ReadableStream<Uint8Array>).getReader();
			await reader.read();
			await reader.cancel(
				new DOMException("The reader of the page left", "AbortError"),
			);
			expect(logged).not.toHaveBeenCalled();

			// The page is sent all the same: the browser is to try that part.
			const sent = await text(
				await renderer.render(
					[part(Layout), part(broken)],
					reach(),
					STREAM,
					scriptsOf(),
				),
			);
			expect(sent).toContain("<p>Wait</p>");
			expect(logged).toHaveBeenCalledTimes(1);
			expect(logged.mock.calls[0]![0]).toEqual(new Error("No part"));
		} finally {
			logged.mockRestore();
		}
	});

	test("gives a page that may not be a stream when all of it is there, with no fallback and no script", async () => {
		const data = later<string>();

		function Slow() {
			return createElement("p", null, use(data.promise));
		}

		function Page() {
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}

		let done = false;
		const rendering = Promise.resolve(
			renderer.render([part(Layout), part(Page)], reach(), WHOLE, scriptsOf()),
		).then((rendered) => ((done = true), rendered));

		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(done).toBe(false);

		data.resolve("Sent with the rest");
		const sent = await text(await rendering);
		expect(sent).toContain("<p>Sent with the rest</p>");
		expect(sent).not.toContain("Wait");
		expect(sent).not.toContain("<script");
		expect(sent).not.toContain("<template");
	});

	test("sends a page that may not be a stream with the fallback of a `<Suspense>` in which something went wrong, for the browser to render that part, and says so once", async () => {
		function Broken(): ReactElement {
			throw new Error("No part");
		}

		function Page() {
			return createElement(
				"main",
				null,
				createElement("h1", null, "Whole"),
				createElement(
					Suspense,
					{ fallback: createElement("p", null, "Wait") },
					createElement(Broken),
				),
			);
		}

		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const sent = await text(
				await renderer.render(
					[part(Layout), part(Page)],
					reach(),
					WHOLE,
					scriptsOf(),
				),
			);
			expect(sent).toContain("<h1>Whole</h1>");
			expect(sent).toContain("<p>Wait</p>");
			// What tells React in the browser to render the part itself.
			expect(sent).toContain("<!--$!-->");
			expect(sent).not.toContain("<script");
			expect(logged).toHaveBeenCalledTimes(1);
			expect(logged.mock.calls[0]![0]).toEqual(new Error("No part"));
		} finally {
			logged.mockRestore();
		}
	});

	test("fails a page that may not be a stream when something inside a `<Suspense>` goes wrong, where it is told to, and leaves saying so to who is told of the failure", async () => {
		function Broken(): ReactElement {
			throw new Error("No part");
		}

		function Page() {
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Broken),
			);
		}

		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			await expect(
				Promise.resolve(
					renderer.render(
						[part(Layout), part(Page)],
						reach(),
						{
							stream: false,
							failOnSuspenseError: true,
						} as RenderOptions,
						scriptsOf(),
					),
				),
			).rejects.toThrow("No part");
			expect(logged).not.toHaveBeenCalled();

			// A stream has been begun by then: it is sent all the same.
			const sent = await text(
				await renderer.render(
					[part(Layout), part(Page)],
					reach(),
					{
						failOnSuspenseError: true,
					} as RenderOptions,
					scriptsOf(),
				),
			);
			expect(sent).toContain("<p>Wait</p>");
			expect(logged).toHaveBeenCalledTimes(1);
		} finally {
			logged.mockRestore();
		}
	});

	test("takes the page's scripts and has them run after what is outside every `<Suspense>`, before what is inside one has come; a page that may not be a stream leaves them to the document", async () => {
		const data = later<string>();
		function Slow() {
			return createElement("p", null, use(data.promise));
		}
		function Page() {
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}

		const scripts = scriptsOf(["/assets/entry.js"]);
		const rendered = await renderer.render(
			[part(Layout), part(Page)],
			reach(),
			STREAM,
			scripts,
		);
		expect(scripts.taken).toBe(true);

		const reader = (rendered as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		const first = decoder.decode((await reader.read()).value);
		// After the fallback, so not before the first part is all there.
		expect(first).toMatch(
			/<p>Wait<\/p>.*<script type="module" src="\/assets\/entry\.js"[^>]* async=""><\/script>/s,
		);
		data.resolve("Late");
		await reader.cancel(
			new DOMException("The reader of the page left", "AbortError"),
		);

		const left = scriptsOf(["/assets/entry.js"]);
		data.resolve("Late");
		const whole = await text(
			await renderer.render([part(Layout), part(Page)], reach(), WHOLE, left),
		);
		expect(left.taken).toBe(false);
		expect(whole).not.toContain("entry.js");
	});

	test("writes the nonce of the document's policy on the page's scripts and on its own, which put a part into its place", async () => {
		const data = later<string>();
		function Slow() {
			return createElement("p", null, use(data.promise));
		}
		function Page() {
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}
		// Every script of a text, with or without a nonce.
		const scriptsIn = (html: string) => html.match(/<script[^>]*>/g) ?? [];

		const rendered = await renderer.render(
			[part(Layout), part(Page)],
			reach(),
			STREAM,
			{ ...scriptsOf(["/assets/entry.js"]), nonce: "n1" },
		);

		const reader = (rendered as ReadableStream<Uint8Array>).getReader();
		const decoder = new TextDecoder();
		const first = decoder.decode((await reader.read()).value);
		expect(first).toMatch(
			/<script type="module" src="\/assets\/entry\.js" nonce="n1"[^>]* async=""><\/script>/,
		);

		data.resolve("Late");
		let rest = "";
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			rest += decoder.decode(value, { stream: true });
		}
		expect(rest).toContain("<p>Late</p>");
		// What moves the part to where its fallback is.
		const all = scriptsIn(first + rest);
		expect(all.length).toBeGreaterThan(1);
		for (const script of all) expect(script).toContain(` nonce="n1"`);

		// Without one, as before.
		const plain = await text(
			await renderer.render(
				[part(Layout), part(Page)],
				reach(),
				STREAM,
				scriptsOf(["/assets/entry.js"]),
			),
		);
		expect(scriptsIn(plain).length).toBeGreaterThan(0);
		expect(plain).not.toContain("nonce");
	});

	test("has a plain boundary", async () => {
		const rendered = await renderer.render(
			[part(renderer.Boundary, { status: 404 })],
			reach(),
			STREAM,
			scriptsOf(),
		);
		expect(await text(rendered)).toBe(
			`<main><h1>404</h1><p>Not found.</p></main>`,
		);
	});
});
