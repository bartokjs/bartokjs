import { describe, expect, test } from "vitest";
import type { PagePayload } from "./payload.ts";
import { headOf, plan, thrownAt, type Level } from "./plan.ts";

// Components are whatever a renderer takes: here, names.
const root: Level<string> = { default: "Root", Boundary: "RootBoundary" };
const data: Level<string> = {};
const admin: Level<string> = { default: "Admin", Boundary: "AdminBoundary" };
const page: Level<string> = { default: "Page" };

const payload = (failure?: PagePayload["failure"]): PagePayload => ({
	pages: "test",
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

describe("a part that threw while it was rendered", () => {
	const error = new Error("thrown");
	// The parts of a page after the part at an index threw.
	const after = (
		layouts: Level<string>[],
		of: Level<string> | undefined,
		index: number,
		before = payload(),
	) => {
		const failure = thrownAt(layouts, of, before, index, error);
		return failure && plan(layouts, of, { ...before, failure }, "Plain");
	};
	const boundary = (component: string) => ({
		component,
		props: { status: 500, data: undefined, error },
	});

	test("its level failed: the page's part is the page, and a layout's is the layout", () => {
		expect(thrownAt([root, admin], page, payload(), 2, error)).toEqual({
			level: 2,
			status: 500,
			data: undefined,
			error,
		});
		expect(after([root, admin], page, 2)).toEqual([
			{ component: "Root", props: { a: 1 } },
			{ component: "Admin", props: { a: 1, b: 2 } },
			boundary("AdminBoundary"),
		]);
		expect(after([root, admin], page, 1)).toEqual([
			{ component: "Root", props: { a: 1 } },
			boundary("AdminBoundary"),
		]);
		expect(after([root, admin], page, 0)).toEqual([boundary("RootBoundary")]);
	});

	test("a layout without a component is no part, so the parts after it are of the levels after it", () => {
		expect(
			thrownAt([root, data, admin], page, payload(), 1, error)?.level,
		).toBe(2);
		expect(
			thrownAt([root, data, admin], page, payload(), 2, error)?.level,
		).toBe(3);
	});

	test("a boundary that threw: the next one outward, in the place of the level outside its own", () => {
		// The page's load failed, and the boundary of `admin` stands for it.
		const failed = payload({ level: 2, status: 404, data: undefined });
		expect(plan([root, admin], page, failed, "Plain")[2]!.component).toBe(
			"AdminBoundary",
		);
		expect(after([root, admin], page, 2, failed)).toEqual([
			boundary("RootBoundary"),
		]);

		// A layout before it throws as it does on any page.
		expect(after([root, admin], page, 1, failed)).toEqual([
			{ component: "Root", props: { a: 1 } },
			boundary("AdminBoundary"),
		]);
	});

	test("outside the outermost boundary is the plain one alone, and nothing outside that", () => {
		const first = thrownAt([root], page, payload(), 0, error)!;
		const second = thrownAt([root], page, payload(first), 0, error)!;
		expect(second.level).toBe(-1);
		expect(plan([root], page, payload(second), "Plain")).toEqual([
			boundary("Plain"),
		]);
		expect(headOf([root], page, payload(second), "http://app.test/")).toEqual(
			[],
		);

		expect(thrownAt([root], page, payload(second), 0, error)).toBeUndefined();
		// No boundary of the app's at all: the plain one stood for the page.
		const plain = thrownAt([{ default: "Root" }], page, payload(), 1, error)!;
		expect(
			thrownAt([{ default: "Root" }], page, payload(plain), 1, error),
		).toBeUndefined();
	});

	test("the boundary's head is given what was thrown as the boundary is", () => {
		const said: unknown[] = [];
		const level: Level<string> = {
			...page,
			Boundary: "PageBoundary",
			boundaryHead: (props) => {
				said.push(props);
				return { title: "Broken" };
			},
		};
		const failure = thrownAt([root], level, payload(), 1, error)!;
		expect(headOf([root], level, payload(failure), "http://app.test/")).toEqual(
			[{ title: "Broken" }],
		);
		expect(said).toEqual([{ status: 500, data: undefined, error }]);
	});
});

describe("what the levels of a page say of the head", () => {
	// The browser's has a fragment, which no level is given.
	const URL_OF_PAGE = "https://app.test/admin/7?tab=a#part";
	const outer: Level = { head: { title: "App", description: "An app" } };
	// A level without a component says its own all the same.
	const data: Level = {
		head: (props, { params }) => ({ canonical: `/${params.id}`, props }),
	};
	const admin: Level = {
		Boundary: "AdminBoundary",
		head: { title: "Admin" },
		boundaryHead: (props, { url }) => ({ title: "No", props, at: url.search }),
	};
	const page: Level = {
		default: "Page",
		Boundary: "PageBoundary",
		head: (props, { url }) => ({
			title: url.pathname,
			canonical: url.href,
			props,
		}),
		boundaryHead: { title: "The page failed" },
	};
	const given = (failure?: PagePayload["failure"]): PagePayload => ({
		...payload(failure),
		params: { id: "7" },
		common: { shared: true },
	});

	test("a function is also given the URL that the page was rendered for, which is the page's unless the payload says another", () => {
		const said: Level = {
			default: "Page",
			head: (_props, { url, renderedUrl }) => ({
				title: url.pathname + url.hash + " as " + renderedUrl.href,
			}),
		};

		expect(headOf([], said, given(), URL_OF_PAGE)).toEqual([
			{ title: "/admin/7 as https://app.test/admin/7?tab=a" },
		]);
		expect(
			headOf([], said, { ...given(), rendered: "/404" }, URL_OF_PAGE),
		).toEqual([{ title: "/admin/7 as https://app.test/404" }]);
	});

	test("the head of each level from the outside in, a function with the props of the level's component and where the page is", () => {
		expect(headOf([outer, data, admin], page, given(), URL_OF_PAGE)).toEqual([
			{ title: "App", description: "An app" },
			{ canonical: "/7", props: { shared: true, a: 1, b: 2 } },
			{ title: "Admin" },
			{
				title: "/admin/7",
				canonical: "https://app.test/admin/7?tab=a",
				props: { shared: true, a: 1, b: 2, c: 3, d: 4 },
			},
		]);
	});

	test("where a level failed, those outside it and then what goes with the boundary that is shown", () => {
		// The page failed: its own boundary.
		expect(
			headOf(
				[outer, admin],
				page,
				given({ level: 2, status: 500, data: undefined }),
				URL_OF_PAGE,
			),
		).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Admin" },
			{ title: "The page failed" },
		]);

		// A level without a boundary failed: the nearest one outward, of a
		// layout that is shown itself, and has said its own.
		expect(
			headOf(
				[outer, admin, data],
				page,
				given({ level: 2, status: 403, data: "no" }),
				URL_OF_PAGE,
			),
		).toEqual([
			{ title: "App", description: "An app" },
			{ title: "Admin" },
			{ title: "No", props: { status: 403, data: "no" }, at: "?tab=a" },
		]);

		// That layout failed: its boundary is in its place, and so is what
		// goes with it.
		expect(
			headOf(
				[outer, admin, data],
				page,
				given({ level: 1, status: 401, data: undefined }),
				URL_OF_PAGE,
			),
		).toEqual([
			{ title: "App", description: "An app" },
			{ title: "No", props: { status: 401, data: undefined }, at: "?tab=a" },
		]);
	});

	test("the renderer's boundary has none, and a function that says nothing says nothing", () => {
		expect(
			headOf(
				[outer, { head: () => undefined as never }],
				undefined,
				given({ level: 1, status: 500, data: undefined }),
				URL_OF_PAGE,
			),
		).toEqual([{ title: "App", description: "An app" }]);
		expect(headOf([], { default: "Page" }, given(), URL_OF_PAGE)).toEqual([]);
	});
});
