// What the guide's examples import as "./server.ts": the link shortener's
// API, as the chapters before built it.
import { bartok, empty, json, parseJson, schema } from "bartokjs";
import { z } from "zod";
import { serverSentEvents } from "bartokjs/sse";
import { createLink, findLink, listLinks, visitsSince } from "./links.ts";
import { NewLink } from "./schemas.ts";
import { findUser } from "./users.ts";

const Page = z.object({
	page: z.coerce.number().int().min(1).default(1),
});

export const app = bartok()
	.get("/health", () => json({ ok: true }))
	.get("/visits", (ctx) => {
		const last = Number(ctx.request.headers.get("last-event-id") ?? 0);

		return serverSentEvents(ctx.request, async function* (signal) {
			for await (const visit of visitsSince(last, signal)) {
				yield { id: String(visit.id), data: JSON.stringify(visit) };
			}
		});
	})
	.derive("user", (ctx) => findUser(ctx.request) ?? empty({ status: 401 }))
	.get("/links", schema({ query: Page }), async (ctx) =>
		json({ page: ctx.query.page, links: await listLinks() }),
	)
	.get("/links/{id}", async (ctx) => {
		const link = await findLink(ctx.params.id);

		return link
			? json(link)
			: json({ error: "link_not_found" }, { status: 404 });
	})
	.post("/links", parseJson(NewLink), async (ctx) =>
		json(await createLink(ctx.body), { status: 201 }),
	);
