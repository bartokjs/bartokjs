// React on the server: a stream, and what the head has of it.
import {
	stillHead,
	stillNavigation,
	type Part,
	type Reach,
	type Scripts,
} from "@bartokjs/pages/renderer";
import {
	createElement,
	Suspense,
	use,
	type ReactElement,
	type ReactNode,
} from "react";
import { describe, expect, test, vi } from "vitest";
import { Head, useHead, useLocation } from "./context.ts";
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

const reach = (): Reach & { head: ReturnType<typeof stillHead> } => ({
	navigation: stillNavigation("http://app.test/here"),
	head: stillHead(),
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
	useHead({ title: "App", description: "An app" });
	return createElement("div", { id: "layout" }, props.children);
}

describe("React on the server", () => {
	test("gives the parts as a stream, each inside the one before it, with what they reach", async () => {
		function Page(props: { name: string }) {
			const { current } = useLocation();
			useHead({ title: `${props.name} | App` });
			return createElement("p", null, `${props.name} at ${current.pathname}`);
		}

		const given = reach();
		const rendered = await renderer.render(
			[part(Layout), part(Page, { name: "Page" })],
			given,
			STREAM,
			scriptsOf(),
		);

		expect(rendered).toBeInstanceOf(ReadableStream);
		expect(await text(rendered)).toBe(
			`<div id="layout"><p>Page at /here</p></div>`,
		);
		// From the outside in.
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Page | App" },
		]);
	});

	test("waits for what is outside a `<Suspense>`, and a call of the head that was rendered twice for it is one call", async () => {
		const data = later<string>();
		let renderings = 0;

		function Page() {
			renderings++;
			useHead({ elements: [{ tagName: "script", src: "/counted.js" }] });
			return createElement("p", null, use(data.promise));
		}

		const given = reach();
		let done = false;
		const rendering = Promise.resolve(
			renderer.render([part(Layout), part(Page)], given, STREAM, scriptsOf()),
		).then((rendered) => ((done = true), rendered));

		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(done).toBe(false);

		data.resolve("Here");
		expect(await text(await rendering)).toBe(
			`<div id="layout"><p>Here</p></div>`,
		);
		expect(renderings).toBeGreaterThan(1);
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ elements: [{ tagName: "script", src: "/counted.js" }] },
		]);
	});

	test("sends what is inside a `<Suspense>` when it is there, and the head has what was said before that", async () => {
		const data = later<string>();

		function Slow() {
			const value = use(data.promise);
			return createElement(
				"p",
				null,
				createElement(Head, { title: "Late" }),
				value,
			);
		}

		function Page() {
			useHead({ title: "Early" });
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}

		// Inside the layout's element: React holds a `<Suspense>` back that
		// has no element around it, and sends no fallback for it.
		const given = reach();
		const rendered = await renderer.render(
			[part(Layout), part(Page)],
			given,
			STREAM,
			scriptsOf(),
		);
		// The document's head is written now.
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Early" },
		]);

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

	test("fails when what is outside a `<Suspense>` throws", async () => {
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

	test("gives a page that may not be a stream when all of it is there, with no fallback, no script, and all that was said of the head", async () => {
		const data = later<string>();

		function Slow() {
			const value = use(data.promise);
			return createElement(
				"p",
				null,
				createElement(Head, { title: "Late" }),
				value,
			);
		}

		function Page() {
			useHead({ title: "Early" });
			return createElement(
				Suspense,
				{ fallback: createElement("p", null, "Wait") },
				createElement(Slow),
			);
		}

		const given = reach();
		let done = false;
		const rendering = Promise.resolve(
			renderer.render([part(Layout), part(Page)], given, WHOLE, scriptsOf()),
		).then((rendered) => ((done = true), rendered));

		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(done).toBe(false);

		data.resolve("Sent with the rest");
		const sent = await text(await rendering);
		expect(sent).toContain("<p>Sent with the rest</p>");
		expect(sent).not.toContain("Wait");
		expect(sent).not.toContain("<script");
		expect(sent).not.toContain("<template");
		expect(given.head.calls()).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Early" },
			{ title: "Late" },
		]);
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
