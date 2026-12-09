// A function of the Fetch API: what the tests call without a server, and
// what a function of Netlify is. The second argument is the platform's:
// Netlify says the address of the client there, and has a `waitUntil`,
// which is the request's then. The files of `public` are the platform's to
// serve there, before the function is asked.
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { app, report } from "./app.ts";

interface Context {
	ip?: string;
	waitUntil?(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context | undefined>(
	app.createHandler({ onUnhandledError: report }),
	{ remoteAddress: (_request, context) => context?.ip ?? null },
);
