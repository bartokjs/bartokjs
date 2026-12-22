import { createFetchHandler } from "bartokjs/fetch";
import { ipAddress, waitUntil } from "@vercel/functions";
import { app } from "../src/app.ts";

// Vercel passes nothing but the request to a function, so the client's
// address and `waitUntil` come from Vercel's package.
export default {
	fetch: createFetchHandler(app.createHandler(), {
		remoteAddress: (request) => ipAddress(request) ?? null,
		waitUntil,
	}),
};
