import { Link } from "@bartokjs/react";
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["[lang]/products/[id].page"];

const WORDS: Record<string, string> = {
	en: "Product",
	tr: "Ürün",
	fr: "Produit",
};

export function serverLoad({ ctx }: Level["serverLoad"]) {
	const { id } = ctx.params;
	const url = ctx.request.toURL();
	return {
		id,
		// The other addresses of this page, made on the server, as a page of
		// this request's host links to them.
		alternates: (url ? site.at(url) : site).alternates(
			"/{lang}/products/{id}",
			{ id },
		),
		// And the links between them for the head, which are whole URLs.
		links: url ? site.hreflang("/{lang}/products/{id}", url, { id }) : [],
	};
}

export const head: Level["head"] = ({ links }) => ({
	elements: links.map((link) => ({
		tagName: "link",
		rel: "alternate",
		...link,
	})),
});

export default function Product({ lang, id, alternates }: Level["props"]) {
	return (
		<main>
			<h1>
				{WORDS[lang]} {id}
			</h1>
			<ul>
				{alternates.map(({ params, href }) => (
					<li key={params.lang}>
						<Link id={`in-${params.lang}`} href={href}>
							{params.lang}
						</Link>
					</li>
				))}
			</ul>
		</main>
	);
}
