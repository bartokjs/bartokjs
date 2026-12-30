import { useState } from "react";
import { useLocation } from "@bartokjs/react";
import { site } from "../../addresses.ts";
import type { Levels } from "../../routes.react.gen.ts";
import { greet } from "./greet.ts";

type Level = Levels["[lang]/about.page"];

const TITLES: Record<string, string> = {
	en: "About",
	tr: "Hakkında",
	fr: "À propos",
};

export const head: Level["head"] = ({ lang }) => ({ title: TITLES[lang] });

export default function About({ lang }: Level["props"]) {
	const { current, rendered } = useLocation();
	const here = site.at(current);
	const [greeting, setGreeting] = useState("");
	const say = ({ greeting }: { greeting: string }) => setGreeting(greeting);

	return (
		<main>
			<h1>{TITLES[lang]}</h1>
			{/* A function of the server, for this page and for another. */}
			<button id="greet" onClick={() => void greet().then(say)}>
				Greet
			</button>
			<button
				id="greet-in-english"
				onClick={() =>
					void greet
						.at(here.href("/{lang}/about", { lang: "en" }))()
						.then(say)
				}
			>
				Greet in English
			</button>
			<p id="greeting">{greeting}</p>
			{/* What the page was rendered for: by a build, its path alone. */}
			<p id="rendered-for">{rendered.pathname + rendered.search}</p>
		</main>
	);
}
