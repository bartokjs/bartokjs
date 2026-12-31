import { redirect, refused } from "@bartokjs/pages";
import { useLocation, useRefetch } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["refetch/(refetch).page"];

// Something new each time that it is asked for. A cookie says what has
// become of the reader's session since the page was loaded.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	const cookie = ctx.request.headers.get("cookie") ?? "";
	if (cookie.includes("refetch=refuse")) return refused(401, "Session ended");
	if (cookie.includes("refetch=redirect")) return redirect("/redirect/target");
	return { stamp: crypto.randomUUID() };
}

export default function RefetchPage(props: Level["props"]) {
	const { searchParams } = useLocation().current;
	const { refetch, refetching, error } = useRefetch({
		interval: Number(searchParams.get("interval")) || undefined,
		onFocus: searchParams.has("focus"),
		minAge: 0,
		// The page stays whatever comes, where the test says so.
		stay: searchParams.has("stay"),
	});

	return (
		<main>
			<p id="stamp">{props.stamp}</p>
			{/* What a reader typed, which asking again must not take away. */}
			<input id="typed" />
			<button id="refetch" onClick={() => void refetch()}>
				Refetch
			</button>
			<p id="state">
				{refetching
					? "asking"
					: error
						? `error ${error.status} ${String(error.data ?? error.redirect ?? "")}`
						: "fresh"}
			</p>
		</main>
	);
}
