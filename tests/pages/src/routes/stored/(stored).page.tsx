import { redirect, refused } from "@bartokjs/pages";
import { Link } from "@bartokjs/react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["stored/(stored).page"];

export function serverLoad() {
	return { from: "the server" };
}

// What only the browser has, added to what the server gave. It runs when
// the browser puts the page together, and for the page that the server
// rendered once the browser has taken it over.
export async function clientLoad(context: Level["clientLoad"]) {
	// Read by the layout's before-load of the browser.
	const { stored } = context.locals;
	if (stored === "redirect") return redirect("/redirect/target");
	if (stored === "refuse") return refused(403, "Not here");
	return {
		...(await context.serverData()),
		stored,
		box: context.url.searchParams.get("box") ?? "none",
	};
}

export const head: Level["head"] = (props) => ({
	title: "stored" in props ? `Stored: ${props.stored}` : "Not yet",
});

// The server renders with its own data alone, so the props say that what
// the browser adds may not be there.
export default function ClientLoadPage(props: Level["props"]) {
	return (
		<main>
			<p id="from">From {props.from}</p>
			<p id="stored">
				{"stored" in props
					? `Stored: ${props.stored}, box: ${props.box}`
					: "Stored: not yet"}
			</p>
			<Link id="to-box" href="/stored?box=out">
				Another box
			</Link>
			<Link id="to-plain" href="/stored/plain">
				From the server alone
			</Link>
			<Link id="to-leave" href="/stored/plain?leave">
				Not this way
			</Link>
			<Link id="to-same" href="/stored/same">
				The same on both sides
			</Link>
			<Link id="to-cached" href="/stored/cached">
				What the browser has
			</Link>
			<Link id="to-stored" href="/client/stored">
				A page of the browser
			</Link>
		</main>
	);
}
