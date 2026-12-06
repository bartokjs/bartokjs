// The storage that the tests of the form use is one like the others.
import { describe } from "vitest";
import { memoryStorage } from "./memory-storage.ts";
import { storageSuite } from "./storage-suite.ts";

describe("the storage in memory", () => {
	storageSuite(() => {
		const storage = memoryStorage();
		return Promise.resolve({
			storage,
			temporary: () => Promise.resolve(storage.temporary.size),
			kept: () => Promise.resolve(storage.kept.size),
		});
	});
});
