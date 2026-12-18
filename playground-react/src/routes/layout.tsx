import type { ReactNode } from "react";
import type { RenderOptions } from "@bartokjs/react";
import { Nav } from "../components/Nav.tsx";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Pages with React" };

// How every page is rendered unless it says otherwise: a crawler is sent
// the page whole, all of it rendered and nothing of it waiting. The
// server's alone, and asked only when a document is rendered.
export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
	return { stream: !ctx.crawler };
}

// What every page has in its head unless it says otherwise.
export const head: Levels["layout"]["head"] = {
	title: "Pages with React",
	description: "A playground for pages on Bartok, rendered with React",
	htmlAttributes: { lang: "en" },
};

export default function RootLayout(
	props: Levels["layout"]["props"] & { children: ReactNode },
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
