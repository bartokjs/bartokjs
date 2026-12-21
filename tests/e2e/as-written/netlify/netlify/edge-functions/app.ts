// The edge function of the page: it answers what its app has a route for,
// and what it has none for goes on to the site, which is the function.
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "../../src/edge-app.ts";

interface Context {
	ip: string;
	waitUntil(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context>(app.createHandler(), {
	remoteAddress: (_request, context) => context.ip,
	onNoRoute: () => undefined,
});

export const config = { path: "/*" };
