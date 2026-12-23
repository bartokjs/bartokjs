import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";

// Every page has this head, and a page's own `head` overrides it. The title
// replaces the one in `index.html`.
export const head: Levels["layout"]["head"] = {
	title: "Short links",
	description: "A link shortener on Bartok Pages, as a single-page app",
};

export default function RootLayout(props: { children: ReactNode }) {
	return (
		<>
			<nav>
				<Link href="/">Home</Link>
				<Link href="/links">Links</Link>
			</nav>
			{props.children}
		</>
	);
}
