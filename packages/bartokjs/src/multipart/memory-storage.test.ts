// The storage that the tests of the form use is one like the others.
import { describe, test } from "vitest";
import { memoryStorage } from "./memory-storage.ts";
import { storageChecks } from "./storage-checks.ts";

describe("the storage in memory", () => {
	const checks = storageChecks(() => {
		const storage = memoryStorage();
		return Promise.resolve({
			storage,
			temporary: () => Promise.resolve(storage.temporary.size),
			kept: () => Promise.resolve(storage.kept.size),
		});
	});

	test.each(Object.entries(checks))("%s", (_, check) => check());
});
