import type { ReactNode } from "react";
import { Link } from "@bartokjs/react";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";

// Every page has this head, and a page's own `head` overrides it.
export const head: Levels["layout"]["head"] = {
	title: "Short links",
	description: "A link shortener on Bartok Pages and Cloudflare Workers",
	htmlAttributes: { lang: "en" },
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
