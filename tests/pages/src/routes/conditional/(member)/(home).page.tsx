import { NO_MATCH } from "bartokjs";
import type { Levels } from "../../../routes.react.gen.ts";

// One of two pages at one path: this one for a member, and for anybody
// else it is not there, so the other one answers.
export function serverLoad({
	ctx,
}: Levels["conditional/(member)/(home).page"]["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (!query.has("member")) return NO_MATCH;
	return {};
}

export default function MemberPage() {
	return (
		<main>
			<h1>For a member</h1>
		</main>
	);
}
