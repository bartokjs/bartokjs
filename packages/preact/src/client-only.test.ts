import { h } from "preact";
import { lazy } from "preact/compat";
import { renderToString, renderToStringAsync } from "preact-render-to-string";
import { describe, expect, test, vi } from "vitest";
import { ClientOnly } from "./client-only.tsx";

describe("Preact's ClientOnly", () => {
	test("is its fallback on the server", () => {
		const children = vi.fn(() => h("p", null, "In the browser"));
		expect(
			renderToString(
				h(ClientOnly, { fallback: h("p", null, "On the server") }, children),
			),
		).toBe("<p>On the server</p>");
		expect(children).not.toHaveBeenCalled();
	});

	test("is nothing without a fallback, and renders no child on the server", async () => {
		const Child = vi.fn(() => h("p", null, "In the browser"));
		// A component that waits is not asked for either, by the server's
		// half that waits for such parts.
		const load = vi.fn(() => Promise.resolve({ default: Child }));
		const Lazy = lazy(load);
		const page = h(
			"main",
			null,
			h(ClientOnly, null, h(Child, null)),
			h(ClientOnly, null, h(Lazy, null)),
		);
		expect(renderToString(page)).toBe("<main></main>");
		expect(await renderToStringAsync(page)).toBe("<main></main>");
		expect(Child).not.toHaveBeenCalled();
		expect(load).not.toHaveBeenCalled();
	});
});
