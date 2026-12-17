import { h } from "preact";
import renderToString from "preact-render-to-string";
import { describe, expect, test } from "vitest";
import { follow, followed, watchLink, type ClickLike } from "./link.ts";
import { stillNavigation, type Navigation } from "./navigation.ts";
import { withNavigation } from "./preact/context.ts";
import { Link } from "./preact/link.tsx";

// An `<a>`, as far as a click's rules read one.
function anchor(attributes: Record<string, string> = {}, href = "/todo") {
	const all: Record<string, string> = { href, ...attributes };
	return {
		href: new URL(href, "http://app.test/dir/page").href,
		target: all.target ?? "",
		baseURI: "http://app.test/dir/page",
		hasAttribute: (name: string) => name in all,
		relList: {
			contains: (token: string) => (all.rel ?? "").split(" ").includes(token),
		},
	};
}

function click(target: unknown, more: Partial<ClickLike> = {}) {
	const event = {
		currentTarget: target,
		defaultPrevented: false,
		button: 0,
		shiftKey: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		preventDefault() {
			event.defaultPrevented = true;
		},
		...more,
	};
	return event;
}

describe("a click on a link", () => {
	test("is the app's to follow when it is a plain one", () => {
		expect(followed(click(anchor()))).toBe("http://app.test/todo");
		expect(followed(click(anchor({ target: "_self" })))).toBe(
			"http://app.test/todo",
		);
		expect(followed(click(anchor({}, "other?x=1#part")))).toBe(
			"http://app.test/dir/other?x=1#part",
		);
	});

	test("is the browser's when it asks for more: a key, another button, a target, a download, an external link", () => {
		for (const more of [
			{ shiftKey: true },
			{ altKey: true },
			{ ctrlKey: true },
			{ metaKey: true },
			{ button: 1 },
			{ defaultPrevented: true },
		]) {
			expect(followed(click(anchor(), more))).toBeUndefined();
		}

		const kept: Record<string, string>[] = [
			{ target: "_blank" },
			{ target: "frame" },
			{ download: "" },
			{ rel: "nofollow external" },
		];
		for (const attributes of kept) {
			expect(followed(click(anchor(attributes)))).toBeUndefined();
		}
	});

	test("is nobody's when the element is no link", () => {
		expect(followed(click(null))).toBeUndefined();
		expect(followed(click({}))).toBeUndefined();
		// An `<a>` without an `href`.
		const bare = { ...anchor(), hasAttribute: () => false };
		expect(followed(click(bare))).toBeUndefined();
	});

	test("on a link of SVG is followed from what was written, against the document's base", () => {
		const svg = {
			href: { baseVal: "../up" },
			target: { baseVal: "" },
			baseURI: "http://app.test/dir/page",
			hasAttribute: (name: string) => name === "href",
		};
		expect(followed(click(svg))).toBe("http://app.test/up");
		expect(
			followed(click({ ...svg, target: { baseVal: "_blank" } })),
		).toBeUndefined();
	});

	test("that is followed is kept from the browser, and one that is not is left to it", async () => {
		const went: unknown[] = [];
		const navigation: Navigation = {
			...stillNavigation("http://app.test/"),
			navigate: (to, options) => {
				went.push([to, options]);
				return Promise.resolve(true);
			},
		};

		const plain = click(anchor());
		expect(await follow(plain, navigation, { replace: true })).toBe(true);
		expect(plain.defaultPrevented).toBe(true);
		expect(went).toEqual([["http://app.test/todo", { replace: true }]]);

		const held = click(anchor(), { metaKey: true });
		expect(follow(held, navigation)).toBeUndefined();
		expect(held.defaultPrevented).toBe(false);
		expect(went).toHaveLength(1);
	});
});

describe("when a link's page is asked for early", () => {
	function element() {
		const listeners = new Map<string, () => void>();
		return {
			listeners,
			addEventListener: (type: string, listener: () => void) =>
				void listeners.set(type, listener),
			removeEventListener: (type: string) => void listeners.delete(type),
		};
	}

	test("at once, or never", () => {
		let ran = 0;
		const link = element();
		watchLink(link, "eager", () => ran++)();
		expect(ran).toBe(1);
		watchLink(link, "never", () => ran++)();
		expect(ran).toBe(1);
		expect(link.listeners.size).toBe(0);
	});

	test("when it is pointed at, touched or focused, until the watching ends", () => {
		let ran = 0;
		const link = element();
		const end = watchLink(link, "hover", () => ran++);
		expect([...link.listeners.keys()]).toEqual([
			"mouseenter",
			"touchstart",
			"focus",
		]);

		link.listeners.get("mouseenter")!();
		link.listeners.get("focus")!();
		expect(ran).toBe(2);

		end();
		expect(link.listeners.size).toBe(0);
	});

	test("when a click or a touch begins", () => {
		const link = element();
		watchLink(link, "tap", () => {});
		expect([...link.listeners.keys()]).toEqual(["mousedown", "touchstart"]);
	});

	test("when the browser has nothing to do is as pointing, where the browser cannot say so", () => {
		// Node cannot.
		expect(typeof requestIdleCallback).toBe("undefined");
		const link = element();
		watchLink(link, "idle", () => {});
		expect(link.listeners.has("mouseenter")).toBe(true);
	});
});

describe("Preact's Link", () => {
	const render = (navigation: Navigation, props: object) =>
		renderToString(withNavigation(navigation, h(Link, props)));

	test("is an `<a>` with what it was given, and says when it leads to the page that is shown", () => {
		const at = stillNavigation("http://app.test/todo?done=1#top");

		expect(render(at, { href: "/", class: "home", children: "Home" })).toBe(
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
			`<a data-pending href="/todo"></a>`,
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
		expect(() => renderToString(h(Link, { href: "/" }))).toThrow(
			"There is no navigation here: not inside a page",
		);
	});
});
