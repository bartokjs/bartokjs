import { describe, expect, test } from "vitest";
import type { PagePayload } from "./payload.ts";
import { plan, type Level } from "./plan.ts";

// Components are whatever a renderer takes: here, names.
const root: Level<string> = { default: "Root", Boundary: "RootBoundary" };
const data: Level<string> = {};
const admin: Level<string> = { default: "Admin", Boundary: "AdminBoundary" };
const page: Level<string> = { default: "Page" };

const payload = (failure?: PagePayload["failure"]): PagePayload => ({
	rakkas: "test",
	route: 0,
	params: {},
	data: [{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }],
	common: {},
	...(failure ? { failure } : {}),
});

describe("a page as parts", () => {
	test("the layouts from the outside in and then the page, each with its data and that of the levels outside it", () => {
		expect(plan([root, admin], page, payload(), "Plain")).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "Admin", props: { a: 1, b: 2 } },
			{ component: "Page", props: { a: 1, b: 2, c: 3 } },
		]);
	});

	test("a layout without a component is no part, and its data is still the inner levels'", () => {
		expect(plan([root, data, admin], page, payload(), "Plain")).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "Admin", props: { a: 1, b: 2, c: 3 } },
			{ component: "Page", props: { a: 1, b: 2, c: 3, d: 4 } },
		]);
	});

	test("where a level failed, its own boundary is in its place, inside the layouts outside it", () => {
		const failure = { level: 1, status: 401, data: { reason: "login" } };
		expect(plan([root, admin], page, payload(failure), "Plain")).toEqual([
			{ component: "Root", props: { a: 1 } },
			{
				component: "AdminBoundary",
				props: { status: 401, data: { reason: "login" } },
			},
		]);
	});

	test("a level without a boundary has the nearest one outside it, which stands for its own level too", () => {
		const failure = { level: 2, status: 500, data: undefined };
		expect(plan([root, admin], page, payload(failure), "Plain")).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "Admin", props: { a: 1, b: 2 } },
			{ component: "AdminBoundary", props: { status: 500, data: undefined } },
		]);

		// The outermost level's boundary is inside nothing.
		expect(
			plan([root, data], page, payload({ ...failure, level: 1 }), "Plain"),
		).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "RootBoundary", props: { status: 500, data: undefined } },
		]);
		expect(
			plan([root], page, payload({ ...failure, level: 0 }), "Plain"),
		).toEqual([
			{ component: "RootBoundary", props: { status: 500, data: undefined } },
		]);
	});

	test("without a boundary of the app's it is the renderer's, and the page need not be there", () => {
		const failure = { level: 1, status: 404, data: undefined };
		expect(
			plan([{ default: "Root" }, data], undefined, payload(failure), "Plain"),
		).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "Plain", props: { status: 404, data: undefined } },
		]);
	});
});
