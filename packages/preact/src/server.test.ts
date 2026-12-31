// Preact on the server: the page as a string, at once or after what waits.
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
import { h, type ComponentChildren, type VNode } from "preact";
import { lazy, Suspense, use } from "preact/compat";
import { describe, expect, expectTypeOf, test } from "vitest";
import { renderToString } from "preact-render-to-string";
import {
	useLocation,
	useParams,
	usePattern,
	useRequestContext,
	useServices,
	within,
} from "./context.ts";
import type { Component } from "./nest.ts";
import { renderer as waiting } from "./server-suspense.ts";
import { renderer } from "./server.ts";
import { pages } from "./vite.ts";

const NO_SCRIPTS: Scripts = { take: () => [] };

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

// A promise and what settles it.
function later<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

function Layout(props: { children?: ComponentChildren }): VNode<any> {
	return h("div", { id: "layout" }, props.children);
}

function Page(props: { name: string }): VNode<any> {
	const { current } = useLocation();
	return h("p", null, `${props.name} at ${current.pathname}`);
}

// With a part that waits for a module and one that waits for a value.
function withParts(value: Promise<string>) {
	const Lazy = lazy(() =>
		Promise.resolve({ default: () => h("b", null, "Lazy") }),
	);

	function Value(): VNode<any> {
		return h("i", null, use(value));
	}

	function After(): VNode<any> {
		return h("u", null, "After");
	}

	return function Waits(): VNode<any> {
		return h(
			"main",
			null,
			h(Suspense, { fallback: h("p", null, "Wait") }, h(Lazy, null)),
			h(Suspense, { fallback: h("p", null, "Wait") }, h(Value, null)),
			h(After, null),
		);
	};
}

describe("Preact on the server", () => {
	test("gives the parts as a string, each inside the one before it, with what they reach", () => {
		const rendered = renderer.render(
			[part(Layout), part(Page, { name: "Page" })],
			reach(),
			{},
			NO_SCRIPTS,
		);

		expect(rendered).toBe(`<div id="layout"><p>Page at /here</p></div>`);
	});

	test("a part that waits is an error that says what to set", () => {
		const { promise } = later<string>();

		expect(() =>
			renderer.render([part(withParts(promise))], reach(), {}, NO_SCRIPTS),
		).toThrow(/suspended.* Pass `suspense: true` to `pages\(\)`/);
	});

	test("what a page throws is thrown as it is", () => {
		const Bad = () => {
			throw new Error("No page");
		};

		expect(() => renderer.render([part(Bad)], reach(), {}, NO_SCRIPTS)).toThrow(
			new Error("No page"),
		);
	});
});

describe("where a component is", () => {
	test("at its own page's URL where one is said, and not at the navigation's, which is the page on the screen", () => {
		function Where(): VNode<any> {
			const { current } = useLocation();
			return h("p", null, current.pathname + current.search + current.hash);
		}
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
					h(Where, {}),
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
		function Which(): VNode<any> {
			const { slug } = useParams<{ slug: string }>();
			return h("p", null, slug);
		}
		const having = (params?: Record<string, string>) =>
			renderToString(within(reach(), h(Which, {}), undefined, params));

		// On the server, where the page is the one of the request.
		expect(having()).toBe("<p>here</p>");
		// In the browser, for a page that is rendered before it is shown.
		expect(having({ slug: "next" })).toBe("<p>next</p>");
		expect(() => renderToString(h(Which, {}))).toThrow(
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
		function Rendered(): VNode<any> {
			const { current, rendered } = useLocation();
			return h(
				"p",
				null,
				current.pathname + " as " + rendered.pathname + rendered.search,
			);
		}
		const having = (rendered?: string) =>
			renderToString(
				within(
					reach(),
					h(Rendered, {}),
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
		const Asking = (): VNode<any> => {
			const ctx = useRequestContext<Mine>();
			expectTypeOf(ctx).toEqualTypeOf<Mine | undefined>();
			seen.push(ctx);
			return h("p", null, ctx ? "server" : "browser");
		};

		// On the server, the reach has the context of the request.
		const context = { user: "ada" } as Mine;
		expect(renderToString(within({ ...reach(), context }, h(Asking, {})))).toBe(
			"<p>server</p>",
		);
		// In the browser, it has none, and neither has a component outside a
		// page.
		expect(renderToString(within(reach(), h(Asking, {})))).toBe(
			"<p>browser</p>",
		);
		expect(renderToString(h(Asking, {}))).toBe("<p>browser</p>");
		expect(seen).toEqual([context, undefined, undefined]);
		expectTypeOf<ReturnType<typeof useRequestContext>>().toEqualTypeOf<
			RequestContext | undefined
		>();
	});
	test("has the services of the side that renders, and throws outside a page", () => {
		type Mine = { api: { name: string } };
		const Asking = (): VNode<any> => {
			const services = useServices<Mine>();
			expectTypeOf(services).toEqualTypeOf<Mine>();
			return h("p", null, services.api.name);
		};

		// The reach has those of the request on the server, and those that
		// `start()` made in the browser.
		const services: Mine = { api: { name: "of the request" } };
		expect(
			renderToString(within({ ...reach(), services }, h(Asking, {}))),
		).toBe("<p>of the request</p>");
		expect(() => renderToString(h(Asking, {}))).toThrow(
			"useServices() was called outside a page",
		);
	});
	test("has the pattern of its own page's path where it is said, and the reach's otherwise", () => {
		function Which(): VNode<any> {
			const pattern = usePattern<"/links/{slug}" | "/next">();
			expectTypeOf(pattern).toEqualTypeOf<"/links/{slug}" | "/next">();
			return h("p", null, pattern);
		}
		const having = (pattern?: string) =>
			renderToString(
				within(reach(), h(Which, {}), undefined, undefined, pattern),
			);

		// On the server, where the page is the one of the request.
		expect(having()).toBe("<p>/links/{slug}</p>");
		// In the browser, for a page that is rendered before it is shown.
		expect(having("/next")).toBe("<p>/next</p>");
		expect(() => renderToString(h(Which, {}))).toThrow(
			"usePattern() was called outside a page",
		);
		expectTypeOf<ReturnType<typeof usePattern>>().toEqualTypeOf<string>();
	});
});

describe("Preact on the server, for parts that wait", () => {
	test("a page with nothing that waits is the same string", async () => {
		const rendered = await waiting.render(
			[part(Layout), part(Page, { name: "Page" })],
			reach(),
			{},
			NO_SCRIPTS,
		);

		expect(rendered).toBe(`<div id="layout"><p>Page at /here</p></div>`);
	});

	test("waits for every part, and marks each for the browser", async () => {
		const value = later<string>();
		const rendered = waiting.render(
			[part(Layout), part(withParts(value.promise))],
			reach(),
			{},
			NO_SCRIPTS,
		);

		let done = false;
		void Promise.resolve(rendered).then(() => (done = true));
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(done).toBe(false);

		value.resolve("Value");
		expect(await rendered).toBe(
			`<div id="layout"><main>` +
				`<!--$s--><b>Lazy</b><!--/$s-->` +
				`<!--$s--><i>Value</i><!--/$s-->` +
				`<u>After</u>` +
				`</main></div>`,
		);
	});

	test("a part with nothing around it to wait is waited for too", async () => {
		const value = later<string>();
		const Alone = () => h("i", null, use(value.promise));
		const rendered = waiting.render([part(Alone)], reach(), {}, NO_SCRIPTS);

		value.resolve("Value");
		expect(await rendered).toBe(`<!--$s--><i>Value</i><!--/$s-->`);
	});

	test("what a part throws is thrown as it is", async () => {
		const Bad = () => {
			throw new Error("No part");
		};
		const Around = () =>
			h(Suspense, { fallback: h("p", null, "Wait") }, h(Bad, null));

		await expect(
			waiting.render([part(Around)], reach(), {}, NO_SCRIPTS),
		).rejects.toThrow(new Error("No part"));
	});
});

describe("Preact's plugin", () => {
	const serverOf = (plugins: ReturnType<typeof pages>) =>
		(
			plugins.find((plugin) => plugin.name === "bartok-pages:preact")!.api as {
				bartokPages: { renderer: { server: string } };
			}
		).bartokPages.renderer.server;

	test("names the server's half that waits where it is told of parts that do", () => {
		expect(serverOf(pages())).toBe("@bartokjs/preact/server");
		expect(serverOf(pages({ suspense: false }))).toBe(
			"@bartokjs/preact/server",
		);
		expect(serverOf(pages({ suspense: true }))).toBe(
			"@bartokjs/preact/server-suspense",
		);
	});

	test("names the browser's half with a `Suspense` there too", () => {
		const browserOf = (plugins: ReturnType<typeof pages>) =>
			(
				plugins.find((plugin) => plugin.name === "bartok-pages:preact")!
					.api as { bartokPages: { renderer: { browser: string } } }
			).bartokPages.renderer.browser;
		expect(browserOf(pages())).toBe("@bartokjs/preact/browser");
		expect(browserOf(pages({ suspense: true }))).toBe(
			"@bartokjs/preact/browser-suspense",
		);
	});
});
