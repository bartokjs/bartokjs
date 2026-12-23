// The checks that the package has for a store of one's own
// (`bartokjs/store-checks`), as a program has them: against the rate limit
// store of "Writing a store" (`packages/bartokjs/docs/extending/writing-a-store.md`:
// correct it together with its page), with a clock that the test moves,
// against the store in memory on the clock of this machine, and against the
// storage in memory.
// The rule knows the other modules of Node, and not this one.
// eslint-disable-next-line import-x/no-nodejs-modules
import { DatabaseSync } from "node:sqlite";
import { memoryStorage } from "bartokjs/forms";
import {
	memoryRateLimitStore,
	slidingWindow,
	type RateLimitStore,
} from "bartokjs/rate-limit";
import { fileStorageChecks, rateLimitStoreChecks } from "bartokjs/store-checks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// As the page has it.
function sqliteRateLimitStore(db: DatabaseSync): RateLimitStore {
	db.exec(`
		CREATE TABLE IF NOT EXISTS hits (
			key TEXT NOT NULL,
			window INTEGER NOT NULL,
			count INTEGER NOT NULL,
			PRIMARY KEY (key, window)
		)
	`);

	const select = db.prepare(
		"SELECT count FROM hits WHERE key = ? AND window = ?",
	);
	const add = db.prepare(`
		INSERT INTO hits (key, window, count) VALUES (?, ?, ?)
		ON CONFLICT (key, window) DO UPDATE SET count = count + excluded.count
	`);
	const remove = db.prepare("DELETE FROM hits WHERE key = ?");

	const counted = (key: string, window: number) =>
		(select.get(key, window)?.count as number | undefined) ?? 0;

	return {
		hit(key, hit) {
			const length = hit.window * 1000;
			const now = Date.now();
			const window = Math.floor(now / length);

			db.exec("BEGIN IMMEDIATE");
			try {
				const answer = slidingWindow(
					counted(key, window - 1),
					counted(key, window),
					(now - window * length) / length,
					hit,
				);
				if (answer.allowed && hit.cost > 0) add.run(key, window, hit.cost);
				db.exec("COMMIT");
				return answer;
			} catch (error) {
				db.exec("ROLLBACK");
				throw error;
			}
		},
		reset(key) {
			remove.run(key);
		},
	};
}

describe("the rate limit store of the page, with a clock that the test moves", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 0, 1));
	});

	afterEach(() => vi.useRealTimers());

	const checks = rateLimitStoreChecks({
		make: () => sqliteRateLimitStore(new DatabaseSync(":memory:")),
		goTo(window, seconds) {
			const length = window * 1000;
			const next = (Math.floor(Date.now() / length) + 1) * length;
			vi.setSystemTime(next + seconds * 1000);
			return Promise.resolve();
		},
		forward(seconds) {
			vi.setSystemTime(Date.now() + seconds * 1000);
			return Promise.resolve();
		},
	});

	for (const [name, check] of Object.entries(checks)) it(name, check);
});

describe("the rate limit store in memory, on the clock of this machine", () => {
	const checks = rateLimitStoreChecks({ make: () => memoryRateLimitStore() });

	// A machine that is busy with something else is late by more than the
	// checks allow, now and then (seen on a Windows runner): tried again.
	for (const [name, check] of Object.entries(checks)) {
		it.concurrent(name, { timeout: 20_000, retry: 2 }, check);
	}

	it("a clock that is half given is refused", () => {
		expect(() =>
			rateLimitStoreChecks({
				make: () => memoryRateLimitStore(),
				forward: () => Promise.resolve(),
			}),
		).toThrow(/require both `goTo` and `forward`, or neither/);
	});
});

describe("the storage in memory", () => {
	const checks = fileStorageChecks(() => {
		const storage = memoryStorage();
		return Promise.resolve({
			storage,
			temporary: () => Promise.resolve(storage.temporary.size),
			kept: () => Promise.resolve(storage.kept.size),
		});
	});

	for (const [name, check] of Object.entries(checks)) it(name, check);
});
