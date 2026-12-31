import { Link } from "@bartokjs/react";
import type { ReactNode } from "react";
import type { Levels } from "../../../routes.react.gen.ts";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Nowhere" };

export default function SaidLayout(
	props: Levels["both/said/layout"]["props"] & { children: ReactNode },
) {
	return (
		<section>
			<p id="said">{`Section: ${props.section}`}</p>
			<Link id="said-load" href="/both/said/load">
				A page whose load says it
			</Link>
			<Link id="said-client" href="/both/said/client">
				A page whose load of the browser says it
			</Link>
			<Link id="said-fixed" href="/both/said/fixed">
				A page that says it without a load
			</Link>
			{props.children}
		</section>
	);
}
