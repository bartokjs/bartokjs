import type { ComponentChildren } from "preact";
import { Link } from "@bartokjs/preact";
import { REPOSITORY } from "../doc-paths.ts";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";
import "./highlight.css";

export const head: Levels["layout"]["head"] = {
	title: "Bartok",
	description: "A great composer — of type-safe servers",
	htmlAttributes: { lang: "en" },
};

export default function RootLayout(props: { children: ComponentChildren }) {
	return (
		<>
			<header class="top">
				<Link class="name" href="/">
					Bartok
				</Link>
				<nav aria-label="Site">
					<Link href="/docs">Docs</Link>
					<Link href="/docs/pages">Bartok Pages</Link>
					<a href={REPOSITORY}>GitHub</a>
				</nav>
			</header>
			{props.children}
		</>
	);
}
