// The navigation against a browser of the tests' own: a history, a
// storage, a place that is scrolled to. The client is the real one, with
// routes written by hand and a server that is a function.
import { stringify } from "devalue";
import { describe, expect, test } from "vitest";
import { createClient, type ClientRoute, type Find } from "./client.ts";
import {
	createNavigation,
	locationOf,
	stillNavigation,
	type Host,
	type Scroll,
} from "./navigation.ts";
import type { TrailingSlash } from "./payload.ts";

const ORIGIN = "http://app.test";

// A browser, as far as the navigation knows one.
function browser(start = "/a", storage = new Map<string, string>()) {
	const entries: { state: unknown; url: string }[] = [
		{ state: null, url: ORIGIN + start },
	];
	let at = 0;
	const pops: (() => void)[] = [];
	const leaves: (() => void)[] = [];
	const loads: [url: string, replace: boolean][] = [];
	const bases: string[] = [];
	const scrolls: [scroll: Scroll | undefined, fragment: string][] = [];
	const confirms: boolean[] = [];
	// Where the page is scrolled to, which a test sets, and how often the
	// focus was moved.
	const seen: { position: Scroll; focused: number; announced: number } = {
		position: { x: 0, y: 0 },
		focused: 0,
		announced: 0,
	};

	const host: Host = {
		url: () => entries[at]!.url,
		state: () => entries[at]!.state,
		push(state, url) {
			entries.splice(at + 1, Infinity, { state, url });
			at++;
		},
		replace(state, url) {
			entries[at] = { state, url };
		},
		// As a browser does it: a moment later.
		go: (delta) =>
			void queueMicrotask(() => {
				at += delta;
				for (const listener of pops) listener();
			}),
		confirmLeave: (on) => void confirms.push(on),
		onPop: (listener) => void pops.push(listener),
		onLeave: (listener) => void leaves.push(listener),
		load: (url, replace) => void loads.push([url, replace]),
		storage: {
			get: (key) => storage.get(key),
			set: (key, value) => void storage.set(key, value),
		},
		scroll: () => ({ ...seen.position }),
		scrollTo: (scroll, fragment) => void scrolls.push([scroll, fragment]),
		base: (url) => void bases.push(url),
		focus: () => void seen.focused++,
		announce: () => void seen.announced++,
	};

	return Object.assign(seen, {
		entries,
		storage,
		loads,
		bases,
		scrolls,
		confirms,
		host,
		// What the user does with the buttons of the browser.
		go(delta: number) {
			at += delta;
			for (const listener of pops) listener();
		},
		// What a link to a fragment does when nobody stops it.
		fragment(url: string) {
			entries.splice(at + 1, Infinity, { state: null, url: ORIGIN + url });
			at++;
			for (const listener of pops) listener();
		},
		leave() {
			for (const listener of leaves) listener();
		},
		at: () => at,
	});
}

// Pages `/a`, `/b` (which need nothing of the server) and `/data/…` (which
// do), and a server whose answers a test can hold back.
function app(
	start = "/a",
	storage?: Map<string, string>,
	trailingSlash?: TrailingSlash,
) {
	const routes: ClientRoute[] = [
		{ layouts: [], page: () => Promise.resolve({ default: "A" }), data: false },
		{ layouts: [], page: () => Promise.resolve({ default: "B" }), data: false },
		{
			layouts: [],
			page: () => Promise.resolve({ default: "Data" }),
			data: true,
		},
	];
	const find: Find = (_method, given) => {
		const path = given.replace(/\/+$/, "") || "/";
		const place =
			path === "/a"
				? 0
				: path === "/b"
					? 1
					: path.startsWith("/data/")
						? 2
						: -1;
		return place < 0
			? { found: false }
			: { found: true, data: place, params: {} };
	};

	const asked: string[] = [];
	const gates = new Map<string, () => void>();
	let time = 0;

	const fake = browser(start, storage);
	const client = createClient({
		routes,
		find,
		origin: ORIGIN,
		buildId: "test",
		...(trailingSlash && { trailingSlash }),
		reload: () => {},
		now: () => time,
		async fetch(url) {
			asked.push(url);
			if (url.includes("slow")) {
				await new Promise<void>((resolve) => gates.set(url, resolve));
			}

			const body = url.includes("moved")
				? stringify({
						pages: "test",
						redirect: url.includes("slash") ? "/b/" : "/b",
						status: 302,
					})
				: url.includes("broken")
					? "<html>"
					: stringify({
							pages: "test",
							route: 2,
							params: {},
							data: [{ from: url }],
							common: {},
						});
			return new Response(body);
		},
	});

	let ids = 0;
	const navigation = createNavigation({
		client,
		host: fake.host,
		id: () => `e${ids++}`,
	});

	// What a renderer does: what is shown is on the screen a moment later.
	const shown: string[] = [];
	// What `committed()` returned, call by call.
	const finished: boolean[] = [];
	client.subscribe((page) => {
		shown.push(page.url);
		queueMicrotask(() => finished.push(navigation.committed(page)));
	});

	// The browser itself, with the rest beside it: a test sets its position
	// and reads its count of focuses on this one object.
	return Object.assign(fake, {
		client,
		navigation,
		asked,
		shown,
		finished,
		release: (path: string) => gates.get(path)!(),
		pass: (milliseconds: number) => void (time += milliseconds),
		// The page that the server rendered is on the screen.
		hydrated() {
			finished.push(navigation.committed({} as never));
		},
	});
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("at the start", () => {
	test("the entry of the document is given a name, and the base is the address", () => {
		const { entries, bases, navigation, storage } = app();
		expect(entries).toEqual([
			{ state: { bartokPages: "e0" }, url: ORIGIN + "/a" },
		]);
		expect(bases).toEqual([ORIGIN + "/a"]);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/a",
			pending: undefined,
		});
		expect(JSON.parse(storage.get("bartok-pages:nav:e0")!)).toEqual({
			index: 0,
		});
	});

	test("a document that is new is left where the browser put it", () => {
		const { hydrated, scrolls } = app("/a#part");
		hydrated();
		expect(scrolls).toEqual([]);
	});

	test("a document that was loaded again is scrolled to where it was when it was left", () => {
		const before = app();
		before.position = { x: 0, y: 700, elements: { list: [0, 40] } };
		before.leave();

		// The same tab: the entry's state and the storage are still there.
		const again = browser("/a", before.storage);
		again.entries[0]!.state = before.entries[0]!.state;
		const client = createClient({
			routes: [],
			find: () => ({ found: false }),
			origin: ORIGIN,
			reload: () => {},
		});
		const navigation = createNavigation({ client, host: again.host });

		// The entry keeps its name.
		expect(again.entries[0]!.state).toEqual({ bartokPages: "e0" });
		expect(again.scrolls).toEqual([]);
		navigation.committed({} as never);
		expect(again.scrolls).toEqual([
			[{ x: 0, y: 700, elements: { list: [0, 40] } }, ""],
		]);
	});
});

describe("going to a page of the app", () => {
	test("the address changes at once, and the rest when the page is on the screen", async () => {
		const rest = app();
		const { navigation, entries, bases, scrolls, shown, hydrated } = rest;
		hydrated();
		const heard: object[] = [];
		navigation.subscribe(() => heard.push(navigation.location()));

		const done = navigation["~navigate"]("/data/slow");

		expect(entries.map((entry) => entry.url)).toEqual([
			ORIGIN + "/a",
			ORIGIN + "/data/slow",
		]);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/a",
			pending: ORIGIN + "/data/slow",
		});
		// What is relative on the page that is shown still goes from there.
		expect(bases).toEqual([ORIGIN + "/a"]);
		expect(shown).toEqual([]);

		await settled();
		rest.release("/_app/data/data/slow/data.json");
		expect(await done).toBe(true);

		expect(shown).toEqual([ORIGIN + "/data/slow"]);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/data/slow",
			pending: undefined,
		});
		expect(bases).toEqual([ORIGIN + "/a", ORIGIN + "/data/slow"]);
		// A page that was nowhere yet starts at its top, with the focus where
		// a new document has it.
		expect(scrolls).toEqual([[undefined, ""]]);
		expect(rest.focused).toBe(1);
		// And it is said to who does not see it.
		expect(rest.announced).toBe(1);
		expect(heard).toEqual([
			{ current: ORIGIN + "/a", pending: ORIGIN + "/data/slow" },
			{ current: ORIGIN + "/data/slow", pending: undefined },
		]);
	});

	test("`committed()` returns whether a navigation finished with the call: for the document's page and for a page that was gone to, and not for a page that is shown again", async () => {
		const { navigation, client, finished, hydrated } = app();
		hydrated();
		expect(await navigation["~navigate"]("/data/one")).toBe(true);
		expect(finished).toEqual([true, true]);

		await client.refetch();
		await settled();
		expect(finished).toEqual([true, true, false]);
	});

	test("a relative URL is from the page that is shown, also while another is on its way", async () => {
		const { navigation, entries, release, hydrated } = app("/data/one");
		hydrated();

		const first = navigation["~navigate"]("/data/deep/slow");
		const second = navigation["~navigate"]("two");
		expect(entries.at(-1)!.url).toBe(ORIGIN + "/data/two");

		expect(await second).toBe(true);
		await settled();
		release("/_app/data/data/deep/slow/data.json");
		expect(await first).toBe(false);
	});

	test("the page that is asked for last is the one that is shown", async () => {
		const { navigation, shown, release, hydrated } = app();
		hydrated();

		const slow = navigation["~navigate"]("/data/slow");
		const quick = navigation["~navigate"]("/b");

		expect(await slow).toBe(false);
		expect(await quick).toBe(true);
		await settled();
		release("/_app/data/data/slow/data.json");
		await settled();

		expect(shown).toEqual([ORIGIN + "/b"]);
		expect(navigation.location().current).toBe(ORIGIN + "/b");
	});

	test("`navigate()` returns nothing for an app to wait for, and the page is shown", async () => {
		const { navigation, shown, hydrated } = app();
		hydrated();
		expect(navigation.navigate("/b")).toBeUndefined();
		expect(navigation.location().pending).toBe(ORIGIN + "/b");

		await settled();
		expect(shown).toEqual([ORIGIN + "/b"]);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/b",
			pending: undefined,
		});
	});

	test("in the place of the entry, when asked to", async () => {
		const { navigation, entries, hydrated } = app();
		hydrated();
		expect(await navigation["~navigate"]("/b", { replace: true })).toBe(true);
		expect(entries.map((entry) => entry.url)).toEqual([ORIGIN + "/b"]);
	});

	test("where the address is already: the page is asked for again, and there is no second entry", async () => {
		const { navigation, entries, asked, hydrated } = app("/data/x");
		hydrated();
		expect(await navigation["~navigate"]("/data/x")).toBe(true);
		expect(entries).toHaveLength(1);
		expect(asked).toEqual(["/_app/data/data/x/data.json"]);
	});

	test("a redirect of the server: the entry is of the page that it led to", async () => {
		const { navigation, entries, hydrated } = app();
		hydrated();
		expect(await navigation["~navigate"]("/data/moved")).toBe(true);
		expect(entries.map((entry) => entry.url)).toEqual([
			ORIGIN + "/a",
			ORIGIN + "/b",
		]);
		expect(navigation.location().current).toBe(ORIGIN + "/b");
	});
});

describe("what is not a page of the app", () => {
	test("is loaded in full, as a new entry: another origin, a path without a page", async () => {
		const { navigation, entries, loads, hydrated } = app();
		hydrated();

		expect(await navigation["~navigate"]("https://elsewhere.test/x")).toBe(
			false,
		);
		expect(await navigation["~navigate"]("/api/thing")).toBe(false);

		expect(loads).toEqual([
			["https://elsewhere.test/x", false],
			[ORIGIN + "/api/thing", false],
		]);
		expect(entries).toHaveLength(1);
		expect(navigation.location().pending).toBeUndefined();
	});

	test("is loaded in the place of its entry when that is found out late", async () => {
		const { navigation, entries, loads, shown, hydrated } = app();
		hydrated();

		expect(await navigation["~navigate"]("/data/broken")).toBe(false);
		expect(loads).toEqual([[ORIGIN + "/data/broken", true]]);
		expect(entries).toHaveLength(2);
		expect(shown).toEqual([]);
	});
});

describe("back and forward", () => {
	test("the page of the entry is put together again, and is scrolled to where it was left", async () => {
		const rest = app();
		const { navigation, hydrated } = rest;
		hydrated();

		rest.position = { x: 0, y: 300 };
		await navigation["~navigate"]("/b");
		rest.position = { x: 0, y: 50 };

		rest.go(-1);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/b",
			pending: ORIGIN + "/a",
		});
		await settled();

		expect(navigation.location().current).toBe(ORIGIN + "/a");
		expect(rest.bases.at(-1)).toBe(ORIGIN + "/a");
		expect(rest.scrolls.at(-1)).toEqual([{ x: 0, y: 300 }, ""]);

		rest.go(1);
		await settled();
		expect(navigation.location().current).toBe(ORIGIN + "/b");
		expect(rest.scrolls.at(-1)).toEqual([{ x: 0, y: 50 }, ""]);
	});

	test("back to the page that is shown, before another one came: nothing is asked for", async () => {
		const rest = app();
		const { navigation, shown, release, hydrated } = rest;
		hydrated();

		const slow = navigation["~navigate"]("/data/slow");
		rest.go(-1);

		expect(await slow).toBe(false);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/a",
			pending: undefined,
		});
		await settled();
		release("/_app/data/data/slow/data.json");
		await settled();
		expect(shown).toEqual([]);
	});
});

describe("a fragment", () => {
	test("of the page that is shown is gone to without asking for anything", async () => {
		const rest = app("/data/x");
		const { navigation, entries, asked, scrolls, shown, hydrated } = rest;
		hydrated();

		expect(await navigation["~navigate"]("#part")).toBe(true);
		expect(entries.at(-1)!.url).toBe(ORIGIN + "/data/x#part");
		expect(navigation.location().current).toBe(ORIGIN + "/data/x#part");
		expect(scrolls).toEqual([[undefined, "#part"]]);
		// The browser has its own idea of where the focus is after that.
		expect(rest.focused).toBe(0);
		expect(rest.announced).toBe(0);
		expect(asked).toEqual([]);
		expect(shown).toEqual([]);
	});

	test("that the browser went to by itself is an entry like any other afterwards", async () => {
		const rest = app("/data/x");
		const { navigation, entries, asked, hydrated } = rest;
		hydrated();

		rest.position = { x: 0, y: 10 };
		rest.fragment("/data/x#part");
		expect(entries.at(-1)!.state).toEqual({ bartokPages: "e1" });
		expect(navigation.location().current).toBe(ORIGIN + "/data/x#part");

		rest.go(-1);
		expect(navigation.location().current).toBe(ORIGIN + "/data/x");
		expect(rest.scrolls.at(-1)).toEqual([{ x: 0, y: 10 }, ""]);
		expect(asked).toEqual([]);
	});

	test("of another page is scrolled to when the page is there", async () => {
		const { navigation, scrolls, hydrated } = app();
		hydrated();
		expect(await navigation["~navigate"]("/b#part")).toBe(true);
		expect(scrolls).toEqual([[undefined, "#part"]]);
	});
});

describe("a navigation that leaves the scroll alone", () => {
	test("does, and so does going back and forth between the two", async () => {
		const rest = app("/data/x");
		const { navigation, scrolls, hydrated } = rest;
		hydrated();

		expect(
			await navigation["~navigate"]("/data/x?tab=2", { scroll: false }),
		).toBe(true);
		expect(scrolls).toEqual([]);
		expect(rest.focused).toBe(0);
		expect(rest.announced).toBe(0);

		rest.go(-1);
		await settled();
		rest.go(1);
		await settled();
		expect(scrolls).toEqual([]);

		// And a page outside the two is a page like any other.
		expect(await navigation["~navigate"]("/b")).toBe(true);
		expect(scrolls).toEqual([[undefined, ""]]);
		rest.position = { x: 0, y: 9 };
		rest.go(-1);
		await settled();
		expect(scrolls).toHaveLength(2);
	});
});

describe("asking early", () => {
	test("with the data: the navigation that follows asks for nothing", async () => {
		const { navigation, asked, hydrated } = app();
		hydrated();

		navigation.prefetch("/data/x", true);
		navigation.prefetch("/data/x", true);
		await settled();
		expect(asked).toEqual(["/_app/data/data/x/data.json"]);

		expect(await navigation["~navigate"]("/data/x")).toBe(true);
		expect(asked).toHaveLength(1);

		// Once: the next one asks.
		await navigation["~navigate"]("/a");
		await navigation["~navigate"]("/data/x");
		expect(asked).toHaveLength(2);
	});

	test("what was asked for too long ago is asked for again", async () => {
		const { navigation, asked, pass, hydrated } = app();
		hydrated();

		navigation.prefetch("/data/x", true);
		await settled();
		pass(10_001);
		await navigation["~navigate"]("/data/x");
		expect(asked).toHaveLength(2);
	});

	test("without the data, or for what is no page: nothing is asked of the server, and nothing is loaded", async () => {
		const { navigation, asked, loads, hydrated } = app();
		hydrated();

		navigation.prefetch("/data/x");
		navigation.prefetch("/api/thing", true);
		navigation.prefetch("https://elsewhere.test/", true);
		navigation.prefetch("/data/broken", true);
		await settled();

		expect(asked).toEqual(["/_app/data/data/broken/data.json"]);
		expect(loads).toEqual([]);
	});
});

describe("a page that holds navigations back", () => {
	test("is told when one comes, and nothing happens until it lets go", async () => {
		const { navigation, entries, confirms, hydrated } = app();
		hydrated();

		const held: (() => void)[] = [];
		navigation.block((leave) => held.push(leave));
		// The browser asks too, for what it does itself.
		expect(confirms).toEqual([true]);

		expect(await navigation["~navigate"]("/b")).toBe(false);
		expect(held).toHaveLength(1);
		expect(entries).toHaveLength(1);
		expect(navigation.location().pending).toBeUndefined();

		// Staying is doing nothing. The next one is held again.
		expect(await navigation["~navigate"]("/b")).toBe(false);
		expect(held).toHaveLength(2);

		held[1]!();
		await settled();
		expect(navigation.location().current).toBe(ORIGIN + "/b");
		// Letting go was the end of it.
		expect(confirms).toEqual([true, false]);
		expect(await navigation["~navigate"]("/a")).toBe(true);
		expect(held).toHaveLength(2);
	});

	test("until it no longer wants to", async () => {
		const { navigation, confirms, hydrated } = app();
		hydrated();

		let held = 0;
		const end = navigation.block(() => held++);
		end();
		end();
		expect(confirms).toEqual([true, false]);
		expect(await navigation["~navigate"]("/b")).toBe(true);
		expect(held).toBe(0);
	});

	test("also what is loaded in full, and each of several is asked", async () => {
		const { navigation, loads, confirms, hydrated } = app();
		hydrated();

		const asked: string[] = [];
		let leave!: () => void;
		const ask = (name: string) => (go: () => void) => {
			asked.push(name);
			leave = go;
		};
		navigation.block(ask("first"));
		navigation.block(ask("second"));

		expect(await navigation["~navigate"]("https://elsewhere.test/")).toBe(
			false,
		);
		expect(loads).toEqual([]);
		leave();
		expect(asked).toEqual(["first", "second"]);
		expect(loads).toEqual([]);
		leave();
		expect(loads).toEqual([["https://elsewhere.test/", false]]);
		expect(confirms).toEqual([true, true, true, false]);
	});

	test("back and forward: the address is put back where it was, and goes the same way again when the page is left after all", async () => {
		const rest = app();
		const { navigation, shown, hydrated } = rest;
		hydrated();
		await navigation["~navigate"]("/b");
		await navigation["~navigate"]("/data/x");
		expect(rest.at()).toBe(2);

		let leave: (() => void) | undefined;
		navigation.block((go) => (leave = go));

		rest.go(-2);
		expect(leave).toBeDefined();
		// The browser is there already, and is sent back.
		expect(rest.at()).toBe(0);
		await settled();
		expect(rest.at()).toBe(2);
		expect(navigation.location()).toEqual({
			current: ORIGIN + "/data/x",
			pending: undefined,
		});
		expect(shown).toHaveLength(2);

		leave!();
		await settled();
		expect(rest.at()).toBe(0);
		expect(navigation.location().current).toBe(ORIGIN + "/a");
	});

	test("another place on the same page is not held", async () => {
		const rest = app("/data/x");
		const { navigation, hydrated } = rest;
		hydrated();

		let held = 0;
		navigation.block(() => held++);

		expect(await navigation["~navigate"]("#part")).toBe(true);
		rest.go(-1);
		expect(navigation.location().current).toBe(ORIGIN + "/data/x");
		rest.fragment("/data/x#other");
		expect(navigation.location().current).toBe(ORIGIN + "/data/x#other");
		expect(held).toBe(0);
	});
});

describe("where a component of a page is", () => {
	const shown = { current: ORIGIN + "/a?x=1#part", pending: ORIGIN + "/b" };

	test("at its own page's URL, which the navigation does not show yet or no more", () => {
		// A page that is leaving, or one that another has overtaken: what is
		// on its way is still on its way.
		expect(locationOf(shown, ORIGIN + "/c")).toEqual({
			current: ORIGIN + "/c",
			pending: ORIGIN + "/b",
		});
		// The query is the page's too.
		expect(locationOf(shown, ORIGIN + "/a?x=2").current).toBe(
			ORIGIN + "/a?x=2",
		);
	});

	test("the page that is on its way is not on its way to itself", () => {
		expect(locationOf(shown, ORIGIN + "/b")).toEqual({
			current: ORIGIN + "/b",
			pending: undefined,
		});
		expect(locationOf(shown, ORIGIN + "/b#there")).toEqual({
			current: ORIGIN + "/b#there",
			pending: undefined,
		});
	});

	test("at the navigation's where that is its page: the fragment is as it is now", () => {
		expect(locationOf(shown, ORIGIN + "/a?x=1")).toBe(shown);
		expect(locationOf(shown, ORIGIN + "/a?x=1#old")).toBe(shown);
	});

	test("at the navigation's where no page is said: on the server", () => {
		expect(locationOf(shown, undefined)).toBe(shown);
	});
});

describe("on the server", () => {
	test("the navigation says where the page is, and goes nowhere", async () => {
		const still = stillNavigation(ORIGIN + "/a?x=1");
		expect(still.location()).toEqual({
			current: ORIGIN + "/a?x=1",
			pending: undefined,
		});
		expect(still.navigate("/b")).toBeUndefined();
		still.prefetch("/b", true);
		still.block(() => {})();
		still.subscribe(() => {})();
	});
});

describe("a slash at the end of a page's path", () => {
	test("is not in the address, at any time, nor in what is on its way", async () => {
		const { navigation, entries, hydrated } = app("/a", undefined, "redirect");
		hydrated();
		const going = navigation["~navigate"]("/data/slow/?x=1#part");
		const to = ORIGIN + "/data/slow?x=1#part";
		expect(entries.map(({ url }) => url)).toEqual([ORIGIN + "/a", to]);
		expect(navigation.location().pending).toBe(to);
		void navigation["~navigate"]("/b/");
		expect(await going).toBe(false);
		await settled();
		expect(navigation.location().current).toBe(ORIGIN + "/b");
	});

	test("makes no second entry for the page that is shown", async () => {
		const { navigation, entries, hydrated } = app("/a", undefined, "redirect");
		hydrated();
		expect(await navigation["~navigate"]("/a/")).toBe(true);
		expect(entries.map(({ url }) => url)).toEqual([ORIGIN + "/a"]);
	});

	test("is not there after a redirect to it", async () => {
		const { navigation, entries, hydrated } = app("/a", undefined, "redirect");
		hydrated();
		await navigation["~navigate"]("/data/moved-slash");
		expect(entries.at(-1)!.url).toBe(ORIGIN + "/b");
	});

	test("stays without the option", async () => {
		const { navigation, entries, hydrated } = app();
		hydrated();
		await navigation["~navigate"]("/b/");
		expect(entries.at(-1)!.url).toBe(ORIGIN + "/b/");
	});
});
