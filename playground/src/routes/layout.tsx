import type { ComponentChildren } from "preact";
import { Nav } from "../components/Nav.tsx";
import type { Levels } from "../routes.gen.ts";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Rakkas demo" };

// What every page has in its head unless it says otherwise. Nothing but
// the charset and the viewport is there without being said.
export const head: Levels["layout"]["head"] = {
	title: "Rakkas demo",
	description: "A playground for pages on Bartok",
	htmlAttributes: { lang: "en" },
};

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
