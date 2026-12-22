import { Link } from "@bartokjs/react";
import type { Levels } from "../routes.gen.ts";

type Level = Levels["(home).page"];

// This page is in the `prerender` list of `vite.config.ts`, so its load
// function runs once, when the app is built.
export function serverLoad() {
	return { renderedAt: new Date().toISOString() };
}

export default function HomePage(props: Level["props"]) {
	return (
		<main>
			<h1>Short links</h1>
			<p>
				A link shortener that only lists its links. See{" "}
				<Link href="/links">the links</Link>.
			</p>
			<p>
				The build rendered this page at <time>{props.renderedAt}</time>.
				Cloudflare serves it as a static asset.
			</p>
		</main>
	);
}
