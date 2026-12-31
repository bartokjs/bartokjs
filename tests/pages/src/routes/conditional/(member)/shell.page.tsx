import { NO_MATCH } from "bartokjs";
import type { Levels } from "../../../routes.react.gen.ts";

// The first of two pages at one path, and the browser's to render (`mode`
// in `vite.config.ts`): its document is a shell, for which nothing of it
// runs, so it says that it is not there when the browser asks for its data.
export function serverLoad({
	ctx,
}: Levels["conditional/(member)/shell.page"]["serverLoad"]) {
	const query = new URLSearchParams(ctx.request.queryString);
	if (!query.has("member")) return NO_MATCH;
	return { who: "a member" };
}

export default function MemberShellPage(
	props: Levels["conditional/(member)/shell.page"]["props"],
) {
	return (
		<main>
			<h1>In a browser, for {props.who}</h1>
		</main>
	);
}
