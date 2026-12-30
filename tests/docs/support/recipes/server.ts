// What the page's client example imports as "./server.ts": the app of the
// example before it.
import { bartok, encoded, parseEncoded } from "bartokjs";
import { z } from "zod";
import { listLinks } from "./links.ts";
import { rich } from "./rich.ts";

const NewLink = z.object({
	url: z.url(),
	expiresAt: z.date().optional(),
});

export const app = bartok()
	.get("/links", async () => encoded(rich, await listLinks()))
	.post("/links", parseEncoded(rich, NewLink), (ctx) =>
		encoded(rich, { ...ctx.body, createdAt: new Date() }, { status: 201 }),
	);
