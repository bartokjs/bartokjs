import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ViteDevServer } from "vite";

/**
 * For the tests: waits until Vite's watcher reports what happens in a
 * folder.
 *
 * The watcher's `ready` comes when it has read the root, and the folders
 * inside are read after that. A file that is written in between is one of
 * those that were there, and no event says that it came. So a file is
 * written into the folder again and again, until the watcher says so.
 */
export async function watching(
	server: ViteDevServer,
	folder: string,
): Promise<void> {
	const canary = resolve(folder, "watching.tmp");
	let seen = false;
	const listen = (_event: string, file: string) => {
		if (resolve(file) === canary) seen = true;
	};

	server.watcher.on("all", listen);
	try {
		for (let count = 0; !seen; count++) {
			await writeFile(canary, String(count));
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	} finally {
		server.watcher.off("all", listen);
		await rm(canary, { force: true });
	}
}

/**
 * For the tests: waits until the watcher reports another change of a file
 * that has just changed. It lets one change of a file through in 50
 * milliseconds and drops the others, so a file that is written twice in a
 * row can stay as the first made it, for all that Vite knows.
 */
export const changeable = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 100));
