// The function of `packages/bartokjs/docs/vercel.md`, as the page has it:
// Vercel builds it when it deploys.
import { createFetchHandler } from "bartokjs/fetch";
import { ipAddress, waitUntil } from "@vercel/functions";
import { app } from "../src/app.ts";

export default {
	fetch: createFetchHandler(app.createHandler(), {
		remoteAddress: (request) => ipAddress(request) ?? null,
		waitUntil,
	}),
};
