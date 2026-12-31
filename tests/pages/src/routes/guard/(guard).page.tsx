import { NO_MATCH, rewrite } from "bartokjs";
import { redirect } from "@bartokjs/pages";
import type { Levels } from "../../routes.react.gen.ts";

// The inner guard: it lets the reader in, or not, or sends them elsewhere,
// with or without them knowing.
export function serverLoad({
	ctx,
}: Levels["guard/(guard).page"]["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	// The query stays with a rewrite, so the outer guard lets it by again.
	if (query.has("rewrite")) return rewrite("/guard/rewritten");
	if (query.has("redirect")) return redirect("/guard/redirected?allow-outer");
	if (!query.has("allow-inner")) return NO_MATCH;
	return {};
}

export default function GuardedPage() {
	return (
		<main>
			<h1>Found!</h1>
		</main>
	);
}
