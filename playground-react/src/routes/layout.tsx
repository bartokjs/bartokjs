import type { ReactNode } from "react";
import { useHead } from "@bartokjs/react";
import { Nav } from "../components/Nav.tsx";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Pages with React" };

export default function RootLayout(
	props: Levels["layout"]["props"] & { children: ReactNode },
) {
	// What every page has unless it says otherwise.
	useHead({
		title: "Pages with React",
		description: "A playground for pages on Bartok, rendered with React",
		htmlAttributes: { lang: "en" },
	});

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
