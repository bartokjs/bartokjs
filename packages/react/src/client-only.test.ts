import { createElement, lazy } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { ClientOnly, type ClientOnlyProps } from "./client-only.tsx";

describe("React's ClientOnly", () => {
	test("is its fallback on the server, in a boundary of its own", () => {
		const children = vi.fn(() => createElement("p", null, "In the browser"));
		// A function as the children, which `createElement()` has no type
		// for as its third argument.
		const props: ClientOnlyProps = {
			fallback: createElement("p", null, "On the server"),
			children,
		};
		expect(renderToString(createElement(ClientOnly, props))).toBe(
			"<!--$--><p>On the server</p><!--/$-->",
		);
		expect(children).not.toHaveBeenCalled();
	});

	test("is nothing without a fallback, and renders no child on the server", () => {
		const Child = vi.fn(() => createElement("p", null, "In the browser"));
		// A component that waits is not asked for either.
		const load = vi.fn(() => Promise.resolve({ default: Child }));
		const Lazy = lazy(load);
		expect(
			renderToString(
				createElement(
					"main",
					null,
					createElement(ClientOnly, null, createElement(Child)),
					createElement(ClientOnly, null, createElement(Lazy)),
				),
			),
		).toBe("<main><!--$--><!--/$--><!--$--><!--/$--></main>");
		expect(Child).not.toHaveBeenCalled();
		expect(load).not.toHaveBeenCalled();
	});
});
