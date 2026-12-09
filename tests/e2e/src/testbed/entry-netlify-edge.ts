// A function of Netlify Edge. It runs in front of the site, on Deno, for
// every path: what no route of the app takes is handed on to the site, by
// returning nothing, and so the files of `public` are the platform's to
// serve. A method that a path does not have is handed on as well, so the
// 405 is not the app's there.
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { app, report } from "./app.ts";

interface Context {
	ip: string;
	waitUntil(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context>(
	app.createHandler({ onUnhandledError: report }),
	{
		remoteAddress: (_request, context) => context.ip,
		onNoRoute: () => undefined,
	},
);
