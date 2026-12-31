import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["shop/[lang]/[...missing].page"];

const TITLES: Record<string, string> = {
	en: "Not in the shop",
	tr: "Dükkânda yok",
};

// With localized addresses the path may have no language: the language is
// then the visitor's, which the browser's finder chose.
export function clientLoad({ params }: Level["clientLoad"]) {
	return { lang: params.lang, missing: params.missing };
}

export const head: Level["head"] = (props) => ({ title: TITLES[props.lang] });

export default function NotInTheShop({ lang, missing }: Level["props"]) {
	return (
		<main>
			<h1 lang={lang}>
				{TITLES[lang] ?? "?"}: {missing}
			</h1>
		</main>
	);
}
