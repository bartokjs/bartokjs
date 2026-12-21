// The function of the page, with the scheme that its section "What Netlify
// does" says to give a deployed function.
import { createFetchHandler } from "bartokjs/fetch";
import { app } from "../../src/app.ts";

interface Context {
	ip: string;
	waitUntil(promise: Promise<unknown>): void;
}

export default createFetchHandler<Context>(app.createHandler(), {
	remoteAddress: (_request, context) => context.ip,
	scheme: "https",
});

export const config = { path: "/*", preferStatic: true };
