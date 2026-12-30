import type { DatabaseSync } from "node:sqlite";
import type { RateLimitStore } from "bartokjs/rate-limit";

/** The rate limit store of the page, which its later examples check. */
export declare function sqliteRateLimitStore(db: DatabaseSync): RateLimitStore;
