import { Link } from "@bartokjs/react";
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["intl/[lang]/about.page"];

const TITLES: Record<string, string> = { en: "About", tr: "Hakkında" };

export function clientLoad({ params }: Level["clientLoad"]) {
	return { lang: params.lang };
}

export const head: Level["head"] = (props) => ({ title: TITLES[props.lang] });

export default function About({ lang }: Level["props"]) {
	return (
		<main>
			<h1>{TITLES[lang]}</h1>
			<ul>
				{site.alternates("/intl/{lang}/about").map(({ params, href }) => (
					<li key={params.lang}>
						<Link id={`about-in-${params.lang}`} href={href}>
							{params.lang}
						</Link>
					</li>
				))}
			</ul>
			{/* A page's own path, which is no address of the page. */}
			<Link id="to-own-path" href="/intl/tr/about?from=own">
				About, by its own path
			</Link>
		</main>
	);
}
