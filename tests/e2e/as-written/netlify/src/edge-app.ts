import { bartok, json, text } from "bartokjs";

export const app = bartok()
	.get("/edge", () => text("Hello from an edge function of Netlify"))
	.get("/edge/request", ({ request }) =>
		json({
			scheme: request.scheme,
			url: request.toURL()?.href ?? null,
			hasAddress: request.remoteAddress !== null,
			forged: request.remoteAddress === "192.0.2.1",
			adapter: request.adapter.name,
			deno: "Deno" in globalThis,
		}),
	);
