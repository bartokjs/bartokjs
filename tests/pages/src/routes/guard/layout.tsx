import { NO_MATCH } from "bartokjs";
import type { Levels } from "../../routes.react.gen.ts";

// The outer guard: without its word there is no page here at all.
export function serverBeforeLoad({
	ctx,
}: Levels["guard/layout"]["serverBeforeLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (!query.has("allow-outer")) return NO_MATCH;
}
