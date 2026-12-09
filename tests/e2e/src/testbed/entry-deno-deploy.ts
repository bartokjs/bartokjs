// An app of Deno Deploy, by the adapter for Deno and `Deno.serve`, which
// listens where the platform says. Deno Deploy takes nothing but HTTPS, and
// Deno tells a handler nothing of the scheme, so it is said here. An app
// has a disk, which has what was deployed with it: `public` goes beside
// this file.
import { createDenoHandler } from "@bartokjs/bartok/deno";
import { report } from "./app.ts";
import { appWithFiles } from "./with-files.ts";

declare const Deno: {
	serve(handler: ReturnType<typeof createDenoHandler>): unknown;
};

Deno.serve(
	createDenoHandler(appWithFiles.createHandler({ onUnhandledError: report }), {
		scheme: "https",
	}),
);
