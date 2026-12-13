/* eslint-disable no-console */
// Lets memory.ts ask a load server how much memory it uses. Imported by every
// server, and does nothing unless MEMORY is set.
//
// On SIGUSR2 the server collects garbage (it has to be started with
// --expose-gc) and writes one line, "memory " and JSON.
import { PerformanceObserver } from "node:perf_hooks";
import v8 from "node:v8";

export interface MemoryReport {
	/** Resident memory, before the collection. */
	rss: number;
	/** What the engine has set aside for the heap, before the collection. */
	heapTotal: number;
	/** The heap in use before the collection, and what is left after it. */
	heapUsedBefore: number;
	heapUsed: number;
	/** Memory outside the heap that belongs to objects in it, after. */
	external: number;
	/**
	 * Every byte allocated on the heap so far. Not known before Node 24, and
	 * not on Bun, whose number under this name does not add up.
	 */
	allocated: number | null;
	/**
	 * The collections so far, and the time they took, in ms. Not known on
	 * Bun and on Deno, which do not report them.
	 */
	collections: number | null;
	collectionTime: number | null;
}

// Bun takes `--expose-gc` and has the functions that are used here, but
// two of the numbers mean nothing on it. Deno counts what is allocated as
// Node does, and reports no collection.
const onBun = "bun" in process.versions;
const onDeno = "deno" in process.versions;

if (process.env.MEMORY) {
	let collections = 0;
	let collectionTime = 0;
	new PerformanceObserver((list) => {
		for (const entry of list.getEntries()) {
			collections++;
			collectionTime += entry.duration;
		}
	}).observe({ entryTypes: ["gc"] });

	process.on("SIGUSR2", () => {
		const before = process.memoryUsage();
		const statistics = v8.getHeapStatistics() as {
			total_allocated_bytes?: number;
		};
		// What this collection itself takes is not the load's.
		const counted =
			onBun || onDeno
				? { collections: null, collectionTime: null }
				: { collections, collectionTime };

		(globalThis as { gc?: () => void }).gc?.();
		const after = process.memoryUsage();

		const report: MemoryReport = {
			rss: before.rss,
			heapTotal: before.heapTotal,
			heapUsedBefore: before.heapUsed,
			heapUsed: after.heapUsed,
			external: after.external,
			allocated: onBun ? null : (statistics.total_allocated_bytes ?? null),
			...counted,
		};
		console.log(`memory ${JSON.stringify(report)}`);
	});
}
