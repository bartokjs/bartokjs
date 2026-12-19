import { bartok } from "bartokjs";
import { serveStatic } from "bartokjs/static";
import { app } from "./app.ts";
import type { pages as reactPages } from "./routes.react.gen.ts";

/**
 * The app that was built, with the client's files before it: what answers
 * where there is a disk and nothing else sends the files (a server, a
 * function of AWS Lambda).
 *
 * @param entry The address of the entry's module (`import.meta.url`): the
 * client's files are beside the folder that it was built into. This module
 * cannot ask for its own, since it is built into a file that the entries
 * share, in a folder further in.
 */
export function withFiles(pages: typeof reactPages, entry: string) {
	return bartok()
		.use(serveStatic(new URL("../client", entry), { prescan: true }))
		.use(app(pages))
		.createHandler();
}
