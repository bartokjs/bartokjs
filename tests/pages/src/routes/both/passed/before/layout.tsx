import { NO_MATCH, redirect, refused, rewrite } from "@bartokjs/pages";
import type { BoundaryProps } from "@bartokjs/pages";
import type { ReactNode } from "react";
import type { Levels } from "../../../../routes.react.gen.ts";
import { told } from "../../told.ts";

type Level = Levels["both/passed/before/layout"];

// How many times this ran where the page is: the browser's own count.
let runs = 0;

// A before-load of both sides. The server runs it for a document and the
// browser for a navigation, before any load, and the loads of both sides
// under it have what it returns, which nothing serializes. It asks a query
// with its own argument, as a load does, and stops the page in each way
// that it can, by the page's query string.
export async function beforeLoad(c: Level["beforeLoad"]) {
	const as = c.url.searchParams.get("as");
	if (as === "nobody") return redirect("/both/passed/target?from=before");
	if (as === "refused") return refused(403, "Not for you");
	if (as === "gone") return NO_MATCH;
	if (as === "other") return rewrite("/both/passed/target");

	const asked = await told.run(c, { text: "before" });
	return {
		asked: asked.from,
		side: c.ctx ? "server" : "browser",
		runs: ++runs,
		// What no document could carry.
		say: (text: string) => `${text}!`,
	};
}

export function Boundary(props: BoundaryProps) {
	return <p id="before-refused">{`${props.status} ${String(props.data)}`}</p>;
}

export default function BeforeLayout(props: { children: ReactNode }) {
	return <section id="before">{props.children}</section>;
}
