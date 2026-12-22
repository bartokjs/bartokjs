import { createFetchHandler } from "bartokjs/fetch";
import { app } from "../../src/app.ts";

interface Context {
	ip: string;
	waitUntil(promise: Promise<unknown>): void;
}

// The client's address is in the context, which is the function's second
// argument.
export default createFetchHandler<Context>(app.createHandler(), {
	remoteAddress: (_request, context) => context.ip,
});

// The function gets every path that isn't a file in `public`.
export const config = { path: "/*", preferStatic: true };
