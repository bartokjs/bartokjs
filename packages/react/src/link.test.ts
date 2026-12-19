import { stillNavigation, type Navigation } from "@bartokjs/pages/renderer";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { withNavigation } from "./context.ts";
import { Link } from "./link.tsx";
import { LinkContainer } from "./link-container.tsx";

describe("React's Link", () => {
	const render = (navigation: Navigation, props: object) =>
		renderToString(withNavigation(navigation, createElement(Link, props)));

	test("is an `<a>` with what it was given, and says when it leads to the page that is shown", () => {
		const at = stillNavigation("http://app.test/todo?done=1#top");

		expect(render(at, { href: "/", className: "home", children: "Home" })).toBe(
			`<a href="/" class="home">Home</a>`,
		);
		// A fragment is a place on the page, and a query is another page.
		expect(render(at, { href: "/todo?done=1" })).toBe(
			`<a aria-current="page" href="/todo?done=1"></a>`,
		);
		expect(render(at, { href: "?done=1#other" })).toBe(
			`<a aria-current="page" href="?done=1#other"></a>`,
		);
		expect(render(at, { href: "/todo" })).toBe(`<a href="/todo"></a>`);
		// What is given wins.
		expect(render(at, { href: "/todo?done=1", "aria-current": "step" })).toBe(
			`<a aria-current="step" href="/todo?done=1"></a>`,
		);
	});

	test("says when the page that it leads to is on its way", () => {
		const going: Navigation = {
			...stillNavigation("http://app.test/"),
			location: () => ({
				current: "http://app.test/",
				pending: "http://app.test/todo",
			}),
		};

		expect(render(going, { href: "/todo" })).toBe(
			`<a data-pending="" href="/todo"></a>`,
		);
		expect(render(going, { href: "/" })).toBe(
			`<a aria-current="page" href="/"></a>`,
		);
	});

	test("keeps its own options to itself", () => {
		expect(
			render(stillNavigation("http://app.test/"), {
				href: "/a",
				replace: true,
				scroll: false,
				prefetch: "never",
				preload: true,
			}),
		).toBe(`<a href="/a"></a>`);
	});

	test("is nothing without a page around it", () => {
		expect(() => renderToString(createElement(Link, { href: "/" }))).toThrow(
			"There is no navigation here: not inside a page",
		);
	});
});

describe("React's LinkContainer", () => {
	const render = (props: object) =>
		renderToString(
			withNavigation(
				stillNavigation("http://app.test/"),
				createElement(LinkContainer, props),
			),
		);

	test("is a `<div>` with what it was given, and keeps its own options to itself", () => {
		expect(
			render({
				className: "prose",
				replace: true,
				scroll: false,
				prefetch: "tap",
				preload: true,
				dangerouslySetInnerHTML: { __html: `<p><a href="/todo">To do</a></p>` },
			}),
		).toBe(`<div class="prose"><p><a href="/todo">To do</a></p></div>`);
	});

	test("is nothing without a page around it", () => {
		expect(() => renderToString(createElement(LinkContainer, {}))).toThrow(
			"There is no navigation here: not inside a page",
		);
	});
});
