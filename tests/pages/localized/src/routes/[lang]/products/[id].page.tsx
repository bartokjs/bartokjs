import { Link } from "@bartokjs/react";
import { site } from "../../../addresses.ts";
import type { Levels } from "../../../routes.react.gen.ts";

type Level = Levels["[lang]/products/[id].page"];

const WORDS: Record<string, string> = { en: "Product", tr: "Ürün" };

export function serverLoad(ctx: Level["ctx"]) {
	return {
		id: ctx.params.id,
		// The other addresses of this page, made on the server.
		alternates: site.alternates("/{lang}/products/{id}", {
			id: ctx.params.id,
		}),
	};
}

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
