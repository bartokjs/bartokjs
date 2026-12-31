import { Link } from "@bartokjs/react";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["shop/[lang]/(home).page"];

const TITLES: Record<string, string> = { en: "Shop", tr: "Dükkân" };

export function clientLoad({ params }: Level["clientLoad"]) {
	return { lang: params.lang };
}

export default function Shop({ lang }: Level["props"]) {
	return (
		<main>
			<h1>{TITLES[lang]}</h1>
			{/* No page of the shop, and no language in its path. */}
			<Link id="to-missing" href="/shop/sold/out">
				Sold out
			</Link>
		</main>
	);
}
