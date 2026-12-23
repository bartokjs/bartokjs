// What every store of a limiter is to do, as checks that need no test
// runner, so that a store of another kind can be asked the same: they are
// an entry of the package (`bartokjs/store-checks`). A store counts by the
// clock, so the checks are given the clock: one that a test moves, or one
// that waits, which is what they do by themselves.
import assert from "node:assert/strict";
import type { RateLimitStore } from "./store.ts";

/**
 * A rate limit store under test, and the clock that the store counts by.
 */
export interface StoreUnderTest {
	/**
	 * Creates a store that has counted nothing. Each check creates its own
	 * store, so the checks can run concurrently, as long as no two of them
	 * count under the same keys.
	 */
	make(): RateLimitStore;
	/**
	 * Moves the clock to `seconds` after the start of the next window of
	 * `window` seconds. Without `goTo` and `forward`, the checks wait for
	 * this machine's clock, with windows of one second.
	 */
	goTo?(window: number, seconds: number): Promise<void>;
	/** Moves the clock forward by `seconds`. */
	forward?(seconds: number): Promise<void>;
	/**
	 * The length of the checks' windows, in seconds: long for a clock that
	 * a test moves, short for a clock that the checks wait for.
	 * @default 10, or 1 for a clock that the checks wait for
	 */
	window?: number;
	/**
	 * The tolerance for two times that should be equal, as a fraction of a
	 * window.
	 * @default 0.0001, or 0.03 for a clock that the checks wait for
	 */
	slack?: number;
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

// The clock of this machine, waited on.
async function waitTo(window: number, seconds: number): Promise<void> {
	const length = window * 1000;
	// A little into it: a timer may fire a moment early, and the time would
	// still be in the window before.
	const target =
		(Math.floor(Date.now() / length) + 1) * length + seconds * 1000 + 3;
	for (;;) {
		const left = target - Date.now();
		if (left <= 0) return;
		await sleep(left);
	}
}

type Check = (under: Clocked) => Promise<void>;

// What is under test, with its clock said.
interface Clocked {
	make(): RateLimitStore;
	goTo(window: number, seconds: number): Promise<void>;
	forward(seconds: number): Promise<void>;
	window: number;
	slack: number;
}

async function hits(
	store: RateLimitStore,
	key: string,
	times: number,
	limit: number,
	window: number,
): Promise<boolean[]> {
	const allowed: boolean[] = [];
	for (let i = 0; i < times; i++) {
		allowed.push((await store.hit(key, { limit, window, cost: 1 })).allowed);
	}

	return allowed;
}

const near = (a: number, b: number, slack: number, what: string) =>
	assert.ok(Math.abs(a - b) <= slack, `${what}: ${a}, not about ${b}`);

// The times of the checks are parts of a window, `w`.
function scaled(under: Clocked) {
	const w = under.window;
	return {
		w,
		store: under.make(),
		slack: under.slack * w,
		goTo: (part: number) => under.goTo(w, part * w),
		forward: (part: number) => under.forward(part * w),
	};
}

/**
 * Returns the checks of a rate limit store, by name. Each check is a
 * function that rejects with an `AssertionError` of `node:assert` when the
 * store does not behave as required. The checks are for a store that
 * counts as the package's stores do, with `slidingWindow()` over windows
 * that begin at integer multiples of their length. A store that counts
 * another way lets other requests through, and fails the checks.
 *
 * ```ts
 * for (const [name, check] of Object.entries(
 * 	rateLimitStoreChecks({ make: () => myStore(database) }),
 * )) {
 * 	test.concurrent(name, check, 20_000);
 * }
 * ```
 *
 * By default, the checks wait for this machine's clock, a few seconds
 * each. A store that reads a clock that a test can move (`Date.now()`) is
 * checked at once, with `goTo` and `forward` functions that move it.
 */
export function storeChecks(
	under: StoreUnderTest,
): Record<string, () => Promise<void>> {
	const waits = !under.goTo && !under.forward;
	if (!waits && !(under.goTo && under.forward)) {
		throw new TypeError(
			"The rate limit store checks require both `goTo` and `forward`, or neither. With both, the checks move the time. With neither, they wait on the clock.",
		);
	}

	const clocked: Clocked = {
		make: () => under.make(),
		goTo: under.goTo ? (w, s) => under.goTo!(w, s) : waitTo,
		forward: under.forward
			? (s) => under.forward!(s)
			: (seconds) => sleep(seconds * 1000),
		window: under.window ?? (waits ? 1 : 10),
		slack: under.slack ?? (waits ? 0.03 : 0.0001),
	};

	const checks: Record<string, () => Promise<void>> = {};
	for (const name in CHECKS) {
		const check = CHECKS[name]!;
		checks[name] = () => check(clocked);
	}

	return checks;
}

const CHECKS: Record<string, Check> = {
	"lets the limit through in a window, and refuses what is over": async (
		under,
	) => {
		const { store, w, slack, goTo } = scaled(under);
		await goTo(0.2);

		const first = await store.hit("a", { limit: 3, window: w, cost: 1 });
		assert.equal(first.allowed, true);
		assert.equal(first.remaining, 2);
		assert.equal(first.retryAfter, 0);
		// Until the end of the window after this one.
		near(first.reset, 1.8 * w, slack, "reset");

		assert.deepEqual(await hits(store, "a", 3, 3, w), [true, true, false]);

		const over = await store.hit("a", { limit: 3, window: w, cost: 1 });
		assert.equal(over.allowed, false);
		assert.equal(over.remaining, 0);
		// This window has to be the one before, and a third of it forgotten.
		near(over.retryAfter, (0.8 + 1 / 3) * w, slack, "retryAfter");
	},

	"counts each key by itself": async (under) => {
		const { store, w, goTo } = scaled(under);
		await goTo(0);
		assert.deepEqual(await hits(store, "a", 3, 2, w), [true, true, false]);
		assert.deepEqual(await hits(store, "b", 3, 2, w), [true, true, false]);
	},

	"does not count what it refuses": async (under) => {
		const { store, w, goTo } = scaled(under);
		await goTo(0);
		await hits(store, "a", 50, 2, w);

		// In the next window half of the two is forgotten at its half: a
		// store that had counted the fifty would let nothing through.
		await goTo(0.5);
		assert.deepEqual(await hits(store, "a", 2, 2, w), [true, false]);
	},

	"forgets what a window counted in the course of the next": async (under) => {
		const { store, w, goTo, forward } = scaled(under);
		await goTo(0.9);
		await hits(store, "a", 10, 10, w);

		// Where a fixed window would begin again.
		await goTo(0.05);
		const early = await store.hit("a", { limit: 10, window: w, cost: 1 });
		assert.equal(early.allowed, false);

		await forward(0.5);
		assert.deepEqual(await hits(store, "a", 7, 10, w), [
			true,
			true,
			true,
			true,
			true,
			false,
			false,
		]);
	},

	"forgets everything two windows later": async (under) => {
		const { store, w, goTo } = scaled(under);
		await goTo(0);
		await hits(store, "a", 5, 5, w);
		await goTo(0);
		await goTo(0);
		const answer = await store.hit("a", { limit: 5, window: w, cost: 1 });
		assert.equal(answer.allowed, true);
		assert.equal(answer.remaining, 4);
	},

	"says when what it refused would pass": async (under) => {
		const { store, w, slack, goTo, forward } = scaled(under);
		await goTo(0.8);
		await hits(store, "a", 4, 4, w);
		await goTo(0.1);

		const refused = await store.hit("a", { limit: 4, window: w, cost: 1 });
		assert.equal(refused.allowed, false);
		// One of the four is forgotten after a quarter of the window.
		near(refused.retryAfter, 0.15 * w, slack, "retryAfter");

		await forward(0.1);
		const early = await store.hit("a", { limit: 4, window: w, cost: 1 });
		assert.equal(early.allowed, false);
		near(early.retryAfter, 0.05 * w, slack, "retryAfter, asked again");

		await forward(0.05 + 2 * (under.slack ?? 0.0001));
		const then = await store.hit("a", { limit: 4, window: w, cost: 1 });
		assert.equal(then.allowed, true);
	},

	"counts a cost, and none of one that has no room": async (under) => {
		const { store, w, goTo } = scaled(under);
		await goTo(0);
		const three = await store.hit("a", { limit: 5, window: w, cost: 3 });
		assert.equal(three.allowed, true);
		assert.equal(three.remaining, 2);

		const more = await store.hit("a", { limit: 5, window: w, cost: 3 });
		assert.equal(more.allowed, false);
		assert.equal(more.remaining, 2);

		const two = await store.hit("a", { limit: 5, window: w, cost: 2 });
		assert.equal(two.allowed, true);
		assert.equal(two.remaining, 0);
	},

	"never lets a cost through that is above the limit": async (under) => {
		const { store, w, goTo } = scaled(under);
		await goTo(0);
		const answer = await store.hit("a", { limit: 5, window: w, cost: 6 });
		assert.equal(answer.allowed, false);
		assert.equal(answer.retryAfter, Infinity);
		assert.equal(answer.remaining, 5);
	},

	"counts nothing for a cost of 0, and says whether one more would pass":
		async (under) => {
			const { store, w, goTo } = scaled(under);
			await goTo(0);

			const fresh = await store.hit("a", { limit: 2, window: w, cost: 0 });
			assert.equal(fresh.allowed, true);
			assert.equal(fresh.remaining, 2);
			assert.equal(fresh.reset, 0);

			for (let i = 0; i < 5; i++) {
				await store.hit("a", { limit: 2, window: w, cost: 0 });
			}

			assert.deepEqual(await hits(store, "a", 2, 2, w), [true, true]);

			const full = await store.hit("a", { limit: 2, window: w, cost: 0 });
			assert.equal(full.allowed, false);
			assert.equal(full.remaining, 0);
			assert.ok(full.retryAfter > 0);
		},

	"forgets a key that it is told to": async (under) => {
		const { store, w, goTo } = scaled(under);
		if (!store.reset) return;

		await goTo(0);
		await hits(store, "a", 2, 2, w);
		await hits(store, "b", 2, 2, w);
		await store.reset("a");

		assert.deepEqual(await hits(store, "a", 1, 2, w), [true]);
		assert.deepEqual(await hits(store, "b", 1, 2, w), [false]);
	},
};
