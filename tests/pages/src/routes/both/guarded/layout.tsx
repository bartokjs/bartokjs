import { refused } from "@bartokjs/pages";
import type { BoundaryProps } from "@bartokjs/pages";
import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/guarded/layout"];

// A guard of the server around a load of both sides. It runs for a
// document and for every navigation, which asks the server for it, while
// the browser runs the load beside that request.
export function serverBeforeLoad(ctx: Level["before"]) {
	if (new URLSearchParams(ctx.request.queryString).has("deny")) {
		return refused(403, "Not for you");
	}

	return { guard: "passed" };
}

export function Boundary(props: BoundaryProps) {
	return (
		<p id="refused">
			{props.status} {String(props.data)}
		</p>
	);
}

export default function GuardedLayout(props: { children: ReactNode }) {
	return <section id="guarded">{props.children}</section>;
}
