import { bartok, chain } from "bartokjs";
import { createFetchHandler } from "bartokjs/fetch";
import { parse } from "devalue";
import { h } from "preact";
import { afterEach, describe, expect, test, vi } from "vitest";
import { renderer } from "@bartokjs/preact/server";
import type { Component } from "@bartokjs/preact";
import { refused } from "./outcome.ts";
import { dataPath, page, type PageOptions } from "./pages.ts";
import type { PagePayload } from "./payload.ts";
import { thrownOf } from "./thrown.ts";

// What the plugin for the routes says in Vite's development server.
const development = () => vi.stubEnv("BARTOK_PAGES_DEV", "true");

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("what the browser is told of something that was thrown", () => {
	test("is nothing, unless this is the development server", () => {
		expect(thrownOf(new Error("secret"))).toBe(undefined);
	});

	test("is the message and the stack, in development", () => {
		development();
		const error = new TypeError("no such thing");
		expect(thrownOf(error)).toEqual({
			message: "no such thing",
			stack: error.stack,
		});
	});

	test("has what caused it, as far as five back", () => {
		development();
		let error = new Error("the first");
		for (let i = 0; i < 7; i++) {
			error = new Error(`after ${i}`, { cause: error });
		}

		const { stack } = thrownOf(error)!;
		expect(stack.startsWith(error.stack!)).toBe(true);
		expect(stack.match(/\nCaused by: /g)).toHaveLength(5);
		expect(stack).toContain("\nCaused by: Error: after 5");
		expect(stack).toContain("\nCaused by: Error: after 1");
		expect(stack).not.toContain("after 0");
	});

	test("says a cause that is no error as it is", () => {
		development();
		const { stack } = thrownOf(new Error("x", { cause: "the disk" }))!;
		expect(stack.endsWith("\nCaused by: the disk")).toBe(true);
	});

	test("says what is no error, too", () => {
		development();
		expect(thrownOf("just this")).toEqual({
			message: "Thrown, and no error: just this",
			stack: "",
		});
		expect(thrownOf({ code: 7 })!.message).toBe(
			'Thrown, and no error: {"code":7}',
		);
		const loop: Record<string, unknown> = {};
		loop.self = loop;
		expect(thrownOf(loop)!.message).toBe(
			"Thrown, and no error: [object Object]",
		);
	});

	test("has the name of an error without a message", () => {
		development();
		expect(thrownOf(new RangeError())!.message).toBe("RangeError");
	});
});

describe("a page in development", () => {
	function app(options: Omit<PageOptions<Component>, "renderer">) {
		const reported: unknown[] = [];
		const handle = createFetchHandler(
			(bartok() as any).use(page({ renderer, ...options })).createHandler({
				onUnhandledError: (error: unknown) => void reported.push(error),
			}),
		);

		return {
			reported,
			ask: (path: string) => handle(new Request("http://localhost" + path)),
		};
	}

	const embedded = (document: string): PagePayload =>
		parse(
			/<script id="bartok-pages-data" type="application\/json">(.*?)<\/script>/s.exec(
				document,
			)![1]!,
		) as PagePayload;

	const layout = {
		default: (props: any) => h("div", { id: "layout" }, props.children),
		Boundary: (props: any) =>
			h("p", { id: "boundary" }, Object.keys(props).sort().join(",")),
	};

	test("tells the browser what a load threw, and the boundary nothing", async () => {
		development();
		const { ask, reported } = app({
			pattern: "/broken",
			layouts: [layout],
			page: {
				default: () => h("main", null, "In"),
				serverLoad: () => {
					throw new Error("the load's");
				},
			},
		});

		const response = await ask("/broken");
		expect(response.status).toBe(500);
		const document = await response.text();
		// The page is as it is when the app is built.
		expect(document).toContain('<p id="boundary">data,status</p>');
		const { failure } = embedded(document);
		expect(failure).toEqual({
			level: 1,
			status: 500,
			data: undefined,
			thrown: { message: "the load's", stack: (reported[0] as Error).stack },
		});

		// And where the browser asks for the page's data.
		const data = parse(await (await ask(dataPath("/broken"))).text());
		expect((data as PagePayload).failure!.thrown!.message).toBe("the load's");
	});

	test("tells of nothing that was thrown when it is no development", async () => {
		const { ask } = app({
			pattern: "/broken",
			layouts: [layout],
			page: {
				default: () => h("main", null, "In"),
				serverLoad: () => {
					throw new Error("the load's");
				},
			},
		});

		const document = await (await ask("/broken")).text();
		expect(embedded(document).failure).toEqual({
			level: 1,
			status: 500,
			data: undefined,
		});
		expect(document).not.toContain("the load's");
	});

	test("tells what a hook threw", async () => {
		development();
		const { ask } = app({
			pattern: "/broken",
			layouts: [layout],
			page: { default: () => h("main", null, "In") },
			chain: chain().beforeHandler(() => {
				throw new Error("the hook's");
			}),
		});

		const { failure } = embedded(await (await ask("/broken")).text());
		expect(failure!.level).toBe(0);
		expect(failure!.thrown!.message).toBe("the hook's");
	});

	test("tells what the first render threw, whatever the tries after it throw", async () => {
		development();
		const { ask } = app({
			pattern: "/broken",
			layouts: [
				{
					default: (props: any) => h("div", null, props.children),
				},
			],
			page: {
				default: () => {
					throw new Error("the page's");
				},
				Boundary: () => {
					throw new Error("the boundary's");
				},
			},
		});

		const response = await ask("/broken");
		expect(response.status).toBe(500);
		const { failure } = embedded(await response.text());
		expect(failure!.level).toBe(0);
		expect(failure!.thrown!.message).toBe("the page's");
	});

	test("tells what was thrown while a boundary was rendered for a refusal", async () => {
		development();
		const { ask } = app({
			pattern: "/broken",
			layouts: [layout],
			page: {
				default: () => h("main", null, "In"),
				Boundary: () => {
					throw new Error("the boundary's");
				},
				serverLoad: () => refused(403, "no"),
			},
		});

		const { failure } = embedded(await (await ask("/broken")).text());
		expect(failure).toMatchObject({
			level: 0,
			status: 500,
			thrown: { message: "the boundary's" },
		});
	});
});
