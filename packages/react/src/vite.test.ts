import type { PagesApi } from "@bartokjs/pages/vite";
import type { ResolvedConfig } from "vite";
import { describe, expect, test } from "vitest";
import { pages } from "./vite.ts";

// The preamble that the plugin names, in an app with these plugins.
function preambleOf(
	options: Parameters<typeof pages>[0],
	...names: string[]
): string | undefined {
	const renderer = (
		pages(options).find((plugin) => plugin.name === "bartok-pages:react")!
			.api as { bartokPages: PagesApi }
	).bartokPages.renderer!;

	expect(renderer).toMatchObject({
		name: "react",
		server: "@bartokjs/react/server",
		browser: "@bartokjs/react/browser",
	});
	return typeof renderer.preamble === "function"
		? renderer.preamble({
				plugins: names.map((name) => ({ name })),
			} as unknown as ResolvedConfig)
		: renderer.preamble;
}

describe("React's plugin", () => {
	test("names the preamble of the plugin for React that the app has", () => {
		expect(
			preambleOf({}, "vite:react-babel", "vite:react-refresh", "other"),
		).toBe("@vitejs/plugin-react/preamble");
		expect(preambleOf({}, "vite:react-virtual-preamble")).toBe(
			"@vitejs/plugin-react/preamble",
		);
		expect(
			preambleOf({}, "vite:react-swc:resolve-runtime", "vite:react-swc"),
		).toBe("@vitejs/plugin-react-swc/preamble");
	});

	test("names none in an app without one", () => {
		expect(preambleOf({}, "vavite", "other")).toBeUndefined();
		expect(preambleOf({})).toBeUndefined();
	});

	test("names the one that it is told, or none", () => {
		expect(
			preambleOf({ preamble: "/src/first.ts" }, "vite:react-refresh"),
		).toBe("/src/first.ts");
		expect(
			preambleOf({ preamble: false }, "vite:react-refresh"),
		).toBeUndefined();
	});

	test("brings the pages of files and what writes the routes", () => {
		const names = pages().map((plugin) => plugin.name);

		expect(names[0]).toBe("bartok-pages:react");
		expect(names).toContain("bartok-pages:fs-routes");
		expect(names).toContain("bartok-pages:routes");
		// The plugin for React itself is the app's to add.
		expect(names.filter((name) => name.startsWith("vite:react"))).toEqual([]);
	});
});
