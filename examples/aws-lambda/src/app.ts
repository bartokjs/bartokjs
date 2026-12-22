import { bartok, empty, json, text } from "bartokjs";
import { links } from "./links.ts";

/**
 * A link shortener that only reads its links. The entry file of the
 * platform makes a handler of this app.
 */
export const app = bartok()
	.get("/", (ctx) =>
		text(`A link shortener on Bartok, on ${ctx.request.adapter.name}.\n`),
	)

	.get("/links", () => json(links))

	// `/links` is the more specific route, so this one gets every other
	// path with one segment.
	.get("/{slug}", (ctx) => {
		const link = links.find((link) => link.slug === ctx.params.slug);

		return link
			? empty({ status: 302, headers: { location: link.url } })
			: json({ error: "not_found", slug: ctx.params.slug }, { status: 404 });
	});
