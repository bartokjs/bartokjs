// A function of the Fetch API: what the functions of Netlify and Vercel
// are, and what Deno Deploy takes. The second argument is the platform's,
// and where it says the address of the client, that is the request's.
import { createFetchHandler } from "@bartokjs/bartok/fetch";
import { app, report } from "./app.ts";

interface Context {
	/** Netlify. */
	ip?: string;
	/** Deno. */
	remoteAddr?: { hostname?: string };
}

export default createFetchHandler<Context | undefined>(
	app.createHandler({ onUnhandledError: report }),
	{
		remoteAddress: (_request, context) =>
			context?.ip ?? context?.remoteAddr?.hostname ?? null,
	},
);
