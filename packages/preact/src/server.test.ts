// Preact on the server: the page as a string, at once or after what waits.
import {
	stillHead,
	stillNavigation,
	type Part,
	type Reach,
	type Scripts,
} from "@bartokjs/pages/renderer";
import { h, type ComponentChildren, type VNode } from "preact";
import { lazy, Suspense, use } from "preact/compat";
import { describe, expect, test } from "vitest";
import { mergeHead, renderHead } from "../../pages/src/head.ts";
import { useHead, useLocation } from "./context.ts";
import type { Component } from "./nest.ts";
import { renderer as waiting } from "./server-suspense.ts";
import { renderer } from "./server.ts";
import { preactRenderer } from "./vite.ts";

const NO_SCRIPTS: Scripts = { take: () => [] };

const reach = (): Reach & { head: ReturnType<typeof stillHead> } => ({
	navigation: stillNavigation("http://app.test/here"),
	head: stillHead(),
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
	useHead({ title: "App", description: "An app" });
	return h("div", { id: "layout" }, props.children);
}

function Page(props: { name: string }): VNode<any> {
	const { current } = useLocation();
	useHead({ title: `${props.name} | App` });
	return h("p", null, `${props.name} at ${current.pathname}`);
}

// With a part that waits for a module and one that waits for a value.
function withParts(value: Promise<string>) {
	const Lazy = lazy(() =>
		Promise.resolve({ default: () => h("b", null, "Lazy") }),
	);

	function Value(): VNode<any> {
		useHead({
			title: "Waited",
			elements: [{ tagName: "link", rel: "preload", href: "/v", as: "fetch" }],
		});
		return h("i", null, use(value));
	}

	function After(): VNode<any> {
		useHead({ description: "After" });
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
		const given = reach();
		const rendered = renderer.render(
			[part(Layout), part(Page, { name: "Page" })],
			given,
			{},
			NO_SCRIPTS,
		);

		expect(rendered).toBe(`<div id="layout"><p>Page at /here</p></div>`);
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Page | App" },
		]);
	});

	test("a part that waits is an error that says what to set", () => {
		const { promise } = later<string>();

		expect(() =>
			renderer.render([part(withParts(promise))], reach(), {}, NO_SCRIPTS),
		).toThrow(/waited: pass `suspense: true` to `preactRenderer\(\)`/);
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

describe("Preact on the server, for parts that wait", () => {
	test("a page with nothing that waits is the same string", async () => {
		const given = reach();
		const rendered = await waiting.render(
			[part(Layout), part(Page, { name: "Page" })],
			given,
			{},
			NO_SCRIPTS,
		);

		expect(rendered).toBe(`<div id="layout"><p>Page at /here</p></div>`);
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Page | App" },
		]);
	});

	test("waits for every part, and marks each for the browser", async () => {
		const value = later<string>();
		const given = reach();
		const rendered = waiting.render(
			[part(Layout), part(withParts(value.promise))],
			given,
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

	test("the head has what a part that waited said, once", async () => {
		const given = reach();
		await waiting.render(
			[part(Layout), part(withParts(Promise.resolve("Value")))],
			given,
			{},
			NO_SCRIPTS,
		);

		// The component that waited was rendered twice, and so said it twice.
		expect(given.head.calls()).toHaveLength(4);
		expect(renderHead(mergeHead(given.head.calls())).tags).toBe(
			`<meta charset="utf-8">` +
				`<meta name="viewport" content="width=device-width, initial-scale=1">` +
				`<title>Waited</title>` +
				`<link rel="preload" href="/v" as="fetch">` +
				`<meta name="description" content="After">` +
				`<meta name="bartok-pages-head-end" content="">`,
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
	const serverOf = (plugins: ReturnType<typeof preactRenderer>) =>
		(
			plugins.find((plugin) => plugin.name === "bartok-pages:preact")!.api as {
				bartokPages: { renderer: { server: string } };
			}
		).bartokPages.renderer.server;

	test("names the server's half that waits where it is told of parts that do", () => {
		expect(serverOf(preactRenderer())).toBe("@bartokjs/preact/server");
		expect(serverOf(preactRenderer({ suspense: false }))).toBe(
			"@bartokjs/preact/server",
		);
		expect(serverOf(preactRenderer({ suspense: true }))).toBe(
			"@bartokjs/preact/server-suspense",
		);
	});
});
