import type { JSX } from "@solidjs/web";
import { Nav } from "../components/Nav.tsx";
import type { RenderOptions } from "../renderer/index.ts";
import type { Levels } from "../routes.gen.ts";
import "./layout.css";

// What this layout reads from the pages under it, and what it is when a
// page does not say.
export const common = { section: "Pages with Solid" };

// How every page is rendered unless it says otherwise: a crawler is sent
// the page whole, all of it rendered and nothing of it waiting. The
// server's alone, and asked only when a document is rendered.
export function renderOptions(ctx: Levels["layout"]["ctx"]): RenderOptions {
	return { stream: !ctx.crawler };
}

// What every page has in its head unless it says otherwise.
export const head: Levels["layout"]["head"] = {
	title: "Pages with Solid",
	description: "A playground for pages on Bartok, rendered with Solid",
	htmlAttributes: { lang: "en" },
};

// Rendered once, and there for as long as the pages under it are shown:
// its props change under it, and `props.children` is the page.
export default function RootLayout(
	props: Levels["layout"]["props"] & { children: JSX.Element },
) {
	return (
		<div>
			<aside>
				<p id="section">{props.section}</p>
				<Nav />
			</aside>
			{props.children}
		</div>
	);
}
