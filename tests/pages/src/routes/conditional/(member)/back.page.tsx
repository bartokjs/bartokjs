import { NO_MATCH } from "bartokjs";
import type { Levels } from "../../../routes.react.gen.ts";

// The first of two pages at one path, which the server renders. The second
// is the browser's to render.
export function serverLoad({
	ctx,
}: Levels["conditional/(member)/back.page"]["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (!query.has("member")) return NO_MATCH;
	return {};
}

export default function MemberBackPage() {
	return (
		<main>
			<h1>Rendered for a member</h1>
		</main>
	);
}
