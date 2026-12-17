import type { ComponentChildren } from "preact";
import { Nav } from "../components/Nav.tsx";
import type { Levels } from "../routes.gen.ts";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Rakkas demo" };

export default function RootLayout(
	props: Levels["layout"]["props"] & { children: ComponentChildren },
) {
	return (
		<div>
			<aside>
				<p>{props.section}</p>
				<Nav />
			</aside>
			{props.children}
		</div>
	);
}
