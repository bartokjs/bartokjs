import { Link } from "@bartokjs/react";
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["intl/[lang]/(home).page"];

const TITLES: Record<string, string> = { en: "Welcome", tr: "Hoş geldiniz" };

// The language is a parameter of the address where the path has none.
export function clientLoad({ params }: Level["clientLoad"]) {
	return { lang: params.lang };
}

export const head: Level["head"] = (props) => ({ title: TITLES[props.lang] });

export default function Welcome({ lang }: Level["props"]) {
	return (
		<main>
			<h1>{TITLES[lang]}</h1>
			<Link id="to-about" href={site.href("/intl/{lang}/about", { lang })}>
				About
			</Link>
		</main>
	);
}
