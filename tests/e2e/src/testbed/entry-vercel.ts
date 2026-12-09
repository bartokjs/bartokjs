// A function of Vercel, by the `fetch` that Vercel takes as a default
// export. Nothing is given beside the request: the address of the client
// and `waitUntil` are had from Vercel's own package. The files of `public`
// are the platform's to serve, before the function is asked.
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { ipAddress, waitUntil } from "@vercel/functions";
import { app, report } from "./app.ts";

export default {
	fetch: createFetchHandler(app.createHandler({ onUnhandledError: report }), {
		remoteAddress: (request) => ipAddress(request) ?? null,
		waitUntil,
	}),
};
