import type { ReactNode } from "react";
import type { Levels } from "../../routes.react.gen.ts";

type Level = Levels["given/layout"];

// What this layout gives the loads of the server from here inward.
export function serverBeforeLoad() {
	return { tenant: "outer", plan: "free" };
}

// The layout further in gives another `tenant`, for its own level and the
// page's: this load has the one of its own level.
export function serverLoad({ locals }: Level["serverLoad"]) {
	return { outer: JSON.stringify(locals) };
}

export default function GivenLayout(
	props: Level["props"] & { children: ReactNode },
) {
	return (
		<section>
			<p id="given-outer">{`The outer layout was given ${props.outer}`}</p>
			{props.children}
		</section>
	);
}
