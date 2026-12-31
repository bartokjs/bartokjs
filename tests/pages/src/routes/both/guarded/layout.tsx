import { refused } from "@bartokjs/pages";
import { chain } from "bartokjs";
import type { BoundaryProps } from "@bartokjs/pages";
import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["both/guarded/layout"];

// What a load of both sides under the layout reads on the server: a hook
// adds to the request's context, which the load has as `ctx`. What a
// before-load of the server returns is for the loads of the server alone.
export const serverHooks = chain<Level["outside"]>().derive(
	"guard",
	() => "passed",
);

// A guard of the server around a load of both sides. It runs for a
// document and for every navigation, which asks the server for it, while
// the browser runs the load beside that request.
export function serverBeforeLoad({ ctx }: Level["serverBeforeLoad"]) {
	if (new URLSearchParams(ctx.request.queryString).has("deny")) {
		return refused(403, "Not for you");
	}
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
