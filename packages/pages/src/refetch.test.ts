// When a page's data is asked for again, and what is said of it: with a
// client and a browser of the test's own.
import { describe, expect, test } from "vitest";
import type { Client, Refetched, Shown } from "./client.ts";
import {
	createRefetch,
	stillRefetch,
	type RefetchError,
	type RefetchState,
} from "./refetch.ts";

// A browser whose time is the test's, and a client whose answers are.
function setup() {
	let now = 0;
	let visible = true;
	const timers: { at: number; run: () => void }[] = [];
	const focus: (() => void)[] = [];
	const online: (() => void)[] = [];
	const shows = new Set<(shown: Shown, again: boolean) => void>();
	// What each request that is on its way is answered with, when it is.
	const asked: ((result: Refetched | undefined) => void)[] = [];
	// Whether each was told that the page stays, and where the browser was
	// sent.
	const stays: boolean[] = [];
	const went: string[] = [];
	// What going somewhere does: shows another page, unless a test has it
	// held back. The navigation is then over, unless a test has the page
	// kept from the screen (`kept`), as React keeps it while a transition of
	// the app's waits.
	const going = { held: false, kept: false };

	const client = {
		subscribe(listener: (shown: Shown, again: boolean) => void) {
			shows.add(listener);
			return () => void shows.delete(listener);
		},
		refetch: (stay = false) => {
			stays.push(stay);
			return new Promise<Refetched | undefined>(
				(resolve) => void asked.push(resolve),
			);
		},
	} as Client;

	const refetch = createRefetch({
		client,
		go(url) {
			went.push(url);
			if (!going.held)
				for (const listener of shows) listener({} as Shown, false);
			return going.kept ? new Promise(() => {}) : Promise.resolve();
		},
		host: {
			now: () => now,
			visible: () => visible,
			onFocus: (listener) => void focus.push(listener),
			onOnline: (listener) => void online.push(listener),
			timer(run, ms) {
				const timer = { at: now + ms, run };
				timers.push(timer);
				return () => void timers.splice(timers.indexOf(timer), 1);
			},
		},
	});

	const states: RefetchState[] = [];
	refetch.subscribe(() => void states.push(refetch.state()));

	return {
		refetch,
		asked,
		stays,
		went,
		going,
		states,
		// Lets time pass, with the timers that are due on the way.
		pass(ms: number) {
			const until = now + ms;
			for (;;) {
				const next = timers
					.filter((timer) => timer.at <= until)
					.sort((a, b) => a.at - b.at)[0];
				if (!next) break;
				now = next.at;
				timers.splice(timers.indexOf(next), 1);
				next.run();
			}

			now = until;
		},
		// Answers the request that is on its way, and waits for what is
		// made of the answer.
		async answer(result: Refetched | undefined = { ok: true }) {
			asked.shift()!(result);
			await new Promise((resolve) => setTimeout(resolve));
		},
		look(seen = true) {
			visible = seen;
			if (seen) for (const listener of focus) listener();
		},
		reconnect() {
			for (const listener of online) listener();
		},
		// Another page is shown, or the same with other data.
		show(again = false) {
			for (const listener of shows) listener({} as Shown, again);
		},
	};
}

const IDLE = { refetching: false, error: undefined };

describe("asking when told", () => {
	test("says that it is asking, and nothing once data came", async () => {
		const { refetch, asked, states, answer } = setup();
		expect(refetch.state()).toEqual(IDLE);

		const done = refetch.refetch();
		expect(asked).toHaveLength(1);
		expect(refetch.state()).toEqual({ refetching: true, error: undefined });

		await answer();
		expect(await done).toBeUndefined();
		expect(states).toEqual([{ refetching: true, error: undefined }, IDLE]);
	});

	test("says what came where it was not data, until data comes, for a page that stays", async () => {
		const { refetch, states, stays, went, answer } = setup();
		refetch.watch({ stay: true });

		const refused = refetch.refetch();
		await answer({ ok: false, status: 401, data: "login" });
		const error: RefetchError = { status: 401, data: "login" };
		expect(await refused).toEqual(error);
		expect(refetch.state()).toEqual({ refetching: false, error });

		// Still said while it is asked for again.
		const redirected = refetch.refetch();
		expect(refetch.state()).toEqual({ refetching: true, error });
		await answer({ ok: false, status: 302, redirect: "http://localhost/in" });
		expect(await redirected).toEqual({
			status: 302,
			redirect: "http://localhost/in",
		});

		const nothing = refetch.refetch();
		await answer({ ok: false, status: 0 });
		expect(await nothing).toEqual({ status: 0 });

		void refetch.refetch();
		await answer();
		expect(refetch.state()).toEqual(IDLE);
		expect(states.at(-1)).toBe(refetch.state());
		expect(stays).toEqual([true, true, true, true]);
		expect(went).toEqual([]);
	});

	test("goes where the server redirected to, unless the page stays", async () => {
		const { refetch, stays, went, going, answer } = setup();

		const redirected = refetch.refetch();
		await answer({ ok: false, status: 302, redirect: "http://localhost/in" });
		// Another page is shown, whose state is its own.
		expect(await redirected).toBeUndefined();
		expect(went).toEqual(["http://localhost/in"]);
		expect(refetch.state()).toEqual(IDLE);

		// Something held the navigation back: the page is as it was, and
		// is told.
		going.held = true;
		const held = refetch.refetch();
		await answer({ ok: false, status: 302, redirect: "http://localhost/in" });
		const error: RefetchError = {
			status: 302,
			redirect: "http://localhost/in",
		};
		expect(await held).toEqual(error);
		expect(refetch.state()).toEqual({ refetching: false, error });
		expect(went).toHaveLength(2);

		// The page that it leads to is not on the screen until whoever asked
		// is told: the client showing it is enough.
		going.held = false;
		going.kept = true;
		const kept = refetch.refetch();
		await answer({ ok: false, status: 302, redirect: "http://localhost/in" });
		expect(await kept).toBeUndefined();
		expect(refetch.state()).toEqual(IDLE);
		expect(went).toHaveLength(3);
		going.kept = false;

		// It stays while a component that says so is there, whoever asks.
		const leave = refetch.watch({ stay: true });
		void refetch.refetch();
		await answer({ ok: false, status: 302, redirect: "http://localhost/in" });
		expect(went).toHaveLength(3);
		leave();

		// An answer that is nothing of the pages leaves the page as it was
		// either way.
		const nothing = refetch.refetch();
		await answer({ ok: false, status: 0 });
		expect(await nothing).toEqual({ status: 0 });
		expect(stays).toEqual([false, false, false, true, false]);
	});

	test("is one request at a time, and asked while an answer is on its way, it is the next one: that answer may be from before", async () => {
		const { refetch, asked, states, answer } = setup();
		refetch.watch({ stay: true });

		const one = refetch.refetch();
		// Whoever asks in the meantime: one more request for all of them.
		const two = refetch.refetch();
		expect(two).not.toBe(one);
		expect(refetch.refetch()).toBe(two);
		expect(asked).toHaveLength(1);

		// The first answer is the first one's, and the next is asked for at
		// once: nobody is told in between that nothing is on its way.
		await answer({ ok: false, status: 401 });
		expect(await one).toEqual({ status: 401 });
		expect(asked).toHaveLength(1);
		expect(states).toEqual([
			{ refetching: true, error: undefined },
			{ refetching: true, error: { status: 401 } },
		]);

		await answer();
		expect(await two).toBeUndefined();
		expect(asked).toHaveLength(0);
		expect(refetch.state()).toEqual(IDLE);

		// Nothing is on its way: the next one is its own.
		const three = refetch.refetch();
		expect(three).not.toBe(two);
		expect(asked).toHaveLength(1);
		await answer();
		expect(await three).toBeUndefined();
	});

	test("takes an answer that is on its way for its own when it asks by itself, and is asked for again after one that it asked for", async () => {
		const { refetch, asked, pass, answer, look } = setup();
		refetch.watch({ interval: 5_000, onFocus: true, minAge: 0 });

		// Asked for by name, and the document is looked at meanwhile.
		const named = refetch.refetch();
		pass(1);
		look();
		await answer();
		expect(await named).toBeUndefined();
		expect(asked).toHaveLength(0);

		// Asked for by the interval, and then by name: the interval's answer
		// may be from before what whoever asks has changed.
		pass(5_000);
		expect(asked).toHaveLength(1);
		const after = refetch.refetch();
		await answer();
		expect(asked).toHaveLength(1);
		await answer({ ok: false, status: 0 });
		expect(await after).toEqual({ status: 0 });
		expect(asked).toHaveLength(0);
	});

	test("tells who waits for the next answer nothing when another page is shown, and asks nothing for them", async () => {
		const { refetch, asked, answer, show } = setup();

		const one = refetch.refetch();
		const two = refetch.refetch();
		show();
		expect(await two).toBeUndefined();

		// The answer for the page before, which nobody shows.
		await answer(undefined);
		expect(await one).toBeUndefined();
		expect(asked).toHaveLength(0);
		expect(refetch.state()).toEqual(IDLE);
	});

	test("is over when another page is shown, whose state is its own", async () => {
		const { refetch, asked, answer, show } = setup();

		void refetch.refetch();
		await answer({ ok: false, status: 500 });
		show();
		expect(refetch.state()).toEqual(IDLE);

		const overtaken = refetch.refetch();
		show();
		expect(refetch.state()).toEqual(IDLE);
		// The new page can be asked for while the old answer is on its way.
		const fresh = refetch.refetch();
		expect(fresh).not.toBe(overtaken);
		expect(asked).toHaveLength(2);

		// The client says nothing of a page that is no longer shown.
		await answer(undefined);
		expect(await overtaken).toBeUndefined();
		expect(refetch.state()).toEqual({ refetching: true, error: undefined });
		await answer({ ok: false, status: 403 });
		expect(await fresh).toEqual({ status: 403 });
	});
});

describe("asking by itself", () => {
	test("does nothing unless somebody says when", () => {
		const { asked, pass, look, reconnect } = setup();
		pass(60_000);
		look();
		reconnect();
		expect(asked).toEqual([]);
	});

	test("asks every so often, counted from when the data came", async () => {
		const { refetch, asked, pass, answer, show } = setup();
		const end = refetch.watch({ interval: 5_000 });

		pass(4_999);
		expect(asked).toHaveLength(0);
		pass(1);
		expect(asked).toHaveLength(1);

		// Not again while one is on its way, however long it takes.
		pass(20_000);
		expect(asked).toHaveLength(1);
		await answer();
		pass(4_999);
		expect(asked).toHaveLength(0);
		pass(1);
		expect(asked).toHaveLength(1);
		await answer({ ok: false, status: 0 });

		// Another page: from when that was shown.
		pass(3_000);
		show();
		pass(4_999);
		expect(asked).toHaveLength(0);
		pass(1);
		expect(asked).toHaveLength(1);
		await answer();

		end();
		pass(60_000);
		expect(asked).toHaveLength(0);
	});

	test("the shortest interval counts, while its component is there", async () => {
		const { refetch, asked, pass, answer } = setup();
		refetch.watch({ interval: 10_000 });
		const end = refetch.watch({ interval: 2_000 });

		pass(2_000);
		expect(asked).toHaveLength(1);
		await answer();

		end();
		pass(2_000);
		expect(asked).toHaveLength(0);
		pass(8_000);
		expect(asked).toHaveLength(1);
	});

	test("waits while nobody sees the document, and asks at once when somebody does", async () => {
		const { refetch, asked, pass, answer, look } = setup();
		refetch.watch({ interval: 5_000 });

		look(false);
		pass(60_000);
		expect(asked).toHaveLength(0);

		look();
		expect(asked).toHaveLength(1);
		await answer();

		// Looked at again before the time is up: not the interval's to ask.
		look(false);
		pass(1_000);
		look();
		expect(asked).toHaveLength(0);
		pass(4_000);
		expect(asked).toHaveLength(1);
	});

	test("asks when the document is looked at again, for data that is old enough", async () => {
		const { refetch, asked, pass, answer, look, reconnect } = setup();
		refetch.watch({ onFocus: true });

		// A second, unless something else is said.
		pass(999);
		look();
		expect(asked).toHaveLength(0);
		pass(1);
		look();
		expect(asked).toHaveLength(1);
		await answer();

		// Not for the network, which nobody named.
		pass(10_000);
		reconnect();
		expect(asked).toHaveLength(0);

		refetch.watch({ onFocus: true, minAge: 0 });
		void refetch.refetch();
		await answer();
		look();
		expect(asked).toHaveLength(1);
	});

	test("asks when the network is back, where that is said", async () => {
		const { refetch, asked, pass, answer, look, reconnect } = setup();
		const end = refetch.watch({ onReconnect: true, minAge: 30_000 });

		pass(29_999);
		reconnect();
		expect(asked).toHaveLength(0);
		pass(1);
		look();
		expect(asked).toHaveLength(0);
		reconnect();
		expect(asked).toHaveLength(1);
		await answer();

		end();
		pass(60_000);
		reconnect();
		expect(asked).toHaveLength(0);
	});

	test("counts the data that was asked for by itself as new", async () => {
		const { refetch, asked, pass, show } = setup();
		refetch.watch({ interval: 5_000 });

		pass(4_000);
		// The client showed the page with other data.
		show(true);
		pass(1_000);
		expect(asked).toHaveLength(0);
	});
});

test("on the server nothing is asked", async () => {
	const still = stillRefetch();
	expect(still).toBe(stillRefetch());
	expect(still.state()).toEqual(IDLE);
	expect(await still.refetch()).toBeUndefined();
	still.watch({ interval: 1 })();
	still.subscribe(() => {})();
});
