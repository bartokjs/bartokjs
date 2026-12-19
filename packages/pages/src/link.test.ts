import { describe, expect, test } from "vitest";
import {
	follow,
	followed,
	followIn,
	watchLink,
	watchLinks,
	type ClickLike,
} from "./link.ts";
import { stillNavigation, type Navigation } from "./navigation.ts";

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

describe("the links inside an element", () => {
	// The element that listens, with links inside it, and things inside
	// those: each knows the link that it is in.
	function container() {
		const inside = new Set<unknown>();
		const link = (attributes: Record<string, string> = {}, href = "/todo") => {
			const made = anchor(attributes, href);
			inside.add(made);
			return made;
		};
		// Something in a link (the text that was clicked), or the link itself.
		const within = (of: unknown) => ({ closest: () => of });

		const listeners = new Map<string, (event: { target: unknown }) => void>();
		const element = {
			contains: (other: unknown) => inside.has(other),
			addEventListener: (
				type: string,
				listener: (event: { target: unknown }) => void,
			) => void listeners.set(type, listener),
			removeEventListener: (type: string) => void listeners.delete(type),
		};

		return { element, link, within, listeners };
	}

	const going = () => {
		const went: unknown[] = [];
		const navigation: Navigation = {
			...stillNavigation("http://app.test/"),
			navigate: (to, options) => {
				went.push([to, options]);
				return Promise.resolve(true);
			},
		};
		return { went, navigation };
	};

	test("are followed as links of the app, from a click on what is inside one", async () => {
		const { element, link, within } = container();
		const { went, navigation } = going();

		const event = { ...click(element), target: within(link()) };
		// The spread copied the function, which sets the first object's.
		event.preventDefault = () => void (event.defaultPrevented = true);
		expect(await followIn(event, navigation, { scroll: false })).toBe(true);
		expect(event.defaultPrevented).toBe(true);
		expect(went).toEqual([["http://app.test/todo", { scroll: false }]]);
	});

	test("are the browser's by a link's own rules", () => {
		const { element, link, within } = container();
		const { went, navigation } = going();

		const on = (target: unknown, more: Partial<ClickLike> = {}) =>
			followIn({ ...click(element, more), target }, navigation);

		expect(on(within(link({ target: "_blank" })))).toBeUndefined();
		expect(on(within(link({ download: "" })))).toBeUndefined();
		expect(on(within(link({ rel: "external" })))).toBeUndefined();
		expect(on(within(link()), { metaKey: true })).toBeUndefined();
		// A link of the app inside has followed it already.
		expect(on(within(link()), { defaultPrevented: true })).toBeUndefined();
		expect(went).toEqual([]);
	});

	test("are not what a click beside them was on, nor a link around the element", () => {
		const { element, link, within } = container();
		const { went, navigation } = going();

		const on = (target: unknown) =>
			followIn({ ...click(element), target }, navigation);

		// On no link at all.
		expect(on(within(null))).toBeUndefined();
		expect(on(null)).toBeUndefined();
		expect(on({})).toBeUndefined();
		// On a link that the element is inside of.
		expect(on(within(anchor()))).toBeUndefined();
		// The element is itself a link.
		expect(on(within(element))).toBeUndefined();
		expect(link).toBeTypeOf("function");
		expect(went).toEqual([]);
	});

	test("have their pages asked for early when one is pointed at, once for each", () => {
		const { element, link, within, listeners } = container();
		const asked: string[] = [];
		const end = watchLinks(element, "hover", (url) => asked.push(url));
		expect([...listeners.keys()]).toEqual([
			"mouseover",
			"touchstart",
			"focusin",
		]);

		const first = link();
		const second = link({}, "/other");
		const over = listeners.get("mouseover")!;
		over({ target: within(first) });
		// The pointer moves on inside the same link.
		over({ target: within(first) });
		over({ target: within(second) });
		// Off the links, and back onto one.
		over({ target: within(null) });
		over({ target: within(second) });
		expect(asked).toEqual([
			"http://app.test/todo",
			"http://app.test/other",
			"http://app.test/other",
		]);

		end();
		expect(listeners.size).toBe(0);
	});

	test("have them asked for when a click or a touch begins, or never", () => {
		const { element, listeners } = container();
		watchLinks(element, "tap", () => {});
		expect([...listeners.keys()]).toEqual(["mousedown", "touchstart"]);

		const other = container();
		watchLinks(other.element, "never", () => {})();
		expect(other.listeners.size).toBe(0);
	});
});
