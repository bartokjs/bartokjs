// What the stores of the package are tested with, for a store of one's
// own: checks that need no test runner, and reject with an error of
// `node:assert`. A program has them as `bartokjs/store-checks`.
export { storeChecks as rateLimitStoreChecks } from "./rate-limit/store-checks.ts";

export type { StoreUnderTest as RateLimitStoreUnderTest } from "./rate-limit/store-checks.ts";

export { storageChecks as fileStorageChecks } from "./multipart/storage-checks.ts";

export type {
	StorageChecksOptions as FileStorageChecksOptions,
	StorageUnderTest as FileStorageUnderTest,
} from "./multipart/storage-checks.ts";
