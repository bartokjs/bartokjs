import type { ComponentChildren } from "preact";
import { Link } from "@bartokjs/preact";
import { ORIGIN, REPOSITORY } from "../doc-paths.ts";
import { Logo } from "../logo.tsx";
import { Search } from "../search.tsx";
import { THEME_SCRIPT, ThemeSwitch } from "../theme.tsx";
import type { Levels } from "../routes.gen.ts";
// The typefaces of the headings, the text and the code, each with its
// weight as an axis. The files are the site's own, and a browser loads the
// ones for Latin text.
import "@fontsource-variable/lexend";
import "@fontsource-variable/outfit";
import "@fontsource-variable/cascadia-mono";
import "./layout.css";
import "./highlight.css";
// The two files that every page's first screen is written with, by the
// addresses that the style sheets have for them, for the head to preload.
import lexend from "@fontsource-variable/lexend/files/lexend-latin-wght-normal.woff2?url";
import outfit from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?url";

// The home page's heading and its first sentences.
const TITLE = "Bartok: A great composer of type-safe servers";
const DESCRIPTION =
	"Bartok is a server framework for JavaScript and TypeScript. It's type-safe, secure by default, performant, runtime- and platform-agnostic, and batteries-included.";

// What the home page says of itself. A page of the documentation has a
// title and a description of its own, and everything else from here: its
// address on the site, whichever host it was asked from, and the picture
// that a site shows with a link to it.
export const head: Levels["layout"]["head"] = (_props, { url }) => ({
	title: TITLE,
	description: DESCRIPTION,
	canonical: ORIGIN + url.pathname,
	"og:title": TITLE,
	"og:description": DESCRIPTION,
	"og:url": ORIGIN + url.pathname,
	"og:type": "website",
	"og:image": `${ORIGIN}/card.png`,
	"twitter:card": "summary_large_image",
	htmlAttributes: { lang: "en" },
	elements: [
		{ tagName: "script", key: "theme", textContent: THEME_SCRIPT },
		// The hat, from `public`. The SVG has its outline when the browser is
		// dark, and the ICO is for a browser without SVG icons.
		{ tagName: "link", rel: "icon", href: "/favicon.ico", sizes: "32x32" },
		{
			tagName: "link",
			rel: "icon",
			href: "/favicon.svg",
			type: "image/svg+xml",
		},
		{ tagName: "meta", property: "og:site_name", content: "Bartok" },
		// A browser finds a typeface in a style sheet, and only asks for it
		// once it has laid the page out. Asked for at once, the headings and
		// the text are not drawn in another typeface first. A font is always
		// fetched without credentials, which `crossorigin` says here.
		...[lexend, outfit].map((href) => ({
			tagName: "link" as const,
			rel: "preload",
			as: "font",
			type: "font/woff2",
			href,
			crossorigin: "anonymous",
		})),
	],
});

export default function RootLayout(props: { children: ComponentChildren }) {
	return (
		<>
			<header class="top">
				<Link class="name" href="/" aria-label="Bartok">
					<Logo />
				</Link>
				<nav aria-label="Site">
					<Search />
					<Link href="/docs">Docs</Link>
					<Link href="/docs/pages">Bartok Pages</Link>
					<a href={REPOSITORY}>GitHub</a>
					<ThemeSwitch />
				</nav>
			</header>
			{props.children}
			<footer class="bottom">
				<p>
					<a href={REPOSITORY}>GitHub</a>
					<a href="https://www.npmjs.com/package/bartokjs">npm</a>
					<a href={`${REPOSITORY}/releases`}>Release notes</a>
					<a href={`${REPOSITORY}/blob/main/LICENSE`}>MIT license</a>
				</p>
				<p>
					<a href="https://github.com/cyco130">Fatih Aygün</a> and{" "}
					<a href={`${REPOSITORY}/graphs/contributors`}>contributors</a>
				</p>
				<p class="credit">
					The logo is based on{" "}
					<a href="https://github.com/hattipjs/hattip">Hattip</a>&apos;s logo,
					designed by{" "}
					<a href="https://www.aydincanataberk.com/">Aydıncan Ataberk</a>.
				</p>
			</footer>
		</>
	);
}
