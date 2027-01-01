import { redirect, refused } from "@bartokjs/pages";
import { useLocation, useRefetch } from "@bartokjs/react";
import { useTransition } from "react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["refetch/(refetch).page"];

// Something new each time that it is asked for. A cookie says what has
// become of the reader's session since the page was loaded.
export function serverLoad({ ctx }: Level["serverLoad"]) {
	const cookie = ctx.request.headers.get("cookie") ?? "";
	if (cookie.includes("refetch=refuse")) return refused(401, "Session ended");
	if (cookie.includes("refetch=redirect")) return redirect("/redirect/target");
	// What the cookie says now, as something that was saved since the page
	// was loaded.
	const said = /(?:^|; )said=([^;]*)/.exec(cookie)?.[1] ?? "nothing";
	return { stamp: crypto.randomUUID(), said };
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
	const [waiting, startTransition] = useTransition();

	return (
		<main>
			<p id="stamp">{props.stamp}</p>
			<p id="said">{`Said: ${props.said}`}</p>
			{/* What a reader typed, which asking again must not take away. */}
			<input id="typed" />
			<button id="refetch" onClick={() => void refetch()}>
				Refetch
			</button>
			{/* In a transition that waits for the answer, as a component does
			    that shows a change before the server has it. React shows
			    nothing of another transition until this one is over. */}
			<button
				id="refetch-in-transition"
				onClick={() =>
					startTransition(async () => {
						await refetch();
					})
				}
			>
				Refetch in a transition
			</button>
			<p id="transition">{waiting ? "waiting" : "settled"}</p>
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
