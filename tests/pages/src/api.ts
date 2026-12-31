import { bartok, json } from "bartokjs";

/**
 * An API beside the pages, which the loads of `src/routes/both/fetched`
 * ask with the `fetch` of their argument: over the network from the
 * browser, and without it on the server, where the visitor's cookie comes
 * with the request all the same.
 */
export const api = bartok().get("/api/visitor", (ctx) => {
	const found = /(?:^|; )visitor=([^;]*)/.exec(
		ctx.request.headers.get("cookie") ?? "",
	);
	return json({ visitor: found?.[1] ?? "nobody" });
});
